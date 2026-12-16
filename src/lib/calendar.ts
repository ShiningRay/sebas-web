// 月历摊平纯函数（CalendarPage 的取数加工层）：五类来源按日期摊平 + 相关 Agent
// 归属与筛选。口径对齐 prototypes/web-console（calendar_month.js / calendar_owner.js）
// 与后端实况：
// - 时间权威序：承诺 due_at（due_wall+due_tz 与其互斥，仅作兜底，DB CHECK 成对）；
//   外部镜像 start_at（wall_start 兜底）；两者皆缺不进格子，进「无到期 / 未排期」。
// - 外部镜像标题/隐私已由后端 PrivacyView.list_objects 按集合 privacy_profile 裁切
//   （busy_only 时 title=null 只给通用 label），前端原样呈现，不自行补详情。
// - 归属按来源分治（界面必须区分「字段 / 派生 / 上下文 / 无归属」，不混成一个 owner）：
//   承诺直读 commitments.owner；提醒与临时预计按 commitment_id 外键派生；
//   cron 当前恒为执行上下文 main（Workflow 无 agent 字段，#689 提案目标未实现，
//   不在数据里伪造）；外部镜像无 agent 列，显式无归属。
// - cron 在 UTC 上展开（lib/cron.ts），显示时换算本地时区；一天命中 >24 次聚合成一条。

import { cronOccurrences, cronParse } from './cron'
import type { AgentEntry, CommitmentRow, ExternalObjectEntry, ReminderEntry, WorkflowEntry } from '../api/types'

export type CalSource = 'commitment' | 'external' | 'projection' | 'reminder' | 'cron'

export const CAL_SOURCES: { id: CalSource; label: string }[] = [
  { id: 'commitment', label: '内部承诺' },
  { id: 'external', label: '外部镜像' },
  { id: 'projection', label: '临时预计' },
  { id: 'reminder', label: '提醒' },
  { id: 'cron', label: '定时工作流' },
]

// 归属四态（原型 calendar_owner.js 的 KIND，提案态在真实数据里不出现）
export type OwnerKind = 'field' | 'derive' | 'ctx' | 'none'

export const OWNER_KINDS: Record<OwnerKind, { label: string; note: string }> = {
  field: { label: '字段直读', note: '记录本身带 owner 字段，直接读，不做推断' },
  derive: { label: '外键派生', note: '按 commitment_id 外键取 commitments.owner' },
  ctx: { label: '执行上下文', note: 'engine 默认 ctx_session 的 agent 段，目前恒为 main' },
  none: { label: '无归属', note: '该来源没有可归属的 agent 列，不猜' },
}

export interface OwnerRef {
  id: string
  kind: OwnerKind
  note: string
}

export interface CalEntry {
  source: CalSource
  id: string
  /** 本地 YYYY-MM-DD；null = 无到期 / 未排期 */
  date: string | null
  /** HH:mm / 窗口串 / '全天'；null = 未排期或聚合条目 */
  time: string | null
  title: string
  /** 徽标文本：承诺状态 / 镜像 kind / 提醒状态 */
  state?: string
  allDay?: boolean
  note: string
  refs: OwnerRef[]
}

export interface CalendarMonth {
  y: number
  m: number // 0-based
}

const pad = (n: number) => (n < 10 ? '0' : '') + n

