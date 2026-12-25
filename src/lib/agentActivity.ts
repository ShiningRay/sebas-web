// Agent / 会话执行活跃状态纯逻辑（不依赖 window / fetch / SSE 模块，可脱离浏览器直接单测）。
//
// 数据口径（与主仓实现对齐）：
// - 同一 session_key 的批次由 SessionScheduler 串行派发（dispatch_locked 单 running_batch），
//   因此「某会话在干活」= 存在在途批次；Agent 级状态是其下所有活跃会话的聚合。
// - 事件主干用 event.batch.started / event.batch.settled（EventTap 无 capability 要求，
//   HTTP /api/v1/events 收得到）。注意 llm.request.* 发布时带 required_cap=llm.metrics
//   （src/admin/ipc/server.cr ingest_llm_metrics），HTTP SSE 注册未传 caps 收不到——
//   模型名标签改由 llm.metrics.snapshot 轮询经 setModel 喂入（llm.request.* 分支仅作兼容保留）。
// - 事件只是低延迟提示（满则丢弃）：批次存续的权威核实靠外部调 sessions.queue.get 的
//   in_flight 后调 reconcileSession；verifiedAt 记录「最近一次确认仍在跑」的时刻（started 或
//   对账成功），setModel 只改模型标签不动 verifiedAt，避免工具执行期无 LLM 事件被误清。

export interface SessionActivity {
  sessionKey: string
  agentId: string
  batchId: string | null
  model: string | null
  since: number
  verifiedAt: number
}

export interface AgentActivity {
  agentId: string
  count: number
  model: string | null
  sessionKeys: string[]
}

export interface ActivityWireEvent {
  type: string
  parsed: unknown
}

function strOrNull(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null
}

function payloadOf(event: ActivityWireEvent): Record<string, unknown> | null {
  if (!event.parsed || typeof event.parsed !== 'object') return null
  const payload = (event.parsed as { payload?: unknown }).payload
  if (!payload || typeof payload !== 'object') return null
  return payload as Record<string, unknown>
}

// session_key 形如 agent:<agent_id>:...（兼容 5 段渠道键与 4/7 段内部键），取第二段作 agent_id。
export function agentIdFromSessionKey(sessionKey: string): string | null {
  if (!sessionKey.startsWith('agent:')) return null
  const rest = sessionKey.slice('agent:'.length)
  const colon = rest.indexOf(':')
  if (colon <= 0) return null
  return rest.slice(0, colon)
}

export function formatModelLabel(provider: unknown, model: unknown): string | null {
  const p = typeof provider === 'string' ? provider : ''
  const m = typeof model === 'string' ? model : ''
  if (p && m) return `${p}/${m}`
  return m || p || null
}

export class AgentActivityTracker {
  private readonly bySession = new Map<string, SessionActivity>()
  private readonly agentCache = new Map<string, AgentActivity | null>()
  private readonly sessionCache = new Map<string, SessionActivity | null>()

  private invalidate(): void {
    this.agentCache.clear()
    this.sessionCache.clear()
  }

  activeSessionKeys(): string[] {
    return [...this.bySession.keys()]
  }

  verifiedAtOf(sessionKey: string): number | null {
    return this.bySession.get(sessionKey)?.verifiedAt ?? null
  }

  // 超过 staleMs 未获 batch 事件或成功对账确认的活跃会话（只列出，不删除，由外部对账决定）
  staleSessionKeys(now: number, staleMs: number): string[] {
    const keys: string[] = []
    for (const entry of this.bySession.values()) {
      if (now - entry.verifiedAt >= staleMs) keys.push(entry.sessionKey)
    }
    return keys
  }

  // 硬超时兜底（对账长期不可达且无 batch 事件时）：删除并返回被删的 sessionKey
  pruneIdle(now: number, maxIdleMs: number): string[] {
    const removed: string[] = []
    for (const [key, entry] of this.bySession) {
      if (now - entry.verifiedAt >= maxIdleMs) {
        this.bySession.delete(key)
        removed.push(key)
      }
    }
    if (removed.length > 0) this.invalidate()
    return removed
  }

