// 日历视图（只读月历摊平）：五类来源（内部承诺 / 外部镜像 / 临时预计 / 提醒 /
// 定时工作流 cron）按日期摊平到 42 格月历，类型 + 相关 Agent 两组多选筛选可叠加，
// 点某天看当日明细。格子不做任何写操作，Today 六段仍是权威口径。
// 取数：commitments.list / reminders.list / external.objects.list / today.view /
// workflows.list / agents.list；归属与 cron 展开口径见 lib/calendar.ts 与 lib/cron.ts。

import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import {
  agentsList,
  commitmentsList,
  externalObjectsList,
  remindersList,
  todayView,
  workflowsList,
} from '../api/commands'
import type { CommitmentRow } from '../api/types'
import {
  CAL_SOURCES,
  NONE_KEY,
  OWNER_KINDS,
  calChipClass,
  collectCalendarEntries,
  entryPasses,
  monthCells,
  ownerKeysOf,
  ownerOptions,
  sortEntries,
  syncAgentSelection,
  ymd,
  type CalEntry,
  type CalSource,
  type CalendarMonth,
} from '../lib/calendar'
import { Badge, Btn, Empty, ErrorAlert, Loading, Panel, errorText } from '../components/ui'
import { CalendarConnectors } from './CalendarConnectors'
import { CalAvatar, CronPanel, LegendPanel, OwnershipPanel, UndatedPanel } from './CalendarPanels'

const ALL_SOURCE_IDS: CalSource[] = CAL_SOURCES.map((s) => s.id)
const DOW_LABELS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日']
const MAX_CHIPS_PER_CELL = 3

function sourceLabel(source: CalSource): string {
  return CAL_SOURCES.find((s) => s.id === source)?.label ?? source
}

function ownerLine(entry: CalEntry, t: (key: string) => string): string {
  if (entry.refs.length === 0) return t('无归属 agent')
  return entry.refs.map((r) => `${r.id}（${t(OWNER_KINDS[r.kind].label)}）`).join(' + ')
}