export function ymd(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

function hm(d: Date): string {
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function parseInstant(iso: string | null | undefined): Date | null {
  if (!iso) return null
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? null : d
}

function wallParts(wall: string | null | undefined): { date: string; time: string | null } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?/.exec(String(wall ?? ''))
  return m ? { date: `${m[1]}-${m[2]}-${m[3]}`, time: m[4] ? `${m[4]}:${m[5]}` : null } : null
}

export interface CalendarInput {
  now: Date
  month: CalendarMonth
  commitments: CommitmentRow[]
  reminders: ReminderEntry[]
  externalObjects: ExternalObjectEntry[]
  projections: { commitment_id: string; planned_window: string }[]
  workflows: WorkflowEntry[]
}

// 一天命中超过 24 次的分钟级 cron 聚合成一条，避免刷爆格子（后端是逐分钟展开）
const MAX_CRON_TIMES_PER_DAY = 24

export function collectCalendarEntries(input: CalendarInput): CalEntry[] {
  const entries: CalEntry[] = []
  const outcomeOf = new Map(input.commitments.map((c) => [String(c.id ?? ''), String(c.outcome ?? '')]))
  const ownerOf = new Map(input.commitments.map((c) => [String(c.id ?? ''), String(c.owner ?? '')]))

  for (const c of input.commitments) {
    const id = String(c.id ?? '')
    const instant = parseInstant(c.due_at)
    const wall = instant ? null : wallParts(c.due_wall)
    const refs: OwnerRef[] = c.owner
      ? [{ id: String(c.owner), kind: 'field', note: 'commitments.owner' }]
      : []
    entries.push({
      source: 'commitment',
      id,
      date: instant ? ymd(instant) : (wall ? wall.date : null),
      time: instant ? hm(instant) : (wall ? wall.time : null),
      title: String(c.outcome ?? ''),
      state: c.state === null || c.state === undefined ? undefined : String(c.state),
      note: instant
        ? 'due_at 权威'
        : wall
          ? `due_at 缺失，按 due_wall 墙钟兜底${c.due_tz ? `（due_tz ${String(c.due_tz)}）` : ''}`
          : '无到期时间',
      refs,
    })
  }

  for (const o of input.externalObjects) {
    const instant = parseInstant(o.start_at)
    const wall = instant ? null : wallParts(o.wall_start)
    const date = instant ? ymd(instant) : (wall ? wall.date : null)
    entries.push({
      source: 'external',
      id: `${o.provider}:${o.account_id}:${o.collection_id}:${o.resource_id}:${o.original_recurrence_key}`,
      date,
      time: o.all_day ? '全天' : (instant ? hm(instant) : (wall ? wall.time : null)),
      title: o.title ?? o.label,
      state: o.kind,
      allDay: o.all_day,
      note: `${o.privacy_profile === 'busy_only' ? 'busy_only 集合不透标题' : 'details 集合'} · ${
        instant ? 'start_at 权威' : (wall ? 'start_at 缺失，按 wall_start 兜底' : '未排期')
      }`,
      refs: [], // external_mirror_instances 无 agent 列：显式无归属，不猜
    })
  }

  const todayKey = ymd(input.now)
  for (const p of input.projections) {
    const owner = ownerOf.get(String(p.commitment_id))
    entries.push({
      source: 'projection',
      id: `proj:${String(p.commitment_id)}`,
      date: todayKey,
      time: p.planned_window || null,
      title: `预计：${outcomeOf.get(String(p.commitment_id)) ?? String(p.commitment_id)}`,
      note: '临时预计（未 Pin）——Today 六段仍是权威口径',
      refs: owner ? [{ id: owner, kind: 'derive', note: `projection.commitment_id → ${String(p.commitment_id)}` }] : [],
    })
  }

  for (const r of input.reminders) {
    const instant = parseInstant(r.due_at)
    const owner = ownerOf.get(r.commitment_id)
    entries.push({
      source: 'reminder',
      id: r.id,
      date: instant ? ymd(instant) : null,
      time: instant ? hm(instant) : null,
      title: r.why,
      state: r.state,
      note: `escalate_budget ${r.escalate_budget}${instant ? '' : ' · 无到期时间'}`,
      refs: owner ? [{ id: owner, kind: 'derive', note: `reminders.commitment_id → ${r.commitment_id}` }] : [],
    })
  }

  // cron：启用且可解析的工作流按 UTC 展开到当月，显示换算本地时区
  const from = new Date(Date.UTC(input.month.y, input.month.m, 1))
  const to = new Date(Date.UTC(input.month.y, input.month.m + 1, 1))
  for (const wf of input.workflows) {
    if (!wf.enabled || wf.trigger.type !== 'cron' || !wf.trigger.schedule) continue
    const parsed = cronParse(wf.trigger.schedule)
    if (!parsed.ok) continue // 解析失败的在 cron 面板如实标注，不进格子
    const byLocalDay = new Map<string, Date[]>()
    for (const instant of cronOccurrences(parsed.fields, from, to)) {
      const key = ymd(instant)
      const list = byLocalDay.get(key) ?? []
      list.push(instant)
      byLocalDay.set(key, list)
    }
    for (const [day, instants] of byLocalDay) {
      const aggregated = instants.length > MAX_CRON_TIMES_PER_DAY
      entries.push({
        source: 'cron',
        id: `cron:${wf.id}:${day}`,
        date: day,
        time: aggregated ? null : hm(instants[0]),
        title: aggregated ? `${wf.id}（${instants.length} 次/日）` : wf.id,
        note: `cron ${wf.trigger.schedule}（后端 UTC 语义，本地显示）· 工作流 ${wf.id}`,
        refs: [{ id: 'main', kind: 'ctx', note: 'engine 默认 ctx_session（agent:main:engine:orchestration）' }],
      })
    }
  }

  return entries
}

// ---- 月历格（周一为首列，42 格） ----

export interface MonthCell {
  d: Date
  key: string
  out: boolean
  first: boolean
}

export function monthCells(month: CalendarMonth): MonthCell[] {
  const first = new Date(month.y, month.m, 1)
  const offset = (first.getDay() + 6) % 7
  const start = new Date(month.y, month.m, 1 - offset)
  const cells: MonthCell[] = []
  for (let i = 0; i < 42; i++) {
    const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i)
    cells.push({ d, key: ymd(d), out: d.getMonth() !== month.m, first: d.getDate() === 1 })
  }
  return cells
}

