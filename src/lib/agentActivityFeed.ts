// Agent 活跃状态运行时接线：共享 SSE eventFeed + llm.metrics.snapshot 模型标签轮询
// + sessions.queue.get 在途批次发现与对账。模块级单例，AppShell 挂载时 start() 一次。
//
// 为什么需要 sessions.queue.get 发现（而非只靠 SSE 事件）：
// - SSE /api/v1/events 是纯实时流，页面刷新/新开后不会重发此前的 batch.started；
//   且 EventTap 订阅队列满时会丢事件（满则丢弃、不反压总线）。
// - 因此首屏、SSE 重连成功、补录 token、以及每 60s 周期对账时，用 sessions.list 取
//   最近活跃（status=active，按 last_active_at 倒序，上限 50）的候选会话并发查
//   sessions.queue.get 的 in_flight（真实 batch_id）：在跑的补入、不在跑的清除本地假活跃。
// - 只在有 token 时执行（无 token 时 TokenGate 停在登录页，主界面未挂载，无需后台探测）。

import { metricsSnapshot, sessionsList, sessionsQueueGet } from '../api/commands'
import { hasToken, subscribeToken } from './api'
import { agentIdFromSessionKey, AgentActivityTracker, formatModelLabel, type AgentActivity, type SessionActivity } from './agentActivity'
import { eventFeed, type WireEvent } from './sse'

const TICK_MS = 2_000
const DISCOVERY_INTERVAL_MS = 60_000
const STALE_AFTER_MS = 60_000
const RECONCILE_RETRY_MS = 30_000
const HARD_PRUNE_MS = 10 * 60_000
const DISCOVERY_MAX_CANDIDATES = 50
const DISCOVERY_BATCH_SIZE = 20

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size))
  return out
}

class AgentActivityFeed {
  readonly tracker = new AgentActivityTracker()
  private readonly listeners = new Set<() => void>()
  private readonly reconcileAttemptAt = new Map<string, number>()
  private started = false
  private stopFns: Array<() => void> = []
  private modelInflight = false
  private reconcileInflight = false
  private lastDiscoveryAt = 0

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  getAgentActivity(agentId: string | undefined): AgentActivity | null {
    return this.tracker.getAgentActivity(agentId)
  }

  getSessionActivity(sessionKey: string | null): SessionActivity | null {
    return this.tracker.getSessionActivity(sessionKey)
  }

  private notify(): void {
    this.listeners.forEach((listener) => listener())
  }

  // 事件入口（SSE 批次回调与外部调试注入共用同一处理路径）
  ingest(events: Array<Pick<WireEvent, 'type' | 'parsed'>>): void {
    if (events.length === 0) {
      // SSE（重）连成功的对账信号：立即做全量发现在途 + 模型标签刷新
      void this.reconcileNow(true)
      return
    }
    const now = Date.now()
    let changed = false
    for (const event of events) {
      if (this.tracker.applyEvent(event, now)) changed = true
    }
    if (changed) {
      this.notify()
      void this.refreshModels()
    }
  }

  start(): () => void {
    if (this.started) return () => undefined
    this.started = true
    const unsubscribeEvents = eventFeed.addBatchListener((events) => this.ingest(events))
    const unsubscribeToken = subscribeToken(() => {
      if (hasToken()) {
        void this.reconcileNow(true)
      }
      void this.refreshModels()
    })
    const timer = setInterval(() => this.tick(), TICK_MS)
    this.stopFns = [
      unsubscribeEvents,
      unsubscribeToken,
      () => clearInterval(timer),
    ]
    // 首屏立即发现已在跑的会话（覆盖页面刷新错过 batch.started 的场景）
    void this.reconcileNow(true)
    return () => this.stop()
  }

  stop(): void {
    if (!this.started) return
    this.started = false
    for (const fn of this.stopFns.splice(0)) fn()
  }

