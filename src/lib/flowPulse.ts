// 概览画布消息流动画（#5）：SSE `event.transcript.appended` → 渠道节点 / 连线 /
// Agent 节点的脉冲。
//
// 数据面不新增后端接口：主仓在会话转录落库后经 SSE 推 transcript.appended，载荷带
// session_key（agent:<agent>:<account>:<channel_type>:<peer>）；role=user 在 turn
// 开始时追加，role=agent 在 message.send 成功之后才追加（即回复已送达）。本文件只有
// 纯逻辑：解析事件、映射到画布目标、维护脉冲状态机；React 侧（自定义边、节点高亮）
// 见 pages/BindingsFlow.tsx。画布不读取载荷里的 content。
//
// 已知边界（依赖主仓补事件，见 #5「本卡不做」）：入站触发在派发而非到达；发送失败
// 无事件；非会话轮的 message.send 不触发；重启重放会再触发一次入站动画。
// 本文件不引运行时依赖，可脱离浏览器直接核对映射与时序。

import type { WireEvent } from './sse'

export type FlowDir = 'in' | 'out'
export type FlowRole = 'user' | 'agent'

export const TRANSCRIPT_EVENT = 'event.transcript.appended'

export interface SessionRef {
  agent: string
  account: string
  channel: string
  peer: string
}

// 会话键 agent:<agent>:<account>:<channel_type>:<peer>（主仓 Agents.session_key）。
// agent/account/peer 理论上可含冒号，故只信首段与末两段的定界，中间归 account；
// 段数不足或前缀不对（协作、hook、工作流会话键形状不同）一律不匹配。
export function splitSessionKey(sessionKey: string): SessionRef | null {
  const parts = sessionKey.split(':')
  if (parts.length < 5 || parts[0] !== 'agent') return null
  const agent = parts[1]
  const account = parts.slice(2, -2).join(':')
  const channel = parts[parts.length - 2]
  const peer = parts[parts.length - 1]
  if (!agent || !account || !channel || !peer) return null
  return { agent, account, channel, peer }
}

export interface TranscriptFlow {
  role: FlowRole
  session: SessionRef
}

// 只认转录事件里的两种角色：user=入站、agent=回复已送达；tool/system/compaction 不动画。
export function parseTranscriptFlowEvent(event: Pick<WireEvent, 'type' | 'parsed'>): TranscriptFlow | null {
  if (event.type !== TRANSCRIPT_EVENT) return null
  const payload = (event.parsed as { payload?: { session_key?: unknown; role?: unknown } } | null)?.payload
  if (!payload) return null
  const { role, session_key: sessionKey } = payload
  if (role !== 'user' && role !== 'agent') return null
  if (typeof sessionKey !== 'string') return null
  const session = splitSessionKey(sessionKey)
  return session ? { role, session } : null
}

interface NodeLike {
  id: string
  data?: unknown
}

interface EdgeLike {
  id: string
  data?: unknown
}

function recordOf(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null
}

// 画布目标：渠道节点 + 对应连线下游的 Agent 节点。三者缺一即不动画——
// 没有渠道节点（如 TUI 本地账号不进 accounts.list）或没有绑定连线时，画布上
// 本就没有这条链路可走。
export interface FlowTarget {
  channelNodeId: string
  agentNodeId: string
  edgeIds: string[]
}

export function resolveFlowTarget(session: SessionRef, nodes: readonly NodeLike[], edges: readonly EdgeLike[]): FlowTarget | null {
  const channelNode = nodes.find((node) => {
    const data = recordOf(node.data)
    return data?.channel === session.channel && data.accountId === session.account
  })
  if (!channelNode) return null
  const agentNode = nodes.find((node) => recordOf(node.data)?.agentId === session.agent)
  if (!agentNode) return null
  // 连线 data 存的是绑定三元组；同一三元组的多条绑定（按 peer 细分）一起走。
  const edgeIds = edges
    .filter((edge) => {
      const data = recordOf(edge.data)
      return data?.channel === session.channel && data.account === session.account && data.agent === session.agent
    })
    .map((edge) => edge.id)
  return edgeIds.length > 0 ? { channelNodeId: channelNode.id, agentNodeId: agentNode.id, edgeIds } : null
}