export function CalendarPage() {
  const { t } = useTranslation()
  const [month, setMonth] = useState<CalendarMonth>(() => {
    const n = new Date()
    return { y: n.getFullYear(), m: n.getMonth() }
  })
  const [selected, setSelected] = useState(() => ymd(new Date()))
  const [sources, setSources] = useState<CalSource[]>(ALL_SOURCE_IDS)
  const [agentSel, setAgentSel] = useState<string[] | null>(null)
  const [agentKnown, setAgentKnown] = useState<Record<string, boolean>>({})
  // 渲染期不取系统时钟（react purity）：now 只在挂载与「今天」按钮时刷新
  const [now, setNow] = useState(() => new Date())

  const agentsQ = useQuery({ queryKey: ['agents'], queryFn: agentsList, retry: false })
  const commitmentsQ = useQuery({ queryKey: ['commitments', 'calendar'], queryFn: () => commitmentsList(), retry: false })
  const remindersQ = useQuery({ queryKey: ['reminders'], queryFn: remindersList, retry: false })
  const todayQ = useQuery({ queryKey: ['today-view', 'calendar'], queryFn: () => todayView(), retry: false })
  const workflowsQ = useQuery({ queryKey: ['workflows'], queryFn: workflowsList, retry: false })
  const externalQ = useQuery({ queryKey: ['external-objects'], queryFn: externalObjectsList, retry: false })

  const todayKey = ymd(now)
  const agentById = useMemo(() => new Map((agentsQ.data?.agents ?? []).map((a) => [a.id, a])), [agentsQ.data])
  const workflows = useMemo(() => workflowsQ.data?.workflows ?? [], [workflowsQ.data])

  const all = useMemo(
    () =>
      collectCalendarEntries({
        now,
        month,
        commitments: (commitmentsQ.data?.commitments ?? []) as CommitmentRow[],
        reminders: remindersQ.data?.reminders ?? [],
        externalObjects: externalQ.data?.objects ?? [],
        projections: todayQ.data?.projections ?? [],
        workflows,
      }),
    [now, month, commitmentsQ.data, remindersQ.data, externalQ.data, todayQ.data, workflows],
  )
  const typed = useMemo(() => all.filter((e) => sources.includes(e.source)), [all, sources])
  const present = useMemo(() => [...new Set(typed.flatMap(ownerKeysOf))], [typed])
  const synced = useMemo(() => syncAgentSelection(agentSel, agentKnown, present), [agentSel, agentKnown, present])
  const enabled = synced.enabled
  const items = useMemo(() => typed.filter((e) => entryPasses(e, enabled)), [typed, enabled])
  const byDate = useMemo(() => {
    const map = new Map<string, CalEntry[]>()
    for (const e of items) {
      if (!e.date) continue
      const list = map.get(e.date) ?? []
      list.push(e)
      map.set(e.date, list)
    }
    return map
  }, [items])
  const undated = items.filter((e) => !e.date)
  const dayItems = sortEntries(byDate.get(selected) ?? [])
  const typeCounts = useMemo(() => {
    const counts = new Map<CalSource, number>()
    for (const e of all) counts.set(e.source, (counts.get(e.source) ?? 0) + 1)
    return counts
  }, [all])

  function toggleSource(id: CalSource) {
    setSources((cur) => (cur.includes(id) ? cur.filter((s) => s !== id) : [...cur, id]))
  }

  function toggleAgent(id: string) {
    setAgentSel(enabled.includes(id) ? enabled.filter((k) => k !== id) : [...enabled, id])
    setAgentKnown(synced.known)
  }

  function resetFilters() {
    setSources(ALL_SOURCE_IDS)
    setAgentSel(null)
    setAgentKnown({})
  }

  function shiftMonth(delta: number) {
    const d = new Date(month.y, month.m + delta, 1)
    setMonth({ y: d.getFullYear(), m: d.getMonth() })
  }

  function goToday() {
    const n = new Date()
    setNow(n)
    setMonth({ y: n.getFullYear(), m: n.getMonth() })
    setSelected(ymd(n))
  }

  const readErrors = [commitmentsQ.error, remindersQ.error, externalQ.error, todayQ.error].filter(Boolean)
  const isLoading = commitmentsQ.isLoading || remindersQ.isLoading || externalQ.isLoading || todayQ.isLoading
  const cells = monthCells(month)
  const agentChips = ownerOptions(typed, agentsQ.data?.agents ?? [])

  return (
    <div className="space-y-3">
      <Panel
        title={t('日历 · {{y}} 年 {{m}} 月', { y: month.y, m: month.m + 1 })}
        actions={
          <div className="flex items-center gap-1.5">
            <Btn tone="ghost" onClick={() => shiftMonth(-1)}>{t('‹ 上月')}</Btn>
            <Btn tone="default" onClick={goToday}>{t('今天')}</Btn>
            <Btn tone="ghost" onClick={() => shiftMonth(1)}>{t('下月 ›')}</Btn>
          </div>
        }
      >
        {readErrors.length > 0 && <ErrorAlert>{readErrors.map(errorText).join('；')}</ErrorAlert>}
        {isLoading && <Loading />}
        <div className="mb-2 flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] text-neutral-500">{t('类型')}</span>
          {ALL_SOURCE_IDS.map((id) => {
            const on = sources.includes(id)
            return (
              <button
                key={id}
                type="button"
                onClick={() => toggleSource(id)}
                className={
                  on
                    ? 'rounded border border-emerald-700 bg-emerald-900/40 px-1.5 py-0.5 text-[11px] text-emerald-200'
                    : 'rounded border border-neutral-700 bg-neutral-900 px-1.5 py-0.5 text-[11px] text-neutral-400'
                }
              >
                {t(sourceLabel(id))} {typeCounts.get(id) ?? 0}
              </button>
            )
          })}
          <span className="ml-2 text-[11px] text-neutral-500">{t('相关 Agent')}</span>
          {agentChips.map((chip) => {
            const on = enabled.includes(chip.id)
            const label =
              chip.id === NONE_KEY
                ? t('未标归属')
                : chip.agent?.display_name && chip.agent.display_name !== chip.agent.id
                  ? `${chip.agent.display_name} ${chip.agent.id}`
                  : (chip.agent?.id ?? chip.id)
            return (
              <button
                key={chip.id}
                type="button"
                onClick={() => toggleAgent(chip.id)}
                title={chip.id}
                className={
                  on
                    ? 'flex items-center gap-1 rounded border border-emerald-700 bg-emerald-900/40 px-1.5 py-0.5 text-[11px] text-emerald-200'
                    : 'flex items-center gap-1 rounded border border-neutral-700 bg-neutral-900 px-1.5 py-0.5 text-[11px] text-neutral-400'
                }
              >
                <CalAvatar agent={chip.agent} kind={chip.id === NONE_KEY ? 'none' : 'field'} size="xs" />
                {label} {chip.count}
              </button>
            )
          })}
          <Btn tone="ghost" onClick={resetFilters}>{t('重置')}</Btn>
        </div>
        {items.length === 0 && all.length > 0 && (
          <Empty>{t('当前筛选排除了本月全部条目（点「重置」恢复）')}</Empty>
        )}
        <div className="overflow-x-auto">
          <div className="grid min-w-[560px] grid-cols-7 gap-px border border-neutral-800 bg-neutral-800">
            {DOW_LABELS.map((label) => (
              <div key={label} className="bg-neutral-900 px-2 py-1 text-[11px] text-neutral-500">{t(label)}</div>
            ))}
            {cells.map((c) => {
              const cellEntries = sortEntries(byDate.get(c.key) ?? [])
              const n = cellEntries.length
              const cls = [
                'flex min-h-24 min-w-0 flex-col gap-1 p-1.5 text-left',
                c.out ? 'bg-neutral-950/60' : 'bg-neutral-950',
                c.key === todayKey ? 'ring-1 ring-inset ring-emerald-600' : '',
                c.key === selected ? 'bg-emerald-950/50' : '',
              ]
                .filter(Boolean)
                .join(' ')
              return (
                <button
                  key={c.key}
                  type="button"
                  className={cls}
                  title={t('{{key}} · {{n}} 条', { key: c.key, n })}
                  onClick={() => setSelected(c.key)}
                >
                  <span className="flex items-center gap-1 text-[11px] text-neutral-400">
                    <span className={c.out ? 'text-neutral-600' : ''}>
                      {c.first || c.out ? `${c.d.getMonth() + 1}/${c.d.getDate()}` : c.d.getDate()}
                    </span>
                    {c.key === todayKey && <Badge tone="info">{t('今天')}</Badge>}
                    {n > 0 && <span className="ml-auto text-neutral-500">{n}</span>}
                  </span>
                  {cellEntries.slice(0, MAX_CHIPS_PER_CELL).map((entry) => {
                    const primary = entry.refs[0] ?? null
                    return (
                      <span key={entry.id} className={`${calChipClass(entry)} flex items-start gap-1 px-1 py-0.5 text-[11px] leading-tight`} title={`${entry.time ? `${entry.time} ` : ''}${entry.title} · ${ownerLine(entry, t)}`}>
                        <CalAvatar
                          agent={primary ? agentById.get(primary.id) ?? null : null}
                          kind={primary ? primary.kind : 'none'}
                          id={primary?.id}
                          size="xs"
                        />
                        <span className="line-clamp-2 min-w-0 flex-1 text-left [overflow-wrap:anywhere]">
                          {entry.time ? `${entry.time} ` : ''}
                          {entry.title}
                        </span>
                      </span>
                    )
                  })}
                  {n > MAX_CHIPS_PER_CELL && (
                    <span className="text-[11px] text-neutral-500">{t('+{{n}} 条', { n: n - MAX_CHIPS_PER_CELL })}</span>
                  )}
                </button>
              )
            })}
          </div>
        </div>
        <p className="mt-2 text-[11px] text-neutral-500">
          {t('格子只读：五类来源按日期摊平（承诺 / 外部镜像 / 临时预计 / 提醒 / 定时工作流）；Today 六段仍是权威口径。')}
        </p>
      </Panel>

      <CalendarConnectors />

      <Panel
        title={t('当日明细 · {{date}}', { date: selected })}
        actions={<Badge tone={dayItems.length > 0 ? 'info' : 'muted'}>{t('{{n}} 条', { n: dayItems.length })}</Badge>}
      >
        {dayItems.length === 0 ? (
          <Empty>{t('这一天没有条目')}</Empty>
        ) : (
          <ul className="divide-y divide-neutral-800">
            {dayItems.map((entry) => (
              <li key={entry.id} className="flex items-start gap-2 py-2 text-xs">
                <span className="w-12 shrink-0 font-mono text-[11px] text-neutral-400">{entry.time ?? '—'}</span>
                <div className="min-w-0 flex-1">
                  <div className="font-semibold text-neutral-100">{entry.title}</div>
                  <div className="mt-1 flex flex-wrap gap-1">
                    <Badge tone="info">{t(sourceLabel(entry.source))}</Badge>
                    {entry.state && <Badge tone="muted">{entry.state}</Badge>}
                    {entry.allDay && <Badge tone="muted">{t('全天')}</Badge>}
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-2">
                    {entry.refs.length === 0 ? (
                      <span className="text-[11px] text-neutral-500">{t('无归属 agent（该来源没有可归属的 agent 列）')}</span>
                    ) : (
                      entry.refs.map((r) => (
                        <span key={`${r.id}:${r.kind}`} className="flex items-center gap-1" title={r.note}>
                          <CalAvatar agent={agentById.get(r.id) ?? null} kind={r.kind} id={r.id} />
                          <span className="text-[11px] text-neutral-300">{r.id === NONE_KEY ? t('未标归属') : r.id}</span>
                          <Badge tone="muted">{t(OWNER_KINDS[r.kind].label)}</Badge>
                        </span>
                      ))
                    )}
                  </div>
                  <div className="mt-1 text-[11px] text-neutral-500">{entry.note}</div>
                  <div className="mt-1 flex gap-2">
                    {entry.source === 'commitment' && (
                      <Link className="text-[11px] text-emerald-400 hover:underline" to="/commitments">{t('承诺详情')}</Link>
                    )}
                    {entry.source === 'cron' && (
                      <Link className="text-[11px] text-emerald-400 hover:underline" to="/workflows">{t('工作流')}</Link>
                    )}
                    {entry.source === 'projection' && (
                      <Link className="text-[11px] text-emerald-400 hover:underline" to="/today">{t('今天')}</Link>
                    )}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <div className="grid gap-3 lg:grid-cols-2">
        <UndatedPanel items={undated} />
        <LegendPanel agentsById={agentById} />
      </div>
      <OwnershipPanel agentsById={agentById} />
      <CronPanel workflows={workflows} month={month} now={now} />
    </div>
  )
}
