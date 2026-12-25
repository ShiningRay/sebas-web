// 会话视图（契约 §5.3 / WP4-WP5 补记）：
// - 三分区列表（运行中 / Fork 运行中 / 归档），与 sessions.list 过滤口径一致。
// - 转录：先拉快照再按 after_cursor 增量；归档会话拒绝游标 → 整份回放；
//   PAGE_SIZE=200，DOM 窗口 800（更早条目只留计数）。
// - 提交：只有 agent:<id>:local:tui:<peer> 会话可输入；200 只表示已入 bus，
//   终态看 tui.submissions.get 与 tui.admission 事件；幂等键复用，conflict 不换键重发。
// - 生命周期：归档（单会话）；休眠与 GC 是批量运维操作，放工具条。

import { useCallback, useEffect, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { approvalsPending, sessionsArchive, sessionsDormant, sessionsGc, sessionsList, sessionsRead } from '../api/commands'
import type { SessionEntry, SubmissionRecord, TranscriptEntry } from '../api/types'
import { Markdown } from '../components/Markdown'
import { OtherApprovalsBanner, SessionApprovalsList } from '../components/SessionApprovals'
import { countApprovalsByRunId, partitionApprovalsForSession } from '../lib/approvals'
import {
  SubmissionTracker,
  isTuiSession,
  partitionSessions,
  submissionView,
} from '../lib/semantics'
import { eventFeed } from '../lib/sse'
import { useSessionActivity } from '../lib/useAgentActivity'
import { relativeTime, sessionLabel, sessionMeta } from '../lib/sessionLabel'
import { Badge, Btn, Empty, ErrorAlert, Loading, Panel, errorText } from '../components/ui'

const PAGE_SIZE = 200
const VIRTUAL_THRESHOLD = 800

// 聊天头像：agent 用配置头像（#659 两形态：emoji / 绝对 URL，首字母回退）。
function ChatAvatar({ agent, name }: { agent?: import('../api/types').AgentEntry | null; name: string }) {
  if (agent?.avatar_kind === 'emoji' && agent.avatar) {
    return <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-neutral-800 text-xs">{agent.avatar}</span>
  }
  if (agent?.avatar_kind === 'url' && agent.avatar) {
    return <img src={String(agent.avatar)} alt={`${name} avatar`} loading="lazy" className="h-6 w-6 shrink-0 rounded-full border border-neutral-700 object-cover" />
  }
  return <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-neutral-800 text-[10px] text-neutral-400">{name.slice(0, 1).toUpperCase()}</span>
}

export function SessionsPage({ agentFilter, agent }: { agentFilter?: string; agent?: import('../api/types').AgentEntry | null } = {}) {
  const { t, i18n } = useTranslation()
  const queryClient = useQueryClient()
  const listQuery = useQuery({ queryKey: ['sessions', agentFilter ?? null], queryFn: () => sessionsList(undefined, agentFilter) })
  // 待决审批：与顶栏角标 / ApprovalsPage 共用 queryKey ['approvals']（SSE event.approval.*
  // 由 App.tsx 统一 invalidate），3s 轮询兜底与转录轮询同频；只在会话页挂载时开启。
  const approvalsQuery = useQuery({ queryKey: ['approvals'], queryFn: approvalsPending, refetchInterval: 3000 })
  const entries = listQuery.data?.entries ?? []
  const partitions = partitionSessions(entries)

  const [selected, setSelected] = useState<{ key: string; archived: boolean } | null>(null)
  const pendingApprovals = approvalsQuery.data?.pending ?? []
  const approvalCounts = countApprovalsByRunId(pendingApprovals)
  const sessionApprovals = partitionApprovalsForSession(pendingApprovals, selected?.key ?? null)
  const [transcript, setTranscript] = useState<TranscriptEntry[]>([])
  const [cursor, setCursor] = useState<number | null>(null)
  const [hasMore, setHasMore] = useState(false)
  const [transcriptError, setTranscriptError] = useState('')
  const [opsError, setOpsError] = useState('')
  // ---- 转录面板滚动语义（2026-12-20 用户裁决）----
  // 打开/切换会话自动滚底；持续来新消息时贴底跟随；用户上翻离开底部则停止
  // 跟随并显示「跳到最新」浮层箭头（带未读新条目数），点击即回底部。
  const scrollRef = useRef<HTMLDivElement>(null)
  const [atBottom, setAtBottom] = useState(true)
  const [freshCount, setFreshCount] = useState(0)
  // cursor 的 ref 镜像：轮询 interval 不因 cursor 变化重建，闭包读 ref 拿最新值。
  const cursorRef = useRef<number | null>(null)

  // 默认会话：数据到达后自动选中列表第一条（运行中 → fork → 归档顺序的
  // 第一个非空分区），省一次空态点击；用户显式选择后不再自动改选。
  const firstSession = partitions.active[0] ?? partitions.fork[0] ?? partitions.archived[0]
  useEffect(() => {
    if (firstSession && !selected) {
      setSelected({ key: firstSession.session_key, archived: firstSession.status === 'archived' })
    }
  }, [firstSession, selected])

  // 选中后加载转录（快照 + 分页游标）。增量响应按响应到达序并发对账时可能
  // 乱序：带 after_cursor 的追加在 setTranscript 前校验该响应仍晚于当前游标，
  // 过期响应（慢于更新响应到达）直接丢弃，不重复追加。
  const loadTranscript = useCallback(
    async (key: string, archived: boolean, afterCursor: number | null) => {
      try {
        const payload = await sessionsRead({
          session_key: key,
          limit: archived ? undefined : PAGE_SIZE,
          after_cursor: archived || afterCursor === null ? undefined : afterCursor,
        })
        // entries 是 JSON 字符串数组（服务层 to_json），此处二次解析为对象。
        const incoming = (payload.entries ?? []).map((entry) =>
          typeof entry === 'string' ? (JSON.parse(entry) as TranscriptEntry) : entry,
        )
        if (afterCursor !== null && !archived) {
          // 增量响应乱序防护：全部条目都不晚于当前游标（含空响应）即过期丢弃，
          // 避免慢响应把新条目重复追加一遍。
          const stale = cursorRef.current !== null && incoming.every((entry) => typeof entry.cursor !== 'number' || entry.cursor <= cursorRef.current!)
          if (stale) return
        }
        setTranscript((prev) => (afterCursor === null ? incoming : [...prev, ...incoming]))
        const last = incoming.at(-1)
        if (last && typeof last.cursor === 'number') {
          cursorRef.current = last.cursor
          setCursor(last.cursor)
        }
        setHasMore(payload.has_more === true)
        setTranscriptError('')
      } catch (error) {
        setTranscriptError(errorText(error))
      }
    },
    [],
  )

  function selectSession(entry: SessionEntry) {
    const archived = entry.status === 'archived'
    setSelected({ key: entry.session_key, archived })
    setTranscript([])
    cursorRef.current = null
    setCursor(null)
    setHasMore(false)
    setTranscriptError('')
    // 切会话即视为「要看最新」：重置贴底态并清未读计数，首次转录到达后滚底。
    setAtBottom(true)
    setFreshCount(0)
  }

  // ---- 滚动语义三件套 ----
  const AT_BOTTOM_EPSILON = 40
  function scrollToBottom(smooth = false) {
    const el = scrollRef.current
    if (!el) return
    el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' })
  }
  function handleTranscriptScroll() {
    const el = scrollRef.current
    if (!el) return
    setAtBottom(el.scrollHeight - el.scrollTop - el.clientHeight < AT_BOTTOM_EPSILON)
  }

  const visible = transcript.slice(-VIRTUAL_THRESHOLD)
  const dropped = transcript.length - visible.length

  // 打开/切换会话滚底 + 新条目贴底跟随：key 变化重置基准（首条到达即滚底）；
  // 之后每批新条目——贴底则跟随到底，未贴底则累加箭头上的未读计数。
  const prevKeyRef = useRef<string | null>(null)
  const prevVisibleRef = useRef(0)
  useEffect(() => {
    const key = selected?.key ?? null
    const count = visible.length
    if (key !== prevKeyRef.current) {
      prevKeyRef.current = key
      prevVisibleRef.current = count
      if (count > 0) scrollToBottom()
      return
    }
    if (count > prevVisibleRef.current) {
      const added = count - prevVisibleRef.current
      prevVisibleRef.current = count
      if (atBottom) scrollToBottom()
      else setFreshCount((n) => n + added)
      return
    }
    if (count < prevVisibleRef.current) prevVisibleRef.current = count
  }, [selected, visible.length, atBottom])

  // 当前会话出现新的待审批（SSE 或 3s 轮询到达）时自动滚底，确保卡片进入视野。
  const prevApprovalIdsRef = useRef<Set<string>>(new Set())
  const currentApprovalKey = sessionApprovals.current.map((item) => item.id).join(',')
  useEffect(() => {
    const ids = new Set(sessionApprovals.current.map((item) => item.id))
    const hasNew = [...ids].some((id) => !prevApprovalIdsRef.current.has(id))
    prevApprovalIdsRef.current = ids
    if (hasNew) scrollToBottom(true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentApprovalKey])

  // 选中会话变化（含首屏自动选中与显式点击）即拉取转录。原实现只在显式点击
  // 与 SSE 对账时拉，自动选中路径漏拉——面板停在「没有转录条目」，直到下一次
  // 发送终态或 SSE 批次才补读，历史条目看起来像「突然出现」。
  useEffect(() => {
    if (selected) void loadTranscript(selected.key, selected.archived, null)
  }, [selected, loadTranscript])

  // 工作中状态条与列表圆点统一读共享 agentActivity store（同源、切会话随 key 自然切换）：
  // 在途由 batch.started/settled + sessions.queue.get 对账确认；模型名由 llm.metrics.snapshot
  // 轮询补充（HTTP SSE 收不到带 llm.metrics cap 的 llm.request.* 事件，旧分支因此从未触发）。
  const sessionActivity = useSessionActivity(selected?.key ?? null)
  const busy = sessionActivity ? { model: sessionActivity.model } : null

  // SSE 批次到达 → 对账当前会话（SSE 只作提示，权威仍是查询）。
  useEffect(() => {
    const unsubscribe = eventFeed.addBatchListener(() => {
      if (selected) {
        void loadTranscript(selected.key, selected.archived, cursorRef.current)
      }
      void queryClient.invalidateQueries({ queryKey: ['sessions'] })
    })
    return unsubscribe
  }, [selected, loadTranscript, queryClient])

  // 轮询兜底（3s 增量对账）：事件链任何一环失效（SSE 断线、事件未发布、
  // 批次判定失灵）时，选中会话的新消息仍能在秒级出现，不依赖 SSE 完好。
  // interval 不随 cursor 重建；闭包经 cursorRef 读最新游标。归档会话整份
  // 回放无增量语义，不轮询。
  useEffect(() => {
    if (!selected || selected.archived) return
    const timer = setInterval(() => {
      void loadTranscript(selected.key, false, cursorRef.current)
    }, 3000)
    return () => clearInterval(timer)
  }, [selected, loadTranscript])

  // 生命周期操作（token 闸后；服务端错误原文回显）。
  const archiveMutation = useMutation({
    mutationFn: (key: string) => sessionsArchive(key),
    onSuccess: async () => {
      setOpsError('')
      await queryClient.invalidateQueries({ queryKey: ['sessions'] })
    },
    onError: (error) => setOpsError(errorText(error)),
  })
  const dormantMutation = useMutation({
    mutationFn: (days: number) => sessionsDormant(days),
    onSuccess: async () => {
      setOpsError('')
      await queryClient.invalidateQueries({ queryKey: ['sessions'] })
    },
    onError: (error) => setOpsError(errorText(error)),
  })
  const gcMutation = useMutation({
    mutationFn: () => sessionsGc(true),
    onSuccess: async () => {
      setOpsError('')
      await queryClient.invalidateQueries({ queryKey: ['sessions'] })
    },
    onError: (error) => setOpsError(errorText(error)),
  })

  function renderPartition(id: string, label: string, items: SessionEntry[]) {
    return (
      <div key={id} data-partition={id}>
        <h3 className="mb-1 text-xs font-medium text-neutral-400">{t(label)}（{items.length}）</h3>
        {items.length === 0 ? (
          <p className="px-1 py-1 text-[11px] text-neutral-600">{t('无')}</p>
        ) : (
          <ul className="space-y-1">
            {items.map((entry) => {
              const active = selected?.key === entry.session_key
              // 标题走派生标签（后端暴露标题字段后在此优先取用，见 lib/sessionLabel），
              // 原始键降为悬浮提示，运营检索仍可取。智能体详情页内不回显 agent 段。
              const label = sessionLabel(entry.session_key, t)
              const meta = sessionMeta(entry, label, {
                agent: !agentFilter,
                time: relativeTime(entry.last_active_at, i18n.language),
                status: entry.status ? t(entry.status) : '',
              })
              return (
                <li key={entry.session_key}>
                  <button
                    type="button"
                    aria-selected={active}
                    title={entry.session_key}
                    onClick={() => selectSession(entry)}
                    className={`w-full rounded border px-2 py-1.5 text-left transition-colors ${
                      active
                        ? 'border-emerald-700 bg-emerald-950/40'
                        : 'border-neutral-800 bg-neutral-900 hover:bg-neutral-800'
                    }`}
                  >
                    <span className="flex items-center justify-between gap-2 text-xs text-neutral-100">
                      <span className="truncate">{label.title}</span>
                      <span className="flex shrink-0 items-center gap-1.5">
                        {(approvalCounts.get(entry.session_key) ?? 0) > 0 && (
                          <span title={t('该会话有待审批')}>
                            <Badge tone="warn">⚑ {approvalCounts.get(entry.session_key)}</Badge>
                          </span>
                        )}
                        <SessionRunningDot sessionKey={entry.session_key} />
                      </span>
                    </span>
                    <span className="block truncate text-[11px] text-neutral-500" title={entry.last_active_at}>
                      {meta.join(' · ')}
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </div>
    )
  }


  return (
    <div className="grid gap-3 lg:grid-cols-[320px_1fr]">
      <div className="space-y-3">
        <Panel
          title={t('会话')}
          actions={
            <div className="flex items-center gap-1.5">
              <Btn
                tone="ghost"
                disabled={dormantMutation.isPending}
                onClick={() => dormantMutation.mutate(14)}
                title={t('把 14 天前不活跃的会话标记为休眠（批量）')}
              >
                {t('休眠>14d')}
              </Btn>
              <Btn
                tone="ghost"
                disabled={gcMutation.isPending}
                onClick={() => {
                  if (window.confirm(t('确认 GC 已归档会话导出目录？（confirm=true）'))) gcMutation.mutate()
                }}
              >
                GC
              </Btn>
            </div>
          }
        >
          {listQuery.isLoading && <Loading />}
          {listQuery.isError && <ErrorAlert>{errorText(listQuery.error)}</ErrorAlert>}
          <div className="space-y-3">
            {renderPartition('active', '运行中', partitions.active)}
            {renderPartition('fork', '分身运行中', partitions.fork)}
            {renderPartition('archived', '归档', partitions.archived)}
          </div>
          {opsError && <ErrorAlert>{opsError}</ErrorAlert>}
        </Panel>
      </div>

      <div className="space-y-3">
        {selected ? (
          <>
            <Panel
              // 面板标题：人读标签在上、原始键等宽小字在下——键仍是可取用的权威标识。
              title={
                <div className="min-w-0 break-words leading-normal" title={selected.key}>
                  <div>{sessionLabel(selected.key, t).title}</div>
                  <code className="block break-all font-mono text-[11px] font-normal text-neutral-500">{selected.key}</code>
                </div>
              }
              actions={
                <div className="flex items-center gap-1.5">
                  {selected.archived && <Badge tone="warn">{t('归档只读 · 整份回放')}</Badge>}
                  {!selected.archived && <Badge tone="ok">{t('可增量')}</Badge>}
                  {!selected.archived && (
                    <Btn
                      tone="danger"
                      disabled={archiveMutation.isPending}
                      onClick={() => archiveMutation.mutate(selected.key)}
                    >
                      {t('归档')}
                    </Btn>
                  )}
                </div>
              }
            >
              <div className="mb-1 flex items-center justify-between text-[11px] text-neutral-500">
                <span>
                  {transcript.length} {t('条')}{dropped > 0 ? ` · ${t('更早 {{n}} 条未渲染', { n: dropped })}` : ''}
                </span>
                {hasMore && cursor !== null && !selected.archived && (
                  <Btn tone="ghost" onClick={() => void loadTranscript(selected.key, false, cursor)}>
                    {t('加载更早（下一页）')}
                  </Btn>
                )}
              </div>
              {transcriptError && <ErrorAlert>{transcriptError}</ErrorAlert>}
              <OtherApprovalsBanner
                others={sessionApprovals.others}
                entries={entries}
                onSelectSession={selectSession}
              />
              <div className="relative">
                <div ref={scrollRef} onScroll={handleTranscriptScroll} className="h-[46vh] overflow-auto rounded bg-neutral-950 px-3 py-2">
                {visible.length === 0 ? (
                  <Empty>{t('没有转录条目')}</Empty>
                ) : (
                  visible.map((entry) => {
                    // 聊天式布局：user 在右侧（天蓝气泡），agent 在左侧带头像昵称。
                    const isUser = entry.role === 'user'
                    const agentName = agent?.display_name || agent?.id || agentFilter || '?'
                    return (
                    <div key={entry.cursor}>
                      {/* 长水平分割线居中显示序号：cursor 即 transcripts.id（增量拉取游标） */}
                      <div className="flex items-center gap-2 py-1.5" role="separator" aria-label={`cursor ${entry.cursor}`}>
                        <span className="h-px flex-1 bg-neutral-800" />
                        <span className="text-[10px] text-neutral-600">{entry.cursor}</span>
                        <span className="h-px flex-1 bg-neutral-800" />
                      </div>
                      <div className={`flex items-start gap-2 pb-1.5 ${isUser ? 'flex-row-reverse' : ''}`}>
                        {isUser ? (
                          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-sky-900/60 text-[10px] text-sky-300">{t('你')}</span>
                        ) : (
                          <ChatAvatar agent={agent} name={agentName} />
                        )}
                        {/* min-w-0：fenced code nowrap 后 min-content 可能远宽于 85% 上限，
                            不放开收缩就会顶爆气泡列，转录区出现横向溢出。 */}
                        <div className={`flex min-w-0 max-w-[85%] flex-col gap-0.5 ${isUser ? 'items-end' : 'items-start'}`}>
                          <div className={`flex items-center gap-2 text-[11px] text-neutral-500 ${isUser ? 'flex-row-reverse' : ''}`}>
                            <span className="text-neutral-400">{isUser ? t('你') : agentName}</span>
                            <span>{entry.created_at}</span>
                          </div>
                          {/* 聊天正文 Markdown（2026-12-21 用户要求，双侧行为一致）：
                              容器保留 whitespace-pre-wrap——mdast 段落文本节点带真实
                              换行符，用户手敲的单换行不塌行。fenced code 的 pre 必须
                              显式覆写成 pre-wrap（UA 默认 white-space:pre 为 nowrap，
                              min-content 顶到行宽会沿 1fr 网格轨道逐层撑破面板——实测
                              879px 卡片溢出 717px 轨道，min-w-0 拦不住 intrinsic 传播）。
                              overflow-wrap 用 anywhere 而非 break-words：紧凑 JSON 等
                              无空格长 token（实测 min-content 700px）只有 anywhere 会
                              把换行机会计入 min-content 计算，气泡才能真正收进轨道。 */}
                          <Markdown
                            className={`whitespace-pre-wrap [overflow-wrap:anywhere] rounded-lg border px-2.5 py-1.5 text-xs [&_pre]:whitespace-pre-wrap ${
                              isUser ? 'border-sky-800 bg-sky-950/60 text-neutral-100' : 'border-neutral-800 bg-neutral-900 text-neutral-200'
                            }`}
                          >
                            {entry.content}
                          </Markdown>
                        </div>
                      </div>
                    </div>
                    )
                  })
                )}
                <SessionApprovalsList
                  items={sessionApprovals.current}
                  onDecided={() => {
                    if (selected) void loadTranscript(selected.key, selected.archived, cursorRef.current)
                  }}
                />
                {busy && (
                  <div className="flex items-center gap-2 py-1.5 pl-1 text-[11px] text-neutral-400" aria-live="polite">
                    <span aria-hidden className="animate-pulse text-emerald-400">▍</span>
                    <span>
                      {busy.model ? t('正在调用 {{model}}…', { model: busy.model }) : t('正在处理…')}
                    </span>
                  </div>
                )}
                </div>
                {!atBottom && visible.length > 0 && (
                  <button
                    type="button"
                    onClick={() => scrollToBottom(true)}
                    aria-label={t('跳到最新')}
                    title={freshCount > 0 ? t('{{n}} 条新消息', { n: freshCount }) : undefined}
                    className="absolute bottom-3 right-4 flex items-center gap-1.5 rounded-full border border-neutral-700 bg-neutral-900/90 px-2.5 py-1.5 text-xs text-neutral-200 shadow-lg transition-colors hover:bg-neutral-800"
                  >
                    <span aria-hidden>↓</span>
                    {t('跳到最新')}
                    {freshCount > 0 && <Badge tone="info">{freshCount}</Badge>}
                  </button>
                )}
              </div>
            </Panel>
            <Composer
              sessionKey={selected.key}
              archived={selected.archived}
              onSettled={() => {
                if (selected) void loadTranscript(selected.key, selected.archived, cursor)
              }}
            />
          </>
        ) : (
          <Panel title={t('转录')}>
            <Empty>{t('从左侧选择一个会话')}</Empty>
          </Panel>
        )}
      </div>
    </div>
  )
}

// ---- 提交状态机（M9.1-WP5）：与页面解耦的状态都收在 Composer 内 ----

function Composer({
  sessionKey,
  archived,
  onSettled,
}: {
  sessionKey: string
  archived: boolean
  onSettled: () => void
}) {
  const queryClient = useQueryClient()
  const { t } = useTranslation()
  const trackerRef = useRef(new SubmissionTracker())
  const [record, setRecord] = useState<SubmissionRecord | null>(null)
  const [composerError, setComposerError] = useState('')
  const [input, setInput] = useState('')
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null)

  const tui = isTuiSession(sessionKey)

  // 刷新恢复：先按持久快照找回，再以服务端状态覆盖；非终态则继续轮询。
  useEffect(() => {
    setRecord(null)
    setComposerError('')
    if (!tui) return
    const tracker = trackerRef.current
    void tracker.restore(sessionKey).then((restored) => {
      if (restored) {
        setRecord(restored)
        if (!submissionView(restored.status).terminal) startPoll(restored)
      }
    })
    return () => stopPoll()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionKey])

  function stopPoll() {
    if (pollRef.current) clearInterval(pollRef.current)
    pollRef.current = null
  }

  function startPoll(from: SubmissionRecord) {
    stopPoll()
    pollRef.current = setInterval(() => {
      void trackerRef.current.refresh(from).then((next) => {
        if (!next) {
          stopPoll()
          setRecord(null)
          return
        }
        setRecord(next)
        if (submissionView(next.status).terminal) {
          stopPoll()
          // 终态后对账一次转录（SSE 事件路径另有批次对账，这里是轮询路径）。
          onSettled()
          void queryClient.invalidateQueries({ queryKey: ['sessions'] })
        }
      })
    }, 1000)
  }

  // SSE admission 事件到达 → 立即更新（权威仍是轮询与查询）。
  useEffect(() => {
    const unsubscribe = eventFeed.addBatchListener((events) => {
      for (const event of events) {
        if (event.type !== 'event.tui.admission') continue
        const payload = (event.parsed as { payload?: Record<string, unknown> } | null)?.payload
        setRecord((current) => {
          if (!current) return current
          if (String(payload?.client_submission_id ?? '') !== current.clientSubmissionId) return current
          const next: SubmissionRecord = {
            ...current,
            status: String(payload?.status ?? current.status),
            reason: (payload?.reason as string | undefined) ?? current.reason,
          }
          if (submissionView(next.status).terminal) stopPoll()
          return next
        })
      }
    })
    return unsubscribe
  }, [])

  async function send(reuseId: string | null) {
    const content = input.trim()
    if (content === '') return
    const tracker = trackerRef.current
    const result = await tracker.submit(sessionKey, content, reuseId)
    if (result.kind === 'ok') {
      setComposerError('')
      setInput('')
      setRecord(result.record)
      if (!submissionView(result.record.status).terminal) startPoll(result.record)
    } else if (result.kind === 'conflict') {
      // 同键不同文：如实呈现，不静默换键重发（换键等于二次入 bus）。
      setComposerError(t('client_submission_conflict · 同一提交键内容不同，未重发'))
    } else {
      setComposerError(t('发送失败：{{error}}（可重试，复用同一提交键）', { error: result.error }))
    }
  }

  const view = record ? submissionView(record.status, record.reason) : null
  const canRetry = record !== null && record.status === 'error' && record.content === input.trim()

  if (archived) {
    return (
      <Panel title={t('对话输入')}>
        <Empty>{t('归档会话只读，不能提交')}</Empty>
      </Panel>
    )
  }

  return (
    <Panel title={t('对话输入')}>
      {!tui ? (
        <Empty>{t('该会话不是 tui 本地会话（agent:<id>:local:tui:<peer>），不能提交')}</Empty>
      ) : (
        <>
          <div className="flex items-end gap-2">
            <textarea
              value={input}
              rows={2}
              disabled={false}
              placeholder={t('Enter 发送；Shift+Enter 换行')}
              onChange={(event) => setInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey) {
                  event.preventDefault()
                  void send(canRetry ? record!.clientSubmissionId : null)
                }
              }}
              className="min-w-0 flex-1 resize-y rounded border border-neutral-700 bg-neutral-950 px-2 py-1.5 text-xs text-neutral-100"
            />
            <Btn
              tone="primary"
              disabled={input.trim() === ''}
              onClick={() => void send(canRetry ? record!.clientSubmissionId : null)}
            >
              {t('发送')}
            </Btn>
          </div>
          <div className="mt-1.5 flex items-center gap-2 text-[11px]">
            {view ? (
              <Badge tone={view.tone === 'ok' ? 'ok' : view.tone === 'error' ? 'error' : 'warn'}>
                {t(view.label)}
                {view.detail ? ` · ${view.detail}` : ''}
              </Badge>
            ) : (
              <span className="text-neutral-500">{t('打开状态只代表「已入 bus」，终态看准入状态')}</span>
            )}
            {record && <span className="text-neutral-600">{record.clientSubmissionId}</span>}
          </div>
          {composerError && <ErrorAlert>{composerError}</ErrorAlert>}
        </>
      )}
    </Panel>
  )
}

// 会话列表行的在途小绿点：与上方工作中状态条同一个 store，未选中会话在跑也能看见。
function SessionRunningDot({ sessionKey }: { sessionKey: string }) {
  const { t } = useTranslation()
  const activity = useSessionActivity(sessionKey)
  if (!activity) return null
  return (
    <span
      role="status"
      aria-label={t('正在处理…')}
      title={activity.model ? t('正在调用 {{model}}…', { model: activity.model }) : t('正在处理…')}
      className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-emerald-400"
    />
  )
}

// 订阅经 eventFeed.addBatchListener（多订阅者安全）；页面卸载即退订。