export function sortEntries(list: CalEntry[]): CalEntry[] {
  return [...list].sort(
    (a, b) => String(a.time ?? '99:99').localeCompare(String(b.time ?? '99:99')) || a.title.localeCompare(b.title),
  )
}

// ---- 相关 Agent 归属与筛选 ----

export const NONE_KEY = '__none__'

export function ownerKeysOf(entry: CalEntry): string[] {
  if (entry.refs.length === 0) return [NONE_KEY]
  return [...new Set(entry.refs.map((r) => r.id))]
}

// 筛选判据：任一归属命中即保留；无归属的记录只由「未标归属」项控制
export function entryPasses(entry: CalEntry, enabled: string[]): boolean {
  return ownerKeysOf(entry).some((k) => enabled.includes(k))
}

export interface AgentChipOption {
  id: string
  count: number
  agent: AgentEntry | null
}

// 只列当前类型筛选后实际出现的归属（按 agents.list 顺序），带条数
export function ownerOptions(items: CalEntry[], agents: AgentEntry[]): AgentChipOption[] {
  const counts = new Map<string, number>()
  for (const it of items) {
    for (const k of ownerKeysOf(it)) counts.set(k, (counts.get(k) ?? 0) + 1)
  }
  const byId = new Map(agents.map((a) => [a.id, a]))
  const out: AgentChipOption[] = []
  for (const a of agents) {
    const count = counts.get(a.id)
    if (count) out.push({ id: a.id, count, agent: byId.get(a.id) ?? null })
  }
  const noneCount = counts.get(NONE_KEY)
  if (noneCount) out.push({ id: NONE_KEY, count: noneCount, agent: null })
  return out
}

// 归属启用集合按月对齐（原型 syncAgents 语义）：null = 未初始化（当月全选）；
// 用户关掉的保持关闭；当月新出现的自动启用；消失的键剔除，避免跨月往返越积越大。
export function syncAgentSelection(
  sel: string[] | null,
  known: Record<string, boolean>,
  present: string[],
): { enabled: string[]; known: Record<string, boolean> } {
  const knownMap: Record<string, boolean> = {}
  for (const k of present) knownMap[k] = true
  if (sel === null) return { enabled: present, known: knownMap }
  const kept = sel.filter((k) => present.includes(k))
  const added = present.filter((k) => !known[k] && !kept.includes(k))
  return { enabled: [...kept, ...added], known: knownMap }
}

// ---- 呈现辅助（色板对齐控制台语义色系） ----

const SOURCE_ACCENT: Record<CalSource, string> = {
  commitment: 'border-l-emerald-500',
  external: 'border-l-sky-500',
  projection: 'border-l-violet-500',
  reminder: 'border-l-neutral-600',
  cron: 'border-l-teal-500',
}

export function calChipClass(entry: CalEntry): string {
  let cls = `cal-chip border-l-2 ${SOURCE_ACCENT[entry.source]}`
  if (entry.source === 'commitment') {
    if (entry.state === 'overdue') cls = 'cal-chip border-l-2 border-l-red-500 text-red-300'
    else if (entry.state === 'at_risk') cls = 'cal-chip border-l-2 border-l-amber-500 text-amber-300'
    else if (['completed', 'cancelled', 'dormant'].includes(String(entry.state))) cls += ' opacity-60'
  }
  return cls
}
