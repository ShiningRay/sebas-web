// 节点卡片按自身 id 订阅消息流脉冲（#5）。独立成文件是为了不和组件混在一起导出
// （oxlint react/only-export-components：混出会拖累 Fast refresh）。

import { useSyncExternalStore } from 'react'
import { flowPulses, type NodePulse } from '../lib/flowPulse'

// 没有脉冲时返回稳定的 undefined，不触发重渲染。
export function useFlowPulse(nodeId: string): NodePulse | undefined {
  return useSyncExternalStore(flowPulses.subscribe, () => flowPulses.node(nodeId))
}
