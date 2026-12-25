// Agent 级「正在干活」徽标：有在途会话时显示（非活跃不渲染、不占位）。
// 与 SessionsPage 状态条同源（共享 agentActivityFeed）：单会话显示模型细节或处理中，
// 多会话并发时汇总会话数；悬浮提示列出在跑 session_key 便于定位。

import { useTranslation } from 'react-i18next'
import { useAgentActivity } from '../lib/useAgentActivity'
import { Badge } from './ui'

export function AgentActivityBadge({ agentId }: { agentId: string }) {
  const { t } = useTranslation()
  const activity = useAgentActivity(agentId)
  if (!activity) return null

  const label =
    activity.count > 1
      ? t('{{n}} 个会话进行中', { n: activity.count })
      : activity.model
        ? t('正在调用 {{model}}…', { model: activity.model })
        : t('正在处理…')
  const detail = activity.sessionKeys.slice(0, 5).join('\n')

  return (
    <Badge tone="ok">
      <span className="inline-flex items-center gap-1" title={detail}>
        <span aria-hidden className="inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
        <span>{label}</span>
      </span>
    </Badge>
  )
}
