// 记忆视图（Agent 详情「记忆」tab / /memory）：五层 Markdown 文件
// （memory.list / read / status）与 memory.save / note 的 FTS 索引条目
// （memory.entries.list）。受控投影是日历写回批次，不是 Agent 记忆，不挂在本页。

import { useQuery } from '@tanstack/react-query'
import { useMemo, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import type { MemoryLayerMeta, MemoryNoteMeta } from '../api/types'
import { agentsList, memoryEntriesList, memoryList, memoryRead, memoryStatus } from '../api/commands'
import { Badge, Btn, Empty, ErrorAlert, Loading, Panel, errorText } from '../components/ui'

const LAYER_ORDER = ['soul', 'memory', 'user', 'history', 'note'] as const
const LAYER_LABEL: Record<string, string> = {
  soul: 'SOUL.md',
  memory: 'MEMORY.md',
  user: 'USER.md',
  history: 'HISTORY.md',
  note: '每日笔记',
}

interface MemoryPick {
  layer: string
  date?: string
}

function fmtBytes(bytes: number): string {
  return bytes.toLocaleString()
}

function layerMetaText(meta: MemoryLayerMeta | undefined, t: TFunction): string {
  if (!meta?.exists) return t('缺失')
  return t('{{bytes}} 字节 · {{lines}} 行', { bytes: fmtBytes(meta.bytes), lines: meta.lines })
}

// 独立 /memory 路由：没有 agentId，先让用户选一个智能体（按?tab=memory 进入详情）。
function MemoryAgentPicker() {
  const { t } = useTranslation()
  const agents = useQuery({ queryKey: ['agents'], queryFn: agentsList, retry: false })
  return (
    <Panel title={t('记忆：选择智能体')}>
      {agents.isLoading && <Loading />}
      {agents.isError && <ErrorAlert>{errorText(agents.error)}</ErrorAlert>}
      {agents.data && agents.data.agents.length === 0 && <Empty>{t('还没有智能体')}</Empty>}
      <ul className="space-y-1.5">
        {(agents.data?.agents ?? []).map((agent) => (
          <li key={agent.id}>
            <Link
              to={`/agents/${encodeURIComponent(agent.id)}?tab=memory`}
              className="flex items-center gap-2 rounded border border-neutral-800 bg-neutral-900 px-2.5 py-2 text-xs hover:border-emerald-800"
            >
              <span className="text-neutral-100">{agent.display_name || agent.id}</span>
              <code className="text-[11px] text-neutral-500">{agent.id}</code>
              <span className="ml-auto text-emerald-300">{t('查看记忆')}</span>
            </Link>
          </li>
        ))}
      </ul>
    </Panel>
  )
}

export function MemoryPage({ agentId }: { agentId?: string }) {
  if (!agentId) return <MemoryAgentPicker />
  return <AgentMemoryPage key={agentId} agentId={agentId} />
}

function AgentMemoryPage({ agentId }: { agentId: string }) {
  const { t } = useTranslation()
  const [picked, setPicked] = useState<MemoryPick | null>(null)
  const [entryQuery, setEntryQuery] = useState('')
  const [entrySearch, setEntrySearch] = useState('')
  const [expanded, setExpanded] = useState<string | null>(null)

  const listQuery = useQuery({
    queryKey: ['memory-list', agentId],
    queryFn: () => memoryList(agentId),
    retry: false,
  })
  const statusQuery = useQuery({
    queryKey: ['memory-status', agentId],
    queryFn: () => memoryStatus(agentId),
    retry: false,
  })
  const entriesQuery = useQuery({
    queryKey: ['memory-entries', agentId, entrySearch],
    queryFn: () => memoryEntriesList({ agent_id: agentId, query: entrySearch || undefined, limit: 50 }),
    retry: false,
  })

  const layers = listQuery.data?.layers ?? {}
  const notes: MemoryNoteMeta[] = listQuery.data?.notes ?? []

  // 默认选中首个有内容（或至少存在日期）的层；全空时落 MEMORY.md，明确显示「缺失」。
  const defaultPick = useMemo<MemoryPick>(() => {
    for (const layer of LAYER_ORDER) {
      if (layer === 'note') {
        const note = notes.find((item) => item.exists) ?? notes[0]
        if (note) return { layer, date: note.date }
        continue
      }
      if (layers[layer]?.exists) return { layer }
    }
    return { layer: 'memory' }
  }, [layers, notes])
  const active = picked ?? defaultPick
  const activeDate = active.layer === 'note' ? active.date : undefined

  const readQuery = useQuery({
    queryKey: ['memory-read', agentId, active.layer, activeDate ?? ''],
    queryFn: () =>
      memoryRead({ agent_id: agentId, layer: active.layer, ...(activeDate ? { date: activeDate } : {}) }),
    enabled: active.layer !== 'note' || Boolean(activeDate),
    retry: false,
  })

  function pickLayer(layer: string) {
    if (layer === 'note') {
      const note = notes.find((item) => item.exists) ?? notes[0]
      if (!note) return
      setPicked({ layer, date: note.date })
    } else {
      setPicked({ layer })
    }
  }

  function submitSearch(event: FormEvent) {
    event.preventDefault()
    setExpanded(null)
    setEntrySearch(entryQuery.trim())
  }

  function clearSearch() {
    setExpanded(null)
    setEntryQuery('')
    setEntrySearch('')
  }

  const entries = entriesQuery.data?.entries ?? []
  const total = entriesQuery.data?.total ?? 0
  const layerTitle = active.layer === 'note' ? `${LAYER_LABEL.note}${activeDate ? ` · ${activeDate}` : ''}` : (LAYER_LABEL[active.layer] ?? active.layer)

  return (
    <div className="space-y-3">
      {listQuery.isLoading && <Loading />}
      {listQuery.isError && <ErrorAlert>{errorText(listQuery.error)}</ErrorAlert>}
      {listQuery.data && (
        <Panel title={t('五层记忆（{{agent}}）', { agent: agentId })}>
          <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-5">
            {LAYER_ORDER.map((layer) => {
              const meta = layers[layer]
              const selected = active.layer === layer
              const unavailable = layer === 'note' && notes.length === 0
              return (
                <button
                  key={layer}
                  type="button"
                  disabled={unavailable}
                  onClick={() => pickLayer(layer)}
                  className={`rounded border px-2.5 py-2 text-left transition-colors ${
                    selected
                      ? 'border-emerald-600 bg-emerald-950/40'
                      : 'border-neutral-800 bg-neutral-900 hover:border-neutral-600'
                  } disabled:cursor-default disabled:opacity-50`}
                >
                  <div className="text-xs font-medium text-neutral-100">{t(LAYER_LABEL[layer])}</div>
                  {layer === 'note' && meta?.exists ? (
                    <div className="mt-0.5 text-[11px] text-neutral-500">
                      {t('{{n}} 篇笔记 · {{bytes}} 字节', { n: meta.count ?? notes.length, bytes: fmtBytes(meta.bytes) })}
                    </div>
                  ) : (
                    <div className="mt-0.5 text-[11px] text-neutral-500">{layerMetaText(meta, t)}</div>
                  )}
                </button>
              )
            })}
          </div>
          {active.layer === 'note' && notes.length > 0 && (
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-neutral-500">{t('选择日期')}</span>
              {notes.map((note) => (
                <button
                  key={note.date}
                  type="button"
                  onClick={() => setPicked({ layer: 'note', date: note.date })}
                  className={`rounded border px-1.5 py-0.5 text-[11px] ${
                    activeDate === note.date
                      ? 'border-emerald-700 bg-emerald-950/50 text-emerald-200'
                      : 'border-neutral-800 text-neutral-400 hover:border-neutral-600'
                  }`}
                >
                  {note.date}
                </button>
              ))}
            </div>
          )}
          <p className="mt-2 text-[11px] text-neutral-500">
            {t('memory.save 的条目在下方索引区；这里读的是 memory.write 维护的五层 Markdown 文件。')}
          </p>
        </Panel>
      )}

      {listQuery.data && (
        <Panel title={t('内容 · {{layer}}', { layer: layerTitle })}>
          {readQuery.isLoading && <Loading />}
          {readQuery.isError && <ErrorAlert>{errorText(readQuery.error)}</ErrorAlert>}
          {readQuery.data && (
            <>
              <div className="flex flex-wrap items-center gap-2 text-[11px] text-neutral-500">
                <span>{t('{{bytes}} 字节', { bytes: fmtBytes(readQuery.data.bytes) })}</span>
                <span>sha256 {readQuery.data.sha256.slice(0, 16)}…</span>
                {!readQuery.data.exists && <Badge tone="muted">{t('文件尚未创建')}</Badge>}
              </div>
              {readQuery.data.exists ? (
                <pre className="mt-2 max-h-[36rem] overflow-auto whitespace-pre-wrap break-words rounded border border-neutral-800 bg-neutral-950 p-2.5 text-xs leading-relaxed text-neutral-200">
                  {readQuery.data.content}
                </pre>
              ) : (
                <Empty>{t('这一层还没有内容')}</Empty>
              )}
            </>
          )}
        </Panel>
      )}

      <Panel title={t('已保存的记忆条目（{{n}}）', { n: total })}>
        <p className="mb-2 text-[11px] text-neutral-500">
          {t('memory.save 写入的 FTS 索引条目（kind=memory）与每日笔记索引；搜索留空显示最近 50 条。')}
        </p>
        <form onSubmit={submitSearch} className="flex flex-wrap items-center gap-1.5">
          <input
            value={entryQuery}
            onChange={(event) => setEntryQuery(event.target.value)}
            placeholder={t('搜索 key 或正文')}
            aria-label={t('搜索已保存的记忆条目')}
            className="min-w-52 flex-1 rounded border border-neutral-700 bg-neutral-950 px-2 py-1.5 text-xs text-neutral-100"
          />
          <Btn type="submit" tone="primary">
            {t('搜索')}
          </Btn>
          {entrySearch && (
            <Btn type="button" tone="ghost" onClick={clearSearch}>
              {t('清空')}
            </Btn>
          )}
        </form>
        {entriesQuery.isLoading && <Loading />}
        {entriesQuery.isError && <ErrorAlert>{errorText(entriesQuery.error)}</ErrorAlert>}
        {entriesQuery.data && entries.length === 0 && (
          <Empty>{entrySearch ? t('没有匹配的记忆条目') : t('没有已保存的记忆条目')}</Empty>
        )}
        {entries.length > 0 && (
          <p className="mt-2 text-[11px] text-neutral-500">
            {entrySearch
              ? t('命中 {{n}} 条（最多显示 {{limit}} 条）', { n: total, limit: entriesQuery.data?.limit ?? entries.length })
              : t('共 {{n}} 条（最多显示 {{limit}} 条）', { n: total, limit: entriesQuery.data?.limit ?? entries.length })}
          </p>
        )}
        <ul className="mt-1.5 space-y-1.5">
          {entries.map((entry) => {
            const entryKey = `${entry.kind}:${entry.key}`
            const isExpanded = expanded === entryKey
            const body = entry.body.length > 360 && !isExpanded ? `${entry.body.slice(0, 360)}…` : entry.body
            return (
              <li key={entryKey} className="rounded border border-neutral-800 bg-neutral-900 px-2.5 py-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone="muted">{entry.kind}</Badge>
                  <code className="text-[11px] text-neutral-300">{entry.key}</code>
                  {entry.body.length > 360 && (
                    <button
                      type="button"
                      className="ml-auto text-[11px] text-emerald-300"
                      onClick={() => setExpanded(isExpanded ? null : entryKey)}
                    >
                      {isExpanded ? t('收起') : t('展开')}
                    </button>
                  )}
                </div>
                <pre className="mt-1 whitespace-pre-wrap break-words text-xs text-neutral-300">{body}</pre>
              </li>
            )
          })}
        </ul>
      </Panel>

      {statusQuery.data && (
        <Panel title={t('记忆状态')}>
          <div className="grid gap-x-6 gap-y-1 text-[11px] text-neutral-400 sm:grid-cols-2">
            <span>
              {t('注入')}：{statusQuery.data.inject.enabled ? t('开') : t('关')} · SOUL {statusQuery.data.inject.soul} ·
              MEMORY {statusQuery.data.inject.memory} · USER {statusQuery.data.inject.user}
            </span>
            <span>
              {t('巩固')}：{statusQuery.data.consolidate.enabled ? t('开') : t('关')} ·
              {t('阈值 {{n}} 条', { n: statusQuery.data.consolidate.window })} ·
              {t('闲置 {{minutes}} 分钟', { minutes: Math.round(statusQuery.data.consolidate.idle_after_seconds / 60) })}
            </span>
            <span>
              {t('巩固游标')}：{statusQuery.data.consolidation.cursor ?? '—'} · {t('上次')}：
              {statusQuery.data.consolidation.last_at ?? '—'} · {statusQuery.data.consolidation.inflight ? t('进行中') : t('空闲')}
            </span>
            <span>
              {t('已索引每日笔记')}：{statusQuery.data.indexed_notes} · {t('历史每行字符')}：
              {statusQuery.data.history.entry_chars} · {t('历史上限')}：{statusQuery.data.history.max_lines}
            </span>
          </div>
        </Panel>
      )}
    </div>
  )
}
