// 按 agentId / sessionKey 订阅共享活跃状态（配合模块级缓存快照，引用不变不重渲染）。
// 纯 hooks 文件不导出组件，不触发 react/only-export-components。

import { useMemo } from 'react'
import { useSyncExternalStore } from 'react'
import type { AgentActivity, SessionActivity } from './agentActivity'
import { agentActivityFeed } from './agentActivityFeed'

export function useAgentActivity(agentId: string | undefined): AgentActivity | null {
  const getSnapshot = useMemo(() => () => agentActivityFeed.getAgentActivity(agentId), [agentId])
  return useSyncExternalStore(agentActivityFeed.subscribe, getSnapshot)
}

export function useSessionActivity(sessionKey: string | null): SessionActivity | null {
  const getSnapshot = useMemo(() => () => agentActivityFeed.getSessionActivity(sessionKey), [sessionKey])
  return useSyncExternalStore(agentActivityFeed.subscribe, getSnapshot)
}
