// Calendar 的侧栏面板与共享小件（头像 / 无到期 / 图例 / 归属来源 / cron 面板）。
// 单拆文件让 CalendarPage 保持体量口径；口径注释见 lib/calendar.ts 与 lib/cron.ts。

import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import type { AgentEntry, WorkflowEntry } from '../api/types'
import { cronDescribe, cronNextAfter, cronOccurrences, cronParse } from '../lib/cron'
import {
  OWNER_KINDS,
  ymd,
  type CalEntry,
  type CalendarMonth,
  type OwnerKind,
} from '../lib/calendar'
import { Badge, Empty, Panel } from '../components/ui'

// Agent 头像（#659 两形态：emoji 字面量 / 绝对 URL，未设置回退首字母）+ 归属环色：
// 实线环=字段直读、sky 环=外键派生、灰环=执行上下文、虚线框=无归属。
// 有归属但不是配置中的 agent（如默认 owner 'user'）≠ 无归属：同样回退首字母，环色保留。
export function CalAvatar({ agent, kind, id, size = 'sm' }: {
  agent: AgentEntry | null
  kind: OwnerKind
  id?: string
  size?: 'xs' | 'sm'
}) {
  const { t } = useTranslation()
  const dims = size === 'xs' ? 'h-3.5 w-3.5 text-[9px]' : 'h-4 w-4 text-[10px]'
  const ring =
    kind === 'field'
      ? 'ring-1 ring-emerald-500'
      : kind === 'derive'
        ? 'ring-1 ring-sky-500'
        : kind === 'ctx'
          ? 'ring-1 ring-neutral-600 opacity-75'
          : ''
  const cls = `flex shrink-0 items-center justify-center rounded-full ${dims} ${ring}`
  if (kind === 'none') {
    return (
      <span
        className={`${cls} border border-dashed border-neutral-700 text-neutral-500`}
        title={t('无归属')}
      >
        ·
      </span>
    )
  }
  if (!agent) {
    const who = id ?? '?'
    return (
      <span
        className={`${cls} bg-neutral-800 font-semibold text-neutral-400`}
        title={t('{{id}}（配置里没有这个 agent：无 avatar，回退首字母）', { id: who })}
      >
        {who.slice(0, 1).toUpperCase()}
      </span>
    )
  }
  if (agent.avatar_kind === 'emoji' && agent.avatar) {
    return <span className={`${cls} bg-neutral-800`} title={`${agent.id} · ${agent.avatar}`}>{agent.avatar}</span>
  }
  if (agent.avatar_kind === 'url' && agent.avatar) {
    return (
      <img
        src={String(agent.avatar)}
        alt={`${agent.id} avatar`}
        loading="lazy"
        className={`${cls} border border-neutral-700 object-cover`}
        title={`${agent.id} · ${String(agent.avatar)}`}
      />
    )
  }
  return (
    <span className={`${cls} bg-neutral-800 font-semibold text-neutral-400`} title={`${agent.id} · ${t('未设置头像，回退首字母')}`}>
      {(agent.display_name || agent.id || '?').slice(0, 1).toUpperCase()}
    </span>
  )
}