export interface NodePulse {
  dir: FlowDir
  // 亮起时刻：节点上的扩散环以它作 key，重复脉冲能重放动画。
  at: number
  // 脉冲序号：延迟写入据此让位给更新的脉冲（回复先于入站光点到站时不回亮）。
  seq: number
}

export interface EdgePulse {
  dir: FlowDir
  at: number
}

// 光点走完一条连线的时间；节点高亮与光点余辉的时长按它推。
export const FLOW_TRAVEL_MS = 620
const NODE_FLASH_MS = 1600
const AGENT_HOLD_MS = 2 * 60 * 1000
const EDGE_LINGER_MS = 400

type Pending = () => boolean

// 脉冲状态机。入站（role=user）：渠道亮 → 光点正向 → Agent 亮并保持到回复或超时；
// 出站（role=agent）：Agent 亮 → 光点反向 → 渠道亮后熄灭。
// 状态放这里而不放节点的 data：BindingsPage 每次 sessions 刷新都会重建节点数组，
// 放进 data 的瞬态会被整体替换冲掉。
export class FlowPulseStore {
  private readonly nodes = new Map<string, NodePulse>()
  private readonly edges = new Map<string, EdgePulse>()
  private readonly listeners = new Set<() => void>()
  private readonly timers = new Set<ReturnType<typeof setTimeout>>()
  private seq = 0

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  // 两个读取器返回的是稳定引用：同一脉冲在被替换或清除前是同一个对象，
  // useSyncExternalStore 的 getSnapshot 以此判断是否需要重渲染。
  node(id: string): NodePulse | undefined {
    return this.nodes.get(id)
  }

  edge(id: string): EdgePulse | undefined {
    return this.edges.get(id)
  }

  flow(target: FlowTarget, role: FlowRole, now: number = Date.now()): void {
    const seq = ++this.seq
    const dir: FlowDir = role === 'user' ? 'in' : 'out'
    const first = role === 'user' ? target.channelNodeId : target.agentNodeId
    const last = role === 'user' ? target.agentNodeId : target.channelNodeId
    this.setNode(first, { dir, at: now, seq }, NODE_FLASH_MS)
    for (const edgeId of target.edgeIds) this.setEdge(edgeId, { dir, at: now })
    // 终点节点等光点走到再亮。
    this.later(FLOW_TRAVEL_MS, () =>
      this.setNode(last, { dir, at: Date.now(), seq }, role === 'user' ? AGENT_HOLD_MS : NODE_FLASH_MS, seq),
    )
    this.notify()
  }

  // 只在写入时持有脉冲对象的引用：清除时比对同一对象，避免误删后来的脉冲。
  private setNode(id: string, pulse: NodePulse, ttl: number, since = 0): boolean {
    if (since > 0 && (this.nodes.get(id)?.seq ?? 0) >= since) return false
    this.nodes.set(id, pulse)
    this.later(ttl, () => {
      if (this.nodes.get(id) !== pulse) return false
      this.nodes.delete(id)
      return true
    })
    return true
  }

  private setEdge(id: string, pulse: EdgePulse): void {
    this.edges.set(id, pulse)
    this.later(FLOW_TRAVEL_MS + EDGE_LINGER_MS, () => {
      if (this.edges.get(id) !== pulse) return false
      this.edges.delete(id)
      return true
    })
  }

  private later(delay: number, pending: Pending): void {
    const timer = setTimeout(() => {
      this.timers.delete(timer)
      if (pending()) this.notify()
    }, delay)
    this.timers.add(timer)
  }

  private notify(): void {
    this.listeners.forEach((listener) => listener())
  }

  dispose(): void {
    this.timers.forEach((timer) => clearTimeout(timer))
    this.timers.clear()
    this.listeners.clear()
    this.nodes.clear()
    this.edges.clear()
  }
}

export const flowPulses = new FlowPulseStore()

// SSE 批次里的一条事件 → 画布脉冲。返回是否触发；不触发的原因只有三种：
// 不是转录事件、角色不动画、画布上没有这条链路。
export function applyTranscriptFlow(
  event: Pick<WireEvent, 'type' | 'parsed'>,
  nodes: readonly NodeLike[],
  edges: readonly EdgeLike[],
  store: FlowPulseStore = flowPulses,
): boolean {
  const flow = parseTranscriptFlowEvent(event)
  if (!flow) return false
  const target = resolveFlowTarget(flow.session, nodes, edges)
  if (!target) return false
  store.flow(target, flow.role)
  return true
}
