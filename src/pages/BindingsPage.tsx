// 绑定视图：渠道↔Agent 绑定画布（@xyflow/react）。
// 诚实性口径：按「不伪造数据」原则——节点取真实 accounts.list / agents.list 数据，
// 连线取 bindings.list 的真实绑定（画布连线即创建绑定，落盘热生效），
// Agent 状态徽标由 sessions.list 按契约 §3.2 四档聚合派生（agent_roster 同口径）。
// 消息流动画（#5）：订阅 SSE 的 transcript.appended，按会话键找到渠道节点 → 连线 →
// Agent 节点，入站正向、回复反向（映射与时序在 lib/flowPulse.ts，渲染在 BindingsFlow.tsx）。
// 节点可拖拽、画布可缩放平移；初始两列定位（渠道左列 / 智能体右列）。
// 拖过的位置与画布视口（平移+缩放）存 localStorage（lib/canvasLayout.ts，仅本机本浏览器），下次打开恢复。
// 画布撑满视口（2026-12-17 用户裁决）：App.tsx 对 /bindings 全宽不限列，页内 flex 链吃满剩余高度。

import {
  Background,
  BackgroundVariant,
  Controls,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  useEdgesState,
  useNodesState,
  type Connection,
  type Edge,
  type Node,
  type NodeProps,
  type OnMoveEnd,
  type OnNodeDrag,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { accountsList, agentsList, bindingsCreate, bindingsList, bindingsRemove, sessionsList, workflowsList } from '../api/commands'
import type { AccountEntry, AgentEntry, SessionEntry, WorkflowEntry } from '../api/types'
import { ErrorAlert, Loading, Panel, errorText } from '../components/ui'
import { AgentAvatar } from '../components/AgentAvatar'
import { loadNodePositions, loadViewport, saveNodePositions, saveViewport, type NodePositions } from '../lib/canvasLayout'
import { applyTranscriptFlow, applyTriggerFlow, type NodePulse } from '../lib/flowPulse'
import { eventFeed } from '../lib/sse'
import { FlowEdge, type BindingEdge, type BindingEdgeData } from './BindingsFlow'
import { useFlowPulse } from './useFlowPulse'

// 触发器节点图标（437bcf7b 同口径：图标承载类型，文字进副行与 tooltip）。
const TRIGGER_ICONS: Record<string, string> = {
  cron: '⏰',
  webhook: '🔗',
  event: '⚡',
  account: '📡',
}

// 触发器连线色：与绑定边（默认灰）区分；未列出的类型走中性色。
const TRIGGER_EDGE_COLORS: Record<string, string> = {
  cron: '#f59e0b',
  webhook: '#a78bfa',
}

const CHANNEL_ICONS: Record<string, string> = {
  email: '📮',
  wecom: '💬',
  lark: '🐦',
  slack: '💼',
  tui: '🖥',
  telegram: '✈️',
}

// health 取值域见 accounts_admin.cr：online/offline/degraded/disabled/unbound。
const HEALTH_TONES: Record<string, 'ok' | 'warn' | 'error' | 'muted'> = {
  online: 'ok',
  healthy: 'ok',
  degraded: 'warn',
  offline: 'error',
  unhealthy: 'error',
  disabled: 'muted',
  unbound: 'muted',
}

// Agent 聚合状态徽标色：与渠道 health 徽标同一套视觉档位。
// active/idle 同绿色（用户裁决，2026-12-16）：TUI #417 规范 idle=黄色，web 画布显式偏离；
// dormant/empty 保持灰色。文本标签仍区分 active/idle。
const STATUS_BADGE_TONES: Record<string, string> = {
  active: 'border-emerald-800 bg-emerald-900/60 text-emerald-300',
  idle: 'border-emerald-800 bg-emerald-900/60 text-emerald-300',
  dormant: 'border-neutral-700 bg-neutral-800 text-neutral-400',
  empty: 'border-neutral-700 bg-neutral-800 text-neutral-400',
}

// Agent 状态聚合（同 TUI agent_roster 契约 §3.2 四档，5 分钟窗口）：
// empty=sessions 无记录；dormant=无 active 会话；active=有 active 会话且窗口内活跃；
// idle=有 active 会话但都超窗。时间戳解析失败按不活跃处理，不猜。
const ACTIVE_WINDOW_MS = 5 * 60 * 1000

export function agentStatusFor(agentId: string, entries: SessionEntry[], now: number): string {
  const rows = entries.filter((entry) => entry.agent_id === agentId)
  if (rows.length === 0) return 'empty'
  const active = rows.filter((entry) => entry.status === 'active')
  if (active.length === 0) return 'dormant'
  const fresh = active.some((entry) => {
    const time = Date.parse(entry.last_active_at)
    return !Number.isNaN(time) && Math.abs(now - time) <= ACTIVE_WINDOW_MS
  })
  return fresh ? 'active' : 'idle'
}

type ChannelNodeData = { channel: string; accountId: string; address: string; health: string }
type AgentNodeData = { agentId: string; letter: string; avatar: string | null; avatar_kind: 'emoji' | 'url' | null; status: string }
type TriggerNodeData = { workflowId: string; trigger: string; label: string; enabled: boolean }
type BindingNode = Node<ChannelNodeData | AgentNodeData | TriggerNodeData>

// 脉冲期间卡片亮起：方向决定色相（index.css 的 .flow-node-*）。
function flowClass(pulse: NodePulse | undefined): string {
  return pulse ? `flow-node-${pulse.dir}` : ''
}

function ChannelCard({ id, data, selected }: NodeProps<BindingNode>) {
  const { t } = useTranslation()
  const pulse = useFlowPulse(id)
  if (!('channel' in data)) return null
  const d = data as ChannelNodeData
  return (
    <div className={`relative w-[220px] rounded border bg-neutral-900 px-2.5 py-2 ${selected ? 'border-emerald-500 ring-1 ring-emerald-500/50' : 'border-neutral-800'} ${flowClass(pulse)}`}>
      {/* 扩散环只在亮起瞬间放一次；key 取脉冲序号，连续脉冲时重放 */}
      {pulse && <span key={pulse.seq} aria-hidden className="flow-burst" />}
      {/* 连线方向：渠道账号（源）→ 智能体（目标）的入站绑定 */}
      <Handle type="source" position={Position.Right} className="!h-2 !w-2 !border-neutral-600 !bg-neutral-700" />
      <div className="flex items-center gap-2">
        <span aria-hidden className="w-5 text-center text-sm">{CHANNEL_ICONS[d.channel] ?? '🔌'}</span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-xs text-neutral-100">{t(d.channel)}</span>
          <code className="block truncate text-[10px] text-neutral-500" title={d.address || d.accountId}>{d.address || d.accountId}</code>
        </span>
        <span className={`inline-flex shrink-0 items-center rounded border px-1.5 py-0.5 text-[10px] leading-none ${HEALTH_TONES[d.health] === 'ok' ? 'border-emerald-800 bg-emerald-900/60 text-emerald-300' : HEALTH_TONES[d.health] === 'warn' ? 'border-amber-800 bg-amber-900/60 text-amber-300' : HEALTH_TONES[d.health] === 'error' ? 'border-red-800 bg-red-900/60 text-red-300' : 'border-neutral-700 bg-neutral-800 text-neutral-400'}`}>
          {t(d.health)}
        </span>
      </div>
      <span className="sr-only">{t('渠道账号')}</span>
    </div>
  )
}

function AgentCard({ id, data, selected }: NodeProps<BindingNode>) {
  const { t } = useTranslation()
  const pulse = useFlowPulse(id)
  if (!('agentId' in data)) return null
  const d = data as AgentNodeData
  return (
    <div className={`relative w-[220px] rounded border bg-neutral-900 px-2.5 py-2 ${selected ? 'border-emerald-500 ring-1 ring-emerald-500/50' : 'border-neutral-800'} ${flowClass(pulse)}`}>
      {/* 扩散环只在亮起瞬间放一次；key 取脉冲序号，连续脉冲时重放 */}
      {pulse && <span key={pulse.seq} aria-hidden className="flow-burst" />}
      <Handle type="target" position={Position.Left} className="!h-2 !w-2 !border-neutral-600 !bg-neutral-700" />
      <div className="flex items-center gap-2">
        <AgentAvatar agent={{ id: d.agentId, display_name: d.agentId, avatar: d.avatar, avatar_kind: d.avatar_kind } as import('../api/types').AgentEntry} size={28} />
        <span className="min-w-0 flex-1 truncate text-xs text-neutral-100">{d.agentId}</span>
        <span className={`inline-flex shrink-0 items-center rounded border px-1.5 py-0.5 text-[10px] leading-none ${STATUS_BADGE_TONES[d.status] ?? STATUS_BADGE_TONES.empty}`}>
          {t(d.status)}
        </span>
      </div>
    </div>
  )
}

function TriggerCard({ data, selected }: NodeProps<BindingNode>) {
  const { t } = useTranslation()
  if (!('workflowId' in data)) return null
  const d = data as TriggerNodeData
  const label = d.label || t('（未设置）')
  return (
    <div
      title={`${d.workflowId} · ${d.trigger}${label ? ` · ${label}` : ''}`}
      className={`relative w-[200px] rounded border bg-neutral-900 px-2.5 py-2 ${selected ? 'border-emerald-500 ring-1 ring-emerald-500/50' : 'border-neutral-800'}`}
    >
      {/* 触发器是 workflows.list 的只读派生：只有 source 句柄（→ 智能体），
          且 isValidConnection 限定渠道→智能体，触发器节点不可拖线创建绑定 */}
      <Handle type="source" position={Position.Right} className="!h-2 !w-2 !border-neutral-600 !bg-neutral-700" />
      <div className="flex items-center gap-2">
        <span aria-hidden className="w-5 text-center text-sm">{TRIGGER_ICONS[d.trigger] ?? '⚡'}</span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-xs text-neutral-100">{d.workflowId}</span>
          <code className="block truncate text-[10px] text-neutral-500">{t(d.trigger)} · {label}</code>
        </span>
        {/* 启停态双态常显（与渠道 health / Agent 状态徽标同一套视觉档位） */}
        <span className={`inline-flex shrink-0 items-center rounded border px-1.5 py-0.5 text-[10px] leading-none ${d.enabled ? 'border-emerald-800 bg-emerald-900/60 text-emerald-300' : 'border-neutral-700 bg-neutral-800 text-neutral-400'}`}>
          {d.enabled ? t('已启用') : t('已停用')}
        </span>
      </div>
      <span className="sr-only">{t('触发器')}</span>
    </div>
  )
}

const NODE_TYPES = { channel: ChannelCard, agent: AgentCard, trigger: TriggerCard }
// 覆盖 xyflow 的 default 边类型（见 BindingsFlow.tsx 的 FlowEdge）。
const EDGE_TYPES = { default: FlowEdge }

// 初始三列定位：触发器左列 x=-320、渠道 x=40、智能体 x=340，纵向 72px 步进。
function buildNodes(accounts: AccountEntry[], agents: AgentEntry[], workflows: WorkflowEntry[], sessionEntries: SessionEntry[]): BindingNode[] {
  // deletable=false：节点是真实配置数据，画布上不可被 Delete/Backspace 移除（连线删除不受影响）。
  const channelNodes: BindingNode[] = accounts.map((account, index) => ({
    id: `channel:${account.account_id}:${index}`,
    type: 'channel',
    deletable: false,
    position: { x: 40, y: 24 + index * 72 },
    data: {
      channel: String(account.channel),
      accountId: String(account.account_id),
      // 展示口径：有收发地址（email 渠道）显示地址，否则回退 account_id。
      address: typeof account.address === 'string' && account.address !== '' ? account.address : '',
      health: String(account.health),
    },
  }))
  const now = Date.now()
  // 触发器节点（workflows.list 只读派生）：cron/webhook/event/account 四型全画，
  // 连线指向执行智能体（DSL agent 字段，#740 视图暂未暴露——缺省 main）。
  const triggerNodes: BindingNode[] = workflows
    .filter((workflow) => ['cron', 'webhook', 'event', 'account'].includes(workflow.trigger.type))
    .map((workflow, index) => ({
      id: `trigger:${workflow.id}`,
      type: 'trigger',
      deletable: false,
      position: { x: -320, y: 24 + index * 72 },
      data: {
        workflowId: String(workflow.id),
        trigger: String(workflow.trigger.type),
        label: String(workflow.trigger.schedule || workflow.trigger.source || ''),
        enabled: workflow.enabled,
      },
    }))
  const agentNodes: BindingNode[] = agents.map((agent, index) => ({
    id: `agent:${String(agent.id)}`,
    type: 'agent',
    deletable: false,
    position: { x: 340, y: 24 + index * 72 },
    data: {
      agentId: String(agent.id),
      letter: (agent.display_name || agent.id || '·').slice(0, 1).toUpperCase(),
      avatar: agent.avatar ?? null,
      avatar_kind: agent.avatar_kind,
      status: agentStatusFor(String(agent.id), sessionEntries, now),
    },
  }))
  return [...triggerNodes, ...channelNodes, ...agentNodes]
}

export function BindingsPage() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const accounts = useQuery({ queryKey: ['accounts'], queryFn: accountsList, retry: false })
  const agents = useQuery({ queryKey: ['agents'], queryFn: agentsList, retry: false })
  const bindings = useQuery({ queryKey: ['bindings'], queryFn: bindingsList, retry: false })
  const accountRows = useMemo(() => accounts.data?.accounts ?? [], [accounts.data])
  const agentRows = useMemo(() => agents.data?.agents ?? [], [agents.data])
  const sessions = useQuery({ queryKey: ['sessions', null], queryFn: () => sessionsList(), retry: false })
  const sessionEntries = useMemo(() => sessions.data?.entries ?? [], [sessions.data])
  const workflows = useQuery({ queryKey: ['workflows'], queryFn: workflowsList, retry: false })
  const workflowRows = useMemo(() => workflows.data?.workflows ?? [], [workflows.data])
  // 空数组兜底必须 useMemo 稳定引用：否则每次 render 新引用会让
  // initialNodes → useEffect(setNodes) → 重渲染 → 新兜底数组……无限循环
  // （Maximum update depth exceeded，整页白屏）。
  // 受控画布必须配 onNodesChange 回写状态，否则拖拽被锁死；数据到达后同步进
  // useNodesState（用户拖拽只改内部 state，不与 refetch 冲突）。
  const [nodes, setNodes, onNodesChange] = useNodesState<BindingNode>([])
  const [edges, setEdges, onEdgesChange] = useEdgesState<BindingEdge>([])
  const initialNodes = useMemo(() => buildNodes(accountRows, agentRows, workflowRows, sessionEntries), [accountRows, agentRows, workflowRows, sessionEntries])
  // 数据刷新只换节点内容，位置沿用画布上的现值：AppShell 对每个 SSE 批次都会失效
  // sessions 查询，整体替换会把用户拖过的位置弹回初始两列。
  // 画布上没有的节点（首次打开或新节点出现）回退到 localStorage 里上次拖过的位置。
  const savedLayout = useMemo(() => loadNodePositions('bindings'), [])
  useEffect(() => {
    setNodes((current) => {
      const positions = new Map(current.map((node) => [node.id, node.position]))
      return initialNodes.map((node) => {
        const position = positions.get(node.id) ?? savedLayout[node.id]
        return position ? { ...node, position } : node
      })
    })
  }, [initialNodes, setNodes, savedLayout])

  // 拖动结束即持久化：全量取自页面 state（拖停前最后一次 onNodesChange 已把终点
  // 提交进 state，SSE 刷新也历来从 state 沿用位置，state 即权威全量），只存当前
  // 存在的 id，已删节点的残留坐标顺带清掉。不能用回调第三参——xyflow 里它只是
  // 「本次被拖动的节点」子集（system XYDrag 的 getEventHandlerParams 仅展开
  // dragItems），按它落盘会把其余节点的已存位置整包裁掉，每次拖动只剩最后一个。
  const onNodeDragStop = useCallback<OnNodeDrag<BindingNode>>(
    (_event, _node) => {
      const positions: NodePositions = {}
      for (const node of nodes) positions[node.id] = node.position
      saveNodePositions('bindings', positions)
    },
    [nodes],
  )

  // 视口（平移+缩放）持久化：滚轮缩放 / 拖拽画布结束即落盘。有存档时不再 fitView，
  // 用 defaultViewport 直接落到上次的取景（相机在数据到达前就位，节点随后出现）。
  const savedViewport = useMemo(() => loadViewport('bindings'), [])
  const onMoveEnd = useCallback<OnMoveEnd>(
    (_event, viewport) => saveViewport('bindings', viewport),
    [],
  )

  // 绑定连线（渠道账号 → Agent）：edge id 带 binding index，data 存三元组供删边。
  // source 须 channel+account 双条件定位：不同渠道可有同 id 账号（如 lark 与
  // wecom 各一个 qr-scan-e2e），只按 accountId 会把边画到别家渠道的节点上，
  // 用户在该渠道节点看不到线、重连即撞 409。account 为 * 的通配绑定连该渠道
  // 第一个账号节点（bindings.list 恒返回字符串账号，* 即不限账号）。
  const initialEdges = useMemo<BindingEdge[]>(() => {
    const bindingEdges = (bindings.data?.bindings ?? []).map((binding) => {
      const onChannel = (node: BindingNode) => node.id.startsWith('channel:') && 'channel' in node.data && node.data.channel === binding.channel
      const source = binding.account === '*' ? initialNodes.find(onChannel) : initialNodes.find((node) => onChannel(node) && 'accountId' in node.data && node.data.accountId === binding.account)
      return {
        id: `binding:${binding.index}`,
        source: source?.id ?? '',
        target: `agent:${binding.agent}`,
        markerEnd: { type: MarkerType.ArrowClosed },
        data: { kind: 'binding', channel: binding.channel, account: binding.account, agent: binding.agent } as BindingEdgeData,
      }
    })
    // 触发器边（trigger → 执行智能体）：只读派生、不可删（Delete 走 bindings.remove，
    // 误删触发器边毫无意义）；执行身份缺省 main（#740 视图未暴露 agent 字段）。
    // 目标智能体节点不存在（agents.list 无此 id）则跳过，不画悬空边。
    const triggerEdges = workflowRows
      .filter((workflow) => ['cron', 'webhook', 'event', 'account'].includes(workflow.trigger.type))
      .map((workflow) => {
        const trigger = String(workflow.trigger.type)
        const color = TRIGGER_EDGE_COLORS[trigger] ?? '#71717a'
        return {
          id: `trigger:${workflow.id}`,
          source: `trigger:${workflow.id}`,
          target: `agent:${workflow.agent ?? 'main'}`,
          type: 'default',
          deletable: false,
          // 只读虚线不可选、无 20px 交互热区：避免叠在绑定边上时抢走点击/选择。
          selectable: false,
          interactionWidth: 0,
          markerEnd: { type: MarkerType.ArrowClosed },
          style: { stroke: color, strokeDasharray: '6 4', pointerEvents: 'none' },
          data: {
            kind: 'trigger',
            workflowId: String(workflow.id),
            trigger,
            label: String(workflow.trigger.schedule || workflow.trigger.source || ''),
          } as BindingEdgeData,
        }
      })
      .filter((edge) => initialNodes.some((node) => node.id === edge.target))
    return [...bindingEdges, ...triggerEdges]
  }, [bindings.data, workflowRows, initialNodes])
  useEffect(() => {
    setEdges(initialEdges)
  }, [initialEdges, setEdges])

  // 消息流动画（#5）：SSE 批次里的转录事件按当前画布映射成脉冲。画布经 ref 取最新值，
  // 订阅只挂一次（SSE 连接由 AppShell 整站共享）。
  const canvasRef = useRef({ nodes, edges })
  useEffect(() => {
    canvasRef.current = { nodes, edges }
  }, [nodes, edges])
  useEffect(
    () =>
      eventFeed.addBatchListener((events) => {
        for (const event of events) {
          applyTranscriptFlow(event, canvasRef.current.nodes, canvasRef.current.edges)
          applyTriggerFlow(event, canvasRef.current.nodes, canvasRef.current.edges)
        }
      }),
    [],
  )

  const createBindingMutation = useMutation({
    mutationFn: (body: { channel: string; account: string; agent: string }) => bindingsCreate(body),
    onSuccess: async () => {
      setConnectError('')
      await queryClient.invalidateQueries({ queryKey: ['bindings'] })
    },
    onError: (error) => setConnectError(errorText(error)),
  })
  const removeBindingMutation = useMutation({
    mutationFn: (body: { channel: string; account: string; agent: string }) => bindingsRemove(body),
    onSuccess: async () => {
      setConnectError('')
      await queryClient.invalidateQueries({ queryKey: ['bindings'] })
    },
    onError: (error) => setConnectError(errorText(error)),
  })

  // 画布连线 = 创建绑定：仅允许「渠道节点 → 智能体节点」方向。
  const onConnect = useCallback(
    (connection: Connection) => {
      if (!connection.source || !connection.target) return
      const source = nodes.find((node) => node.id === connection.source)
      const target = nodes.find((node) => node.id === connection.target)
      if (!source || !target) return
      if (!('channel' in source.data) || !('agentId' in target.data)) return
      createBindingMutation.mutate({ channel: source.data.channel, account: source.data.accountId, agent: target.data.agentId })
    },
    [nodes, createBindingMutation],
  )

  // 选中边按 Delete/Backspace 删除 → bindings.remove（三元组定位）。
  const onEdgesDelete = useCallback(
    (deleted: Edge[]) => {
      deleted.forEach((edge) => {
        const data = edge.data as BindingEdgeData | undefined
        if (data?.kind === 'binding') removeBindingMutation.mutate({ channel: data.channel, account: data.account, agent: data.agent })
      })
    },
    [removeBindingMutation],
  )
  const [connectError, setConnectError] = useState('')

  return (
    // 画布撑满视口：页高 = 视口 − 顶栏(45px)；卡片与内容区沿 flex 链吃满，画布占余量
    // （宽度侧 App.tsx 对 /bindings 去 max-w 限列；异常条出现时画布自动收让不溢出）
    <div className="flex h-[calc(100dvh-45px)] min-h-[480px] flex-col gap-3">
      <Panel title={t('概览')} className="min-h-0 flex-1" contentClassName="flex min-h-0 flex-1 flex-col">
        <p className="mb-2 text-[11px] text-neutral-500">
          {t('从渠道节点拖到智能体节点即创建绑定（channel/account → agent），落盘即时生效；选中连线按 Delete 删除。')}
          {workflowRows.length > 0 && t('触发器节点（由 workflows 派生）只读展示，虚线连线指向执行智能体（缺省 main），随 workflows 页增删改自动同步。')}
        </p>
        {(accounts.isError || agents.isError || bindings.isError || sessions.isError || workflows.isError) && (
          <ErrorAlert>
            {accounts.isError ? errorText(accounts.error) : agents.isError ? errorText(agents.error) : bindings.isError ? errorText(bindings.error) : sessions.isError ? errorText(sessions.error) : workflows.isError ? errorText(workflows.error) : ''}
          </ErrorAlert>
        )}
        {connectError && <ErrorAlert>{connectError}</ErrorAlert>}
        {(accounts.isLoading || agents.isLoading || bindings.isLoading || workflows.isLoading) && <Loading />}
        {/* xyflow v13 无 colorMode prop：主题跟随容器 color-scheme，全暗色即可 */}
        <div className="min-h-0 flex-1 rounded border border-neutral-800/70" style={{ colorScheme: 'dark' }}>
          <ReactFlow
            nodes={nodes}
            onNodesChange={onNodesChange}
            onNodeDragStop={onNodeDragStop}
            onMoveEnd={onMoveEnd}
            defaultViewport={savedViewport ?? undefined}
            edges={edges}
            onEdgesChange={onEdgesChange}
            onConnect={onConnect}
            onEdgesDelete={onEdgesDelete}
            deleteKeyCode={['Delete', 'Backspace']}
            isValidConnection={(connection) =>
              connection.source.startsWith('channel:') && connection.target.startsWith('agent:')
            }
            nodeTypes={NODE_TYPES}
            edgeTypes={EDGE_TYPES}
            fitView={!savedViewport}
            minZoom={0.5}
            proOptions={{ hideAttribution: false }}
          >
            <Background variant={BackgroundVariant.Dots} gap={18} size={1} color="rgba(255,255,255,0.07)" />
            <Controls showInteractive={false} />
          </ReactFlow>
        </div>
      </Panel>
    </div>
  )
}