// 无到期 / 未排期：date 为空的条目不进格子，在此如实列出
export function UndatedPanel({ items }: { items: CalEntry[] }) {
  const { t } = useTranslation()
  return (
    <Panel title={t('无到期 / 未排期')} actions={<span className="text-[11px] text-neutral-500">{t('{{n}} 条不画进格子', { n: items.length })}</span>}>
      {items.length === 0 ? (
        <Empty>{t('没有无日期条目')}</Empty>
      ) : (
        <ul className="divide-y divide-neutral-800">
          {items.map((it) => (
            <li key={it.id} className="flex items-start gap-2 py-1.5 text-xs">
              <span className="w-12 shrink-0 font-mono text-[11px] text-neutral-500">—</span>
              <div className="min-w-0 flex-1">
                <div className="truncate text-neutral-100" title={it.title}>{it.title}</div>
                <div className="mt-0.5 text-[11px] text-neutral-500">{(it.state ? `${it.state} · ` : '') + it.note}</div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  )
}

const LEGEND_SAMPLES: { cls: string; label: string }[] = [
  { cls: 'border-l-emerald-500', label: '内部承诺' },
  { cls: 'border-l-sky-500', label: '外部镜像' },
  { cls: 'border-l-violet-500', label: '临时预计（未 Pin）' },
  { cls: 'border-l-neutral-600', label: '提醒' },
  { cls: 'border-l-red-500 text-red-300', label: '逾期' },
  { cls: 'border-l-amber-500 text-amber-300', label: '风险' },
  { cls: 'border-l-teal-500', label: '定时工作流（cron）' },
]

const LEGEND_KINDS: OwnerKind[] = ['field', 'derive', 'ctx', 'none']

export function LegendPanel({ agentsById }: { agentsById: Map<string, AgentEntry> }) {
  const { t } = useTranslation()
  return (
    <Panel title={t('图例与口径')}>
      <div className="space-y-2 text-[11px] text-neutral-500">
        <div className="flex flex-wrap gap-1.5">
          {LEGEND_SAMPLES.map((s) => (
            <span key={s.label} className={`cal-chip border-l-2 px-1 py-0.5 ${s.cls}`}>{t(s.label)}</span>
          ))}
        </div>
        <div className="flex flex-wrap gap-3">
          {LEGEND_KINDS.map((kind) => (
            <span key={kind} className="flex items-center gap-1.5">
              <CalAvatar agent={agentsById.get('main') ?? null} kind={kind} />
              <span className="text-neutral-300">{t(OWNER_KINDS[kind].label)}</span>
            </span>
          ))}
        </div>
        <p>{t('时间口径：due_at / start_at 权威，due_wall / wall_start 只作兜底；两者皆缺不进格子。')}</p>
        <p>{t('外部镜像按集合 privacy_profile 裁切（busy_only 只显通用标签）；本页已显式授权跨账户查看 details 档（allow_cross_account_details=true）。')}</p>
        <p>{t('格子只读：Today 六段仍是权威口径；本页的写操作只有连接器面板的停用 / 恢复 / 立即同步。')}</p>
      </div>
    </Panel>
  )
}

// 归属来源矩阵：哪些是字段、哪些是派生、哪些还没实现，一次写清
const OWNERSHIP_ROWS: { src: string; by: string; kind: OwnerKind; ok: string }[] = [
  { src: '内部承诺 commitment', by: 'commitments.owner', kind: 'field', ok: '已实现（真实字段）' },
  { src: '提醒 reminder', by: 'commitment_id → commitments.owner', kind: 'derive', ok: '已实现（外键派生）' },
  { src: '临时预计 projection', by: 'commitment_id → commitments.owner', kind: 'derive', ok: '已实现（外键派生）' },
  { src: '定时工作流 cron', by: '恒为执行上下文 main', kind: 'ctx', ok: '#689（Workflow 增 agent 字段）提案态，未实现' },
  { src: '外部镜像 external', by: '无 agent 列', kind: 'none', ok: '无归属可派生' },
]

const KIND_TONE: Record<OwnerKind, 'ok' | 'info' | 'muted'> = { field: 'ok', derive: 'info', ctx: 'muted', none: 'muted' }

export function OwnershipPanel({ agentsById }: { agentsById: Map<string, AgentEntry> }) {
  const { t } = useTranslation()
  return (
    <Panel title={t('相关 Agent 的归属来源')} className="mt-3">
      <div className="space-y-2">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="text-neutral-500">
                <th className="px-2 py-1">{t('记录来源')}</th>
                <th className="px-2 py-1">{t('归属依据')}</th>
                <th className="px-2 py-1">{t('归属类型')}</th>
                <th className="px-2 py-1">{t('落地状态')}</th>
              </tr>
            </thead>
            <tbody>
              {OWNERSHIP_ROWS.map((row) => (
                <tr key={row.src} className="border-t border-neutral-800">
                  <td className="px-2 py-1 text-neutral-100">{t(row.src)}</td>
                  <td className="px-2 py-1 font-mono text-[11px] text-neutral-400">{row.by}</td>
                  <td className="px-2 py-1">
                    <span className="flex items-center gap-1.5">
                      <CalAvatar agent={agentsById.get('main') ?? null} kind={row.kind} />
                      <Badge tone={KIND_TONE[row.kind]}>{t(OWNER_KINDS[row.kind].label)}</Badge>
                    </span>
                  </td>
                  <td className="px-2 py-1 text-neutral-400">{t(row.ok)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-[11px] text-neutral-500">
          {t('头像按 #659 两形态渲染（emoji 字面量 / 绝对 URL，未设置回退首字母）；agents.list 已回 avatar / avatar_kind 字段。')}
        </p>
        <p className="text-[11px] text-neutral-500">
          {t('cron 的执行上下文固定是 agent:main:engine:orchestration（engine 默认值）；Workflow 没有 agent 字段，#689 的执行 agent 分散是提案目标。')}
        </p>
        <p className="text-[11px] text-neutral-500">{t('筛选按「任一归属命中」判：两组筛选可叠加，「重置」恢复全选。')}</p>
      </div>
    </Panel>
  )
}

interface CronRow {
  wf: WorkflowEntry
  expr: string
  fieldCount: number
  parsedOk: boolean
  parseError: string | null
  describe: string | null
  enabled: boolean
  hits: number
  next: Date | null
}

const pad2 = (n: number) => (n < 10 ? '0' : '') + n

function fmtHm(d: Date): string {
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}

function cronRows(workflows: WorkflowEntry[], month: CalendarMonth, now: Date): CronRow[] {
  const from = new Date(Date.UTC(month.y, month.m, 1))
  const to = new Date(Date.UTC(month.y, month.m + 1, 1))
  return workflows
    .filter((wf) => wf.trigger.type === 'cron' && wf.trigger.schedule)
    .map((wf) => {
      const expr = String(wf.trigger.schedule)
      const parsed = cronParse(expr)
      return {
        wf,
        expr,
        fieldCount: expr.trim().split(/\s+/).length,
        parsedOk: parsed.ok,
        parseError: parsed.ok ? null : parsed.error,
        describe: parsed.ok ? cronDescribe(parsed.fields, expr) : null,
        enabled: wf.enabled,
        hits: parsed.ok && wf.enabled ? cronOccurrences(parsed.fields, from, to).length : 0,
        next: parsed.ok && wf.enabled ? cronNextAfter(parsed.fields, now) : null,
      }
    })
}

// 定时工作流（cron）面板：表达式展开试算 + 解析/启用/命中/下一次
export function CronPanel({ workflows, month, now }: {
  workflows: WorkflowEntry[]
  month: CalendarMonth
  now: Date
}) {
  const { t } = useTranslation()
  const rows = useMemo(() => cronRows(workflows, month, now), [workflows, month, now])
  return (
    <Panel title={t('定时工作流（cron）')} className="mt-3">
      {rows.length === 0 ? (
        <Empty>{t('没有 cron 计划')}</Empty>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="text-neutral-500">
                <th className="px-2 py-1">{t('工作流')}</th>
                <th className="px-2 py-1">{t('表达式')}</th>
                <th className="px-2 py-1">{t('字段数')}</th>
                <th className="px-2 py-1">{t('可解析')}</th>
                <th className="px-2 py-1">{t('状态')}</th>
                <th className="px-2 py-1">{t('本月命中')}</th>
                <th className="px-2 py-1">{t('下一次')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.wf.id} className="border-t border-neutral-800">
                  <td className="px-2 py-1 font-mono text-[11px] text-neutral-200">{row.wf.id}</td>
                  <td className="px-2 py-1">
                    <span className="font-mono text-[11px] text-neutral-300">{row.expr}</span>
                    {row.describe && <div className="text-[11px] text-neutral-500">{row.describe}</div>}
                  </td>
                  <td className="px-2 py-1 text-neutral-400">{row.fieldCount}</td>
                  <td className="px-2 py-1">
                    {row.parsedOk
                      ? <Badge tone="ok">{t('可展开')}</Badge>
                      : <Badge tone="error">{row.parseError}</Badge>}
                  </td>
                  <td className="px-2 py-1">
                    {row.enabled
                      ? <Badge tone="ok">{t('启用')}</Badge>
                      : <Badge tone="muted">{t('已停用')}</Badge>}
                  </td>
                  <td className="px-2 py-1 text-neutral-400">{row.hits}</td>
                  <td className="px-2 py-1 font-mono text-[11px] text-neutral-400">
                    {row.next ? `${ymd(row.next)} ${fmtHm(row.next)}` : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="mt-2 space-y-1.5 text-[11px] text-neutral-500">
        <p>{t('后端口径：Cron.parse 只收 5 字段（分 时 日 月 周）；DSL 只查字段数，6 字段（含秒）能存进配置但注册时被拒，该 cron 触发被跳过。')}</p>
        <p>{t('时区口径：后端按 UTC 语义匹配（persistent_scheduler 注入 Time.utc）；页面按本地时区显示对应时刻。')}</p>
        <p>{t('数据来源：workflows.list 的 trigger.schedule 派生；wake_schedules 登记行与展开进度未在管理面暴露。停用的计划不进格子。')}</p>
      </div>
    </Panel>
  )
}
