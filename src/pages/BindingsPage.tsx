// 绑定视图：渠道↔Agent 绑定画布（@xyflow/react）。
// 诚实性口径：绑定命令（create/update/delete）未接线（#692–#697 后续提案），
// 按「不伪造数据」原则——节点取真实 accounts.list / agents.list 数据，
// Agent 状态徽标由 sessions.list 按契约 §3.2 四档聚合派生（agent_roster 同口径），
// 画布上无边（不画示意线）；待提案接线后在同一画布渲染真实绑定关系。
// 节点可拖拽、画布可缩放平移；初始两列定位（渠道左列 / 智能体右列）。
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
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { agentsList, bindingsCreate, bindingsList, bindingsRemove, accountsList, sessionsList } from '../api/commands'
import type { AccountEntry, AgentEntry, SessionEntry } from '../api/types'
import { ErrorAlert, Loading, Panel, errorText } from '../components/ui'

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
type AgentNodeData = { agentId: string; letter: string; avatar: string | null; status: string }
type BindingNode = Node<ChannelNodeData | AgentNodeData>

function ChannelCard({ data, selected }: NodeProps<BindingNode>) {
  const { t } = useTranslation()
  if (!('channel' in data)) return null
  const d = data as ChannelNodeData
  return (
    <div className={`w-[220px] rounded border bg-neutral-900 px-2.5 py-2 ${selected ? 'border-emerald-500 ring-1 ring-emerald-500/50' : 'border-neutral-800'}`}>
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

function AgentCard({ data, selected }: NodeProps<BindingNode>) {
  const { t } = useTranslation()
  if (!('agentId' in data)) return null
  const d = data as AgentNodeData
  return (
    <div className={`w-[220px] rounded border bg-neutral-900 px-2.5 py-2 ${selected ? 'border-emerald-500 ring-1 ring-emerald-500/50' : 'border-neutral-800'}`}>
      <Handle type="target" position={Position.Left} className="!h-2 !w-2 !border-neutral-600 !bg-neutral-700" />
      <div className="flex items-center gap-2">
        {d.avatar ? (
          <img src={d.avatar} alt={`${d.agentId} avatar`} loading="lazy" className="h-7 w-7 rounded-full border border-neutral-700 object-cover" />
        ) : (
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-neutral-800 text-xs text-neutral-400">{d.letter}</span>
        )}
        <span className="min-w-0 flex-1 truncate text-xs text-neutral-100">{d.agentId}</span>
        <span className={`inline-flex shrink-0 items-center rounded border px-1.5 py-0.5 text-[10px] leading-none ${STATUS_BADGE_TONES[d.status] ?? STATUS_BADGE_TONES.empty}`}>
          {t(d.status)}
        </span>
      </div>
    </div>
  )
}

const NODE_TYPES = { channel: ChannelCard, agent: AgentCard }

// 初始两列定位：渠道左列 x=40、智能体右列 x=320，纵向 72px 步进。
function buildNodes(accounts: AccountEntry[], agents: AgentEntry[], sessionEntries: SessionEntry[]): BindingNode[] {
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
  const agentNodes: BindingNode[] = agents.map((agent, index) => ({
    id: `agent:${String(agent.id)}`,
    type: 'agent',
    deletable: false,
    position: { x: 340, y: 24 + index * 72 },
    data: {
      agentId: String(agent.id),
      letter: (agent.display_name || agent.id || '·').slice(0, 1).toUpperCase(),
      avatar: typeof agent.avatar === 'string' && agent.avatar_kind === 'url' ? agent.avatar : null,
      status: agentStatusFor(String(agent.id), sessionEntries, now),
    },
  }))
  return [...channelNodes, ...agentNodes]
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
  // 空数组兜底必须 useMemo 稳定引用：否则每次 render 新引用会让
  // initialNodes → useEffect(setNodes) → 重渲染 → 新兜底数组……无限循环
  // （Maximum update depth exceeded，整页白屏）。
  // 受控画布必须配 onNodesChange 回写状态，否则拖拽被锁死；数据到达后同步进
  // useNodesState（用户拖拽只改内部 state，不与 refetch 冲突）。
  const [nodes, setNodes, onNodesChange] = useNodesState<BindingNode>([])
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([])
  const initialNodes = useMemo(() => buildNodes(accountRows, agentRows, sessionEntries), [accountRows, agentRows, sessionEntries])
  useEffect(() => {
    setNodes(initialNodes)
  }, [initialNodes, setNodes])

  // 绑定连线（渠道账号 → Agent）：edge id 带 binding index，data 存三元组供删边。
  const initialEdges = useMemo<Edge[]>(
    () =>
      (bindings.data?.bindings ?? []).map((binding) => {
        const source = initialNodes.find((node) => node.id.startsWith('channel:') && 'accountId' in node.data && node.data.accountId === binding.account)
        return {
          id: `binding:${binding.index}`,
          source: source?.id ?? '',
          target: `agent:${binding.agent}`,
          markerEnd: { type: MarkerType.ArrowClosed },
          data: { channel: binding.channel, account: binding.account, agent: binding.agent },
        }
      }),
    [bindings.data, initialNodes],
  )
  useEffect(() => {
    setEdges(initialEdges)
  }, [initialEdges, setEdges])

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
        const data = edge.data as { channel: string; account: string; agent: string } | undefined
        if (data) removeBindingMutation.mutate({ channel: data.channel, account: data.account, agent: data.agent })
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
        </p>
        {(accounts.isError || agents.isError || bindings.isError || sessions.isError) && (
          <ErrorAlert>
            {accounts.isError ? errorText(accounts.error) : agents.isError ? errorText(agents.error) : bindings.isError ? errorText(bindings.error) : sessions.isError ? errorText(sessions.error) : ''}
          </ErrorAlert>
        )}
        {connectError && <ErrorAlert>{connectError}</ErrorAlert>}
        {(accounts.isLoading || agents.isLoading || bindings.isLoading) && <Loading />}
        {/* xyflow v13 无 colorMode prop：主题跟随容器 color-scheme，全暗色即可 */}
        <div className="min-h-0 flex-1 rounded border border-neutral-800/70" style={{ colorScheme: 'dark' }}>
          <ReactFlow
            nodes={nodes}
            onNodesChange={onNodesChange}
            edges={edges}
            onEdgesChange={onEdgesChange}
            onConnect={onConnect}
            onEdgesDelete={onEdgesDelete}
            isValidConnection={(connection) =>
              connection.source.startsWith('channel:') && connection.target.startsWith('agent:')
            }
            nodeTypes={NODE_TYPES}
            fitView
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