  private tick(): void {
    const now = Date.now()
    if (this.tracker.activeSessionKeys().length > 0) void this.refreshModels()

    // 硬超时最终兜底：对账长期不可达且 10 分钟无任何确认时才清，防长工具任务被误杀
    const pruned = this.tracker.pruneIdle(now, HARD_PRUNE_MS)
    for (const key of pruned) this.reconcileAttemptAt.delete(key)
    if (pruned.length > 0) this.notify()

    if (hasToken() && now - this.lastDiscoveryAt >= DISCOVERY_INTERVAL_MS) {
      // 周期全量发现：EventTap 队列满丢弃 batch.started 时也能在 60s 内补捞
      void this.reconcileNow(true)
      return
    }
    // 对本地已知但超过 60s 未确认、且距上次尝试 ≥30s 的会话做单点核实
    const retryable = this.tracker.staleSessionKeys(now, STALE_AFTER_MS).filter((key) => {
      const lastAttempt = this.reconcileAttemptAt.get(key) ?? 0
      return now - lastAttempt >= RECONCILE_RETRY_MS
    })
    if (hasToken() && retryable.length > 0) void this.reconcileSessions(retryable)
  }

  // 立即触发一次在途发现 + 本地在途核实（并发去重）
  private async reconcileNow(withDiscovery: boolean): Promise<void> {
    if (this.reconcileInflight || !hasToken()) return
    this.reconcileInflight = true
    this.lastDiscoveryAt = Date.now()
    try {
      const localKeys = this.tracker.activeSessionKeys()
      let keys = localKeys
      if (withDiscovery) {
        try {
          const listed = await sessionsList('active')
          const candidates = (listed.entries ?? [])
            .filter((entry) => entry.status === 'active' && agentIdFromSessionKey(entry.session_key) !== null)
            .sort((a, b) => String(b.last_active_at).localeCompare(String(a.last_active_at)))
            .slice(0, DISCOVERY_MAX_CANDIDATES)
            .map((entry) => entry.session_key)
          keys = [...new Set([...localKeys, ...candidates])]
        } catch {
          // sessions.list 失败不阻塞本地已知会话的对账
          keys = localKeys
        }
      }
      for (const batchKeys of chunk(keys, DISCOVERY_BATCH_SIZE)) {
        await this.reconcileBatch(batchKeys)
      }
      void this.refreshModels()
    } finally {
      this.reconcileInflight = false
    }
  }

  // 对一批会话查 sessions.queue.get；响应回来时若该会话快照引用已变（期间处理过新事件），丢弃旧响应
  private async reconcileBatch(keys: string[]): Promise<void> {
    if (keys.length === 0) return
    const now = Date.now()
    for (const key of keys) this.reconcileAttemptAt.set(key, now)
    const beforeRefs = new Map<string, SessionActivity | null>()
    for (const key of keys) beforeRefs.set(key, this.tracker.getSessionActivity(key))
    const results = await Promise.allSettled(keys.map((key) => sessionsQueueGet(key)))
    let changed = false
    results.forEach((result, index) => {
      const key = keys[index]
      if (result.status !== 'fulfilled') return
      if (this.tracker.getSessionActivity(key) !== beforeRefs.get(key)) return
      if (this.tracker.reconcileSession(key, result.value.in_flight ?? null, Date.now())) changed = true
    })
    if (changed) this.notify()
  }

  // 单会话对账入口（复用 batch 逻辑、受 reconcileInflight 互斥保护）
  private async reconcileSessions(keys: string[]): Promise<void> {
    if (this.reconcileInflight || keys.length === 0 || !hasToken()) return
    this.reconcileInflight = true
    try {
      for (const batchKeys of chunk(keys, DISCOVERY_BATCH_SIZE)) {
        await this.reconcileBatch(batchKeys)
      }
    } finally {
      this.reconcileInflight = false
    }
  }

  private async refreshModels(): Promise<void> {
    if (this.modelInflight) return
    const keys = this.tracker.activeSessionKeys()
    if (keys.length === 0) return
    this.modelInflight = true
    try {
      const results = await Promise.allSettled(keys.map((key) => metricsSnapshot(key)))
      let changed = false
      results.forEach((result, index) => {
        if (result.status !== 'fulfilled') return
        const body = result.value
        const active = body.active === true
        const req = body.request && typeof body.request === 'object' ? (body.request as Record<string, unknown>) : null
        const model = active && req ? formatModelLabel(req.provider, req.model) : null
        if (this.tracker.setModel(keys[index], model)) changed = true
      })
      if (changed) this.notify()
    } finally {
      this.modelInflight = false
    }
  }
}

export const agentActivityFeed = new AgentActivityFeed()
