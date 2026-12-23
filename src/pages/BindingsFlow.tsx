// 概览画布的脉冲渲染（#5）：自定义连线（BaseEdge + 提亮层 + 光点）。
// 脉冲状态在 lib/flowPulse.ts 的单例里，不进节点的 data——BindingsPage 每次 sessions
// 刷新都会重建节点数组，放进 data 的瞬态会被整体替换冲掉。节点侧订阅见 useFlowPulse.ts。

import { BaseEdge, getBezierPath, type Edge, type EdgeProps } from '@xyflow/react'
import { useLayoutEffect, useRef, useSyncExternalStore } from 'react'
import { FLOW_TRAVEL_MS, flowPulses, type EdgePulse, type FlowDir } from '../lib/flowPulse'

// 绑定边（渠道→智能体，可删）与触发器边（workflow 触发器→智能体，只读派生）共用
// 画布 default 边类型；FlowEdge 只消费 id/path，不读 data。
export type BindingEdgeData =
  | { kind: 'binding'; channel: string; account: string; agent: string }
  | { kind: 'trigger'; workflowId: string; trigger: string; label: string }
export type BindingEdge = Edge<BindingEdgeData>

function usePrefersReducedMotion(): boolean {
  const query = '(prefers-reduced-motion: reduce)'
  return useSyncExternalStore(
    (notify) => {
      const media = window.matchMedia(query)
      media.addEventListener('change', notify)
      return () => media.removeEventListener('change', notify)
    },
    () => window.matchMedia(query).matches,
  )
}

// 光点：沿连线走一次（FLOW_TRAVEL_MS），到站后停在终点随余辉淡出。
function FlowTraveller({ path, dir }: { path: string; dir: FlowDir }) {
  const motion = useRef<SVGAnimationElement | null>(null)
  // begin="indefinite" + beginElement()：默认 begin 按文档时间轴取相位，中途挂载的
  // 光点会从周期中段起跑（2026-12-18 真机实测：先出现在终点附近再回绕到起点）。
  useLayoutEffect(() => {
    motion.current?.beginElement()
  }, [])
  return (
    <circle r={4} className={`flow-dot flow-dot-${dir}`}>
      <animateMotion
        ref={motion}
        begin="indefinite"
        dur={`${FLOW_TRAVEL_MS}ms`}
        fill="freeze"
        path={path}
        keyPoints={dir === 'out' ? '1;0' : undefined}
        keyTimes={dir === 'out' ? '0;1' : undefined}
        calcMode={dir === 'out' ? 'linear' : undefined}
      />
    </circle>
  )
}

// 光点经过时连线本身提亮一层，退去时长与光点行程加余辉一致（见 index.css 的 flow-fade）。
function EdgeGlow({ path, pulse }: { path: string; pulse: EdgePulse }) {
  return <path d={path} className={`flow-edge-glow flow-edge-glow-${pulse.dir}`} />
}

// 由 BindingsPage 注册为画布的 default 边类型：本画布的连线都是绑定边，都应能承载
// 脉冲；不给边逐条标 type，免得新加的边漏掉。
export function FlowEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  markerEnd,
  style,
  interactionWidth,
}: EdgeProps<BindingEdge>) {
  const [path] = getBezierPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition })
  const pulse = useSyncExternalStore(flowPulses.subscribe, () => flowPulses.edge(id))
  const reducedMotion = usePrefersReducedMotion()
  return (
    <>
      <BaseEdge id={id} path={path} markerEnd={markerEnd} style={style} interactionWidth={interactionWidth} />
      {/* 两个兄弟元素各自带前缀：同值 key 会被 React 判为重复（2026-12-19 真机报错实证） */}
      {pulse && <EdgeGlow key={`glow-${pulse.at}`} path={path} pulse={pulse} />}
      {pulse && !reducedMotion && <FlowTraveller key={`dot-${pulse.at}`} path={path} dir={pulse.dir} />}
    </>
  )
}
