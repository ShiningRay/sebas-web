// Agent 头像共享组件（#659 accepted-design：emoji 字面量 / 绝对 URL 两形态）。
// 第三处使用（智能体列表 / 详情页 / 概览画布）按既有注释口径从各自副本抽出：
// emoji → 圆形底色字面量；URL → 圆形裁切图片；未设置 → 显示名或 id 首字母回退。
// 画布节点此前只渲染 URL 形态，emoji 被丢成首字母——与列表/详情不一致，同源修复。
import type { AgentEntry } from '../api/types'

export function AgentAvatar({ agent, size = 28 }: { agent: AgentEntry; size?: number }) {
  if (agent.avatar_kind === 'emoji' && agent.avatar) {
    return (
      <span
        title={`${agent.id} · ${agent.avatar}`}
        className="flex shrink-0 items-center justify-center rounded-full bg-neutral-800 text-base"
        style={{ width: size, height: size }}
      >
        {agent.avatar}
      </span>
    )
  }
  if (agent.avatar_kind === 'url' && agent.avatar) {
    return (
      <img
        src={String(agent.avatar)}
        alt={`${agent.id} avatar`}
        loading="lazy"
        title={agent.id}
        className="h-7 w-7 shrink-0 rounded-full border border-neutral-700 object-cover"
        style={{ width: size, height: size }}
      />
    )
  }
  return (
    <span
      title={agent.id}
      className="flex shrink-0 items-center justify-center rounded-full bg-neutral-800 text-xs text-neutral-400"
      style={{ width: size, height: size }}
    >
      {(agent.display_name || agent.id || '·').slice(0, 1).toUpperCase()}
    </span>
  )
}
