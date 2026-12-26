// 覆盖矩阵页：每个原型视图对应的命令与真实接线状态（对照 src/admin/http/server.cr
// 路由表盘点，2026-12-15）。如实标注：HTTP 已接线 / token 闸后 / 未接线。

import { useTranslation } from 'react-i18next'
import { Badge, Panel } from '../components/ui'

type Row = {
  view: string
  commands: string
  status: 'wired' | 'token' | 'partial' | 'unwired'
  note?: string
}

const MATRIX: Row[] = [
  // 认证口径注记（2026-12-16 读收紧后）：仅 sessions.list 匿名探针，其余命令一律 token。
  { view: '智能体', commands: 'agents.list / create / update · templates.list · templates.clone', status: 'token' },
  { view: '今天', commands: 'today.view · today.dayend', status: 'token', note: 'token 闸后' },
  { view: '承诺', commands: 'commitments.list/get/create/update/pause/snooze/complete/cancel · checkpoints/deliveries', status: 'token', note: 'token 闸后' },
  { view: '会话', commands: 'sessions.list（探针匿名）· read/lifecycle/dormant/archive/gc/steer（token）', status: 'token' },
  { view: '分身·合并', commands: 'fork / join（token）+ sessions.list 派生', status: 'token' },
  { view: '审批', commands: 'approvals.pending / approve / deny（token）', status: 'token' },
  { view: '记忆', commands: 'memory.list / read / status · memory.entries.list', status: 'token', note: '五层 Markdown + memory.save / note 索引；note 按 agent 过滤' },
  { view: '工作流', commands: 'workflows.list / create / update / delete / enable（token）', status: 'token', note: '触发器经工作流 DSL 定义' },
  { view: '运行', commands: 'runs.list / get（token）· runs.cancel / replay（token）', status: 'token' },
  { view: '日历', commands: 'commitments.list · reminders.list · today.view · workflows.list · agents.list · external.objects.list / collections.list / failures.list · external.sync.trigger / connectors.disable / collections.restore（token）', status: 'token', note: '五类来源月历摊平 + 外部日历连接器面板（状态 / 失败 / 停用恢复 / 手动同步；连接器本身在服务端配置文件声明）；cron 按后端 UTC 语义前端展开' },
  {
    view: '账号',
    commands:
      'accounts.list / get / create / update / delete / enable / disable / rotate-credential（source-only）· channels.probe · onboarding.begin / poll / verify / cancel（email 表单；wecom/lark/telegram 扫码）',
    status: 'token',
  },
  { view: '绑定', commands: 'bindings.list / create / remove（token；画布连线落盘热生效）', status: 'token' },
  { view: '工具', commands: 'tools.list（token，turn 期真值 + allow 差集）', status: 'token' },
  { view: '技能', commands: 'skills.list / skills.view（token）', status: 'token' },
  { view: '插件', commands: 'plugins.list/get · validate/install/enable/disable/activate/rollback/uninstall（token）', status: 'token' },
  {
    view: 'MCP',
    commands:
      'mcp.servers.list/get · mcp.bridge.tools.list · mcp.calls.get（token，只读）· /mcp 服务端独立挂载',
    status: 'token',
    note: '只读视图；写侧另案',
  },
  { view: '指标', commands: 'llm.metrics.snapshot（token，按会话）· metrics.scheduling（token）', status: 'token' },
  { view: '模型', commands: 'models.list / refresh / add / remove / enable · providers.list/get / create / update / delete / rotate-key（token）', status: 'token' },
  { view: '设置', commands: '本地 token 录入（localStorage 持久化）· config.reload · config.scheduling.get/validate/update/reset', status: 'partial', note: '通用配置编辑器不做（loader 单源校验）' },
  { view: '安全', commands: '—', status: 'unwired', note: '无专门命令；安全头/CSP/鉴权由网关强制' },
  { view: '事件', commands: 'GET /api/v1/events（SSE，token）', status: 'token' },
]

const TONES: Record<Row['status'], { label: string; tone: 'ok' | 'warn' | 'error' | 'info' | 'muted' }> = {
  wired: { label: '已接线', tone: 'ok' },
  token: { label: '已接线 · token', tone: 'info' },
  partial: { label: '部分接线', tone: 'warn' },
  unwired: { label: '未接线', tone: 'error' },
}

export function CoveragePage() {
  const { t } = useTranslation()
  return (
    <Panel title={t('能力覆盖矩阵（对照后端路由实况）')}>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="text-neutral-500">
              <th className="px-2 py-1">{t('视图')}</th>
              <th className="px-2 py-1">{t('命令')}</th>
              <th className="px-2 py-1">{t('状态')}</th>
            </tr>
          </thead>
          <tbody>
            {MATRIX.map((row) => (
              <tr key={row.view} className="border-t border-neutral-800">
                <td className="px-2 py-1.5 text-neutral-100">{t(row.view)}</td>
                <td className="px-2 py-1.5 font-mono text-[11px] text-neutral-400">{row.commands}</td>
                <td className="px-2 py-1.5">
                  <Badge tone={TONES[row.status].tone}>{t(TONES[row.status].label)}</Badge>
                  {row.note && <span className="ml-1.5 text-[11px] text-neutral-500">{t(row.note)}</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-[11px] text-neutral-500">
        {t('盘点基准：src/admin/http/server.cr COMMAND_ROUTES + route_api（2026-12-15）；未接线域按 #692–#697 后续提案排期，不在本面板伪造数据。')}
      </p>
    </Panel>
  )
}

// 未接线域的统一占位视图（如实标注，不 mock 数据）。
export function NotWiredPage({ view, note }: { view: string; note: string }) {
  const { t } = useTranslation()
  return (
    <Panel title={t('{{view}} · 未接线', { view: t(view) })}>
      <div className="rounded border border-amber-900 bg-amber-950/40 px-3 py-3 text-xs text-amber-200/90">
        <p>{t(note)}</p>
        <p className="mt-1.5 text-amber-200/60">
          {t('本视图在原型里是交互演示（mock 数据）；后端对应命令未在 HTTP 面开放，按不伪造数据原则呈现占位， 待 #692–#697 后续提案接线后启用。')}
        </p>
      </div>
    </Panel>
  )
}