  applyEvent(event: ActivityWireEvent, now: number): boolean {
    const payload = payloadOf(event)
    if (!payload) return false
    const sessionKey = strOrNull(payload.session_key)
    if (!sessionKey) return false
    const agentId = agentIdFromSessionKey(sessionKey)
    if (!agentId) return false

    switch (event.type) {
      case 'event.batch.started': {
        const batchId = strOrNull(payload.batch_id)
        const existing = this.bySession.get(sessionKey)
        const sameBatch = existing !== undefined && batchId !== null && existing.batchId === batchId
        const since = sameBatch ? existing.since : now
        this.bySession.set(sessionKey, {
          sessionKey,
          agentId,
          batchId,
          model: sameBatch ? existing.model : null,
          since,
          verifiedAt: now,
        })
        this.invalidate()
        return true
      }
      case 'event.batch.settled': {
        const existing = this.bySession.get(sessionKey)
        if (!existing) return false
        const settledBatchId = strOrNull(payload.batch_id)
        // 陈旧 settled（上一批迟到完成）不得清掉刚启动的新批次
        if (existing.batchId && settledBatchId && existing.batchId !== settledBatchId) return false
        this.bySession.delete(sessionKey)
        this.invalidate()
        return true
      }
      case 'event.llm.request.started': {
        // 兼容分支：若上游事件未被 cap 过滤，收到 LLM 请求本身即是在途证据
        const model = formatModelLabel(payload.provider, payload.model)
        const existing = this.bySession.get(sessionKey)
        if (existing) {
          if (existing.model === model) return false
          this.bySession.set(sessionKey, { ...existing, model })
        } else {
          this.bySession.set(sessionKey, {
            sessionKey,
            agentId,
            batchId: null,
            model,
            since: now,
            verifiedAt: now,
          })
        }
        this.invalidate()
        return true
      }
      case 'event.llm.request.completed':
      case 'event.llm.request.failed': {
        const existing = this.bySession.get(sessionKey)
        if (!existing || existing.model === null) return false
        this.bySession.set(sessionKey, { ...existing, model: null })
        this.invalidate()
        return true
      }
      default:
        return false
    }
  }

  // 由 llm.metrics.snapshot 喂入模型标签：只更新仍活跃的会话，不凭此创建/删除会话
  setModel(sessionKey: string, model: string | null): boolean {
    const existing = this.bySession.get(sessionKey)
    if (!existing || existing.model === model) return false
    this.bySession.set(sessionKey, { ...existing, model })
    this.invalidate()
    return true
  }

  // 用 sessions.queue.get 的 in_flight 对账单会话：在跑则确认/补捞并刷新 verifiedAt，否则清除
  reconcileSession(sessionKey: string, inFlightBatchId: string | null, now: number): boolean {
    const existing = this.bySession.get(sessionKey)
    if (inFlightBatchId !== null) {
      const agentId = existing?.agentId ?? agentIdFromSessionKey(sessionKey)
      if (!agentId) return false
      if (existing && existing.batchId === inFlightBatchId) {
        // 同一批次已确认仍在跑：原地刷新内部核实时间，不改 UI 快照引用
        existing.verifiedAt = now
        return false
      }
      const next: SessionActivity = existing
        ? { ...existing, batchId: inFlightBatchId, verifiedAt: now }
        : { sessionKey, agentId, batchId: inFlightBatchId, model: null, since: now, verifiedAt: now }
      this.bySession.set(sessionKey, next)
      this.invalidate()
      return true
    }
    if (!existing) return false
    this.bySession.delete(sessionKey)
    this.invalidate()
    return true
  }

  // 快照缓存：内容未变时返回同一引用，供 useSyncExternalStore 安全比较
  getSessionActivity(sessionKey: string | null): SessionActivity | null {
    if (sessionKey === null) return null
    if (this.sessionCache.has(sessionKey)) return this.sessionCache.get(sessionKey) ?? null
    const value = this.bySession.get(sessionKey) ?? null
    this.sessionCache.set(sessionKey, value)
    return value
  }

  getAgentActivity(agentId: string | undefined): AgentActivity | null {
    if (!agentId) return null
    if (this.agentCache.has(agentId)) return this.agentCache.get(agentId) ?? null
    const sessions: SessionActivity[] = []
    for (const entry of this.bySession.values()) {
      if (entry.agentId === agentId) sessions.push(entry)
    }
    sessions.sort((a, b) => a.since - b.since)
    const value: AgentActivity | null =
      sessions.length === 0
        ? null
        : {
            agentId,
            count: sessions.length,
            model: sessions.find((item) => item.model !== null)?.model ?? null,
            sessionKeys: sessions.map((item) => item.sessionKey),
          }
    this.agentCache.set(agentId, value)
    return value
  }
}
