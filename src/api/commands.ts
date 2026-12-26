// 各命令的调用封装（路径与参数与 src/admin/http/server.cr 的路由表逐条对应）。
// 鉴权分层（与后端 route() 一致）：
// - COMMAND_ROUTES 读命令匿名：agents.list / sessions.list / sessions.read /
//   approvals.pending / tui.submissions.get / workflows.list / tools.list /
//   skills.* / plugins.list,get / providers.list,get / llm.metrics.snapshot
// - COMMAND_ROUTES 写命令：AUTH_REQUIRED 表 → apiWrite
// - route_api / scheduling / commitment / projection 全组在 token 闸后 → apiAuth / apiWriteQuery

import { api, apiAuth, apiWrite, apiWriteQuery } from '../lib/api'
import type {
  AccountsListPayload,
  AgentEntry,
  AgentsListPayload,
  ApprovalsPendingPayload,
  ExternalCollectionsListPayload,
  ExternalFailuresListPayload,
  ExternalObjectsListPayload,
  MemoryEntriesListPayload,
  MemoryListPayload,
  MemoryReadPayload,
  MemoryStatusPayload,
  ModelsListPayload,
  McpBridgeToolsListPayload,
  McpServerGetPayload,
  McpServersListPayload,
  RemindersListPayload,
  PluginsListPayload,
  ProvidersListPayload,
  RunsGetPayload,
  RunsListPayload,
  SessionEntry,
  SessionsListPayload,
  SessionsReadPayload,
  SkillViewPayload,
  SkillsListPayload,
  TodayViewPayload,
  ToolsListPayload,
  WorkflowsGetPayload,
  WorkflowsRunPayload,
  WorkflowsListPayload,
} from './types'

// ---- agents ----

export function agentsList() {
  return api<AgentsListPayload>('/api/v1/agents.list')
}

export interface AgentCreateInput {
  agent_id: string
  template: string
  display_name?: string
  model?: string
  tags?: string[]
  persona_patch?: string
  avatar?: string
}

export function agentsCreate(input: AgentCreateInput) {
  return apiWrite<Record<string, unknown>>('/api/v1/agents.create', input)
}

export interface AgentUpdateInput {
  agent_id: string
  patch: Partial<Pick<AgentEntry, 'display_name' | 'model' | 'tags' | 'avatar'> & { persona_file: string }>
}

export function agentsUpdate(input: AgentUpdateInput) {
  return apiWrite<Record<string, unknown>>('/api/v1/agents.update', input)
}

export function templatesList() {
  return apiAuth<{ templates: string[] }>('/api/v1/templates.list')
}

export function templatesClone(input: { template: string; new_id: string; persona_patch?: string }) {
  return apiWrite<{ id: string; persona: string }>('/api/v1/templates.clone', input)
}

// ---- sessions ----

// 缺省 active+dormant；archived 必须显式点名（服务层 §sessions.list 语义）。
export function sessionsList(status = 'active,dormant,archived', agentId?: string) {
  const params: Record<string, string> = { status }
  if (agentId) params.agent_id = agentId
  return api<SessionsListPayload>('/api/v1/sessions.list', { params })
}

export function sessionsRead(input: {
  session_key: string
  after_cursor?: number
  limit?: number
}) {
  const params: Record<string, string | number> = { session_key: input.session_key }
  if (input.after_cursor !== undefined) params.after_cursor = input.after_cursor
  if (input.limit !== undefined) params.limit = input.limit
  return api<SessionsReadPayload>('/api/v1/sessions.read', { params })
}

export function sessionsLifecycle(status?: string) {
  const params: Record<string, string> = {}
  if (status) params.status = status
  return apiAuth<{ sessions: SessionEntry[] }>('/api/v1/sessions.lifecycle', { params })
}

export function sessionsDormant(olderThanDays = 14) {
  return apiWriteQuery<{ dormant: string[] }>('/api/v1/sessions.dormant', {
    older_than_days: olderThanDays,
  })
}

export function sessionsArchive(sessionKey: string) {
  return apiWriteQuery<{ archived: string }>('/api/v1/sessions.archive', {
    session_key: sessionKey,
  })
}

export function sessionsGc(confirm: boolean, archiveDir = 'archived') {
  return apiWriteQuery<{ collected: number }>('/api/v1/sessions.gc', {
    confirm,
    archive_dir: archiveDir,
  })
}

export function sessionsSteer(input: {
  session_key: string
  payload: string
  target_turn_id?: string
  target_generation?: number
}) {
  const { session_key, ...body } = input
  return apiAuth<{
    steer_id: string
    status: string
    reason: string
    turn_id: string | null
    generation: number | null
  }>('/api/v1/sessions.steer', { method: 'POST', params: { session_key }, body })
}

// ---- 对话提交（tui）----

export function tuiInput(input: { client_submission_id: string; session_key: string; content: string }) {
  return apiWrite<{ status: string; reason?: string }>('/api/v1/tui.input', input)
}

export function tuiSubmissionsGet(clientSubmissionId: string) {
  return api<{ status: string; reason?: string }>('/api/v1/tui.submissions.get', {
    params: { client_submission_id: clientSubmissionId },
  })
}

export function sessionsEnsure(input: { session_key: string }) {
  return apiWrite<Record<string, unknown>>('/api/v1/sessions.ensure', input)
}

// ---- fork / join ----

export function fork(input: Record<string, unknown>) {
  return apiWrite<{ result: Record<string, unknown> }>('/api/v1/fork', input)
}

export function join(input: Record<string, unknown>) {
  return apiWrite<{ result: Record<string, unknown> }>('/api/v1/join', input)
}

// ---- approvals ----

export function approvalsPending() {
  return api<ApprovalsPendingPayload>('/api/v1/approvals.pending')
}

export function approvalsApprove(id: string, by = 'operator') {
  return apiWrite<{ id: string; decision: string }>('/api/v1/approvals.approve', { id, by })
}

export function approvalsDeny(id: string, by = 'operator') {
  return apiWrite<{ id: string; decision: string }>('/api/v1/approvals.deny', { id, by })
}

// ---- today / commitments ----

export function todayView(owner = 'user', capacity = 1) {
  return apiAuth<TodayViewPayload>('/api/v1/today.view', { params: { owner, capacity } })
}

export function todayDayend(input: {
  id: string
  op: 'complete' | 'reschedule' | 'narrow' | 'to_inbox'
  new_planned_at?: string
  completion_condition?: string
}) {
  const body: Record<string, unknown> = { id: input.id, op: input.op }
  if (input.new_planned_at) body.new_planned_at = input.new_planned_at
  if (input.completion_condition) body.completion_condition = input.completion_condition
  return apiWrite<Record<string, unknown>>('/api/v1/today.dayend', body)
}

export function commitmentsList(params?: Record<string, string | number>) {
  return apiAuth<{ commitments: Array<Record<string, unknown>> }>('/api/v1/commitments.list', { params })
}

export function remindersList() {
  return apiAuth<RemindersListPayload>('/api/v1/reminders.list')
}

// 管理台是跨账户查看者：显式授权 details 档集合透出详情；busy_only 集合仍只给
// 通用标签与时段（PrivacyView fail-closed，不改集合档位）。
export function externalObjectsList() {
  return apiAuth<ExternalObjectsListPayload>('/api/v1/external.objects.list', {
    params: { allow_cross_account_details: true },
  })
}

// 连接器清单（配置内每条 + 镜像库集合通道 + provider 验证标注）
export function externalCollectionsList() {
  return apiAuth<ExternalCollectionsListPayload>('/api/v1/external.collections.list')
}

export function externalFailuresList() {
  return apiAuth<ExternalFailuresListPayload>('/api/v1/external.failures.list')
}

export interface ExternalConnectorTarget {
  provider: string
  account_id: string
  collection_id: string
}

// 停用连接器：projection_policy 必须显式二选一（keep 保留投影 / cleanup 清理），
// 缺省或非法服务端 fail-closed 拒；不删本地承诺、历史与原文快照。
export function externalConnectorsDisable(input: ExternalConnectorTarget & { projection_policy: 'keep' | 'cleanup' }) {
  return apiWrite<{ deactivated: unknown }>('/api/v1/external.connectors.disable', input)
}

export function externalCollectionsRestore(input: ExternalConnectorTarget) {
  return apiWrite<{ restored: unknown }>('/api/v1/external.collections.restore', input)
}

// 手动唤醒同步驱动：异步受理（202），请求不阻塞等网络；409 = 驱动未运行
export function externalSyncTrigger() {
  return apiWrite<{ triggered: boolean }>('/api/v1/external.sync.trigger', {})
}

// ---- workflows / runs ----

export function workflowsList() {
  return api<WorkflowsListPayload>('/api/v1/workflows.list')
}

// 编辑回填：读当前 DSL 源文全文（revision 与 list 一致，同文件内容 sha256）。
export function workflowsGet(id: string) {
  return api<WorkflowsGetPayload>('/api/v1/workflows.get', { params: { id } })
}

export function workflowsCreate(source: string) {
  return apiWrite<Record<string, unknown>>('/api/v1/workflows.create', { source })
}

export function workflowsUpdate(id: string, source: string, ifRevision?: string) {
  const body: Record<string, unknown> = { id, source }
  if (ifRevision) body.if_revision = ifRevision
  return apiWrite<Record<string, unknown>>('/api/v1/workflows.update', body)
}

export function workflowsDelete(id: string) {
  return apiWrite<Record<string, unknown>>('/api/v1/workflows.delete', { id })
}

export function workflowsEnable(id: string, enabled: boolean) {
  return apiWrite<Record<string, unknown>>('/api/v1/workflows.enable', { id, enabled })
}

// 手动立即运行：缺省一次性 event_id（一次调用一次新 run）；显式传 eventId
// 经引擎 intent 幂等去重（重复调用不重跑，回执 status=exists）。
export function workflowsRun(id: string, eventId?: string) {
  const body: Record<string, unknown> = { id, operator: 'web-operator' }
  if (eventId) body.event_id = eventId
  return apiWrite<WorkflowsRunPayload>('/api/v1/workflows.run', body)
}

export function runsList(state: string) {
  return apiAuth<RunsListPayload>('/api/v1/runs.list', { params: { state } })
}

export function runsGet(runId: string) {
  return apiAuth<RunsGetPayload>('/api/v1/runs.get', { params: { run_id: runId } })
}

export function runsCancel(runId: string, force = false) {
  return apiWrite<Record<string, unknown>>('/api/v1/runs.cancel', { run_id: runId, force })
}

export function runsReplay(runId: string, operator = 'web-operator') {
  return apiWrite<Record<string, unknown>>('/api/v1/runs.replay', { run_id: runId, operator })
}

// ---- 能力面 ----

export function toolsList(agent?: string) {
  const params: Record<string, string> = {}
  if (agent) params.agent = agent
  return api<ToolsListPayload>('/api/v1/tools.list', { params })
}

export function skillsList() {
  return api<SkillsListPayload>('/api/v1/skills.list')
}

export function skillsView(name: string) {
  return api<SkillViewPayload>('/api/v1/skills.view', { params: { name } })
}

export function pluginsList() {
  return api<PluginsListPayload>('/api/v1/plugins.list')
}

export function pluginsGet(id: string) {
  return api<PluginsListPayload['plugins'][number]>('/api/v1/plugins.get', { params: { id } })
}

export function pluginAction(command: string, id: string, extra?: Record<string, unknown>) {
  return apiWrite<Record<string, unknown>>(`/api/v1/plugins.${command}`, { id, ...extra })
}

// ---- providers / models ----

export function providersList() {
  return api<ProvidersListPayload>('/api/v1/providers.list')
}

export function providersGet(name: string) {
  return api<ProvidersListPayload['providers'][number]>('/api/v1/providers.get', { params: { name } })
}

export function modelsList(provider: string) {
  return apiWrite<ModelsListPayload>('/api/v1/models.list', { provider })
}

export function modelsRefresh(provider: string) {
  return apiWrite<ModelsListPayload>('/api/v1/models.refresh', { provider })
}

// 后端 model_params 读的是 name（provider 名）+ model；键名用 provider 会 400 "name is required"。
export function modelsAdd(provider: string, model: string) {
  return apiWrite<Record<string, unknown>>('/api/v1/models.add', { name: provider, model })
}

export function modelsRemove(provider: string, model: string) {
  return apiWrite<Record<string, unknown>>('/api/v1/models.remove', { name: provider, model })
}

export function modelsEnable(provider: string, model: string) {
  return apiWrite<Record<string, unknown>>('/api/v1/models.enable', { name: provider, model })
}

export function providersCreate(body: Record<string, unknown>) {
  return apiWrite<Record<string, unknown>>('/api/v1/providers.create', body)
}

export function providersDelete(name: string) {
  return apiWrite<Record<string, unknown>>('/api/v1/providers.delete', { name })
}

export function bindingsList() {
  return apiAuth<{ bindings: Array<{ index: number; channel: string; account: string; peer: string; agent: string }> }>(
    '/api/v1/bindings.list',
  )
}

export function bindingsCreate(body: { channel: string; account?: string; agent: string; peer?: string }) {
  return apiWrite<Record<string, unknown>>('/api/v1/bindings.create', body)
}

export function bindingsRemove(body: { channel: string; account?: string; agent: string }) {
  return apiWrite<Record<string, unknown>>('/api/v1/bindings.remove', body)
}

// ---- 平台面 ----

export function accountsList() {
  return apiAuth<AccountsListPayload>('/api/v1/accounts.list')
}

// 单账号事实面板（只读）：配置层字段 + 注册表健康；凭据只给引用名，值在 vault。
export interface AccountDetail {
  channel: string
  account_id: string
  address?: string | null
  bound: boolean
  health: string
  last_event_at?: string | null
  platform?: string | null
  receive?: string | null
  smtp_host?: string | null
  smtp_port?: number | null
  smtp_tls?: string | null
  bot_username?: string | null
  api_base_url?: string | null
  credential_refs: string[]
}

export function accountsGet(channel: string, accountId: string) {
  return apiAuth<AccountDetail>('/api/v1/accounts.get', { params: { channel, account_id: accountId } })
}

export function channelsProbe(channel?: string, accountId?: string) {
  const params: Record<string, string> = {}
  if (channel) params.channel = channel
  if (accountId) params.account_id = accountId
  return apiAuth<Record<string, unknown>>('/api/v1/channels.probe', { params })
}

export function accountAction(
  command: 'disable' | 'enable' | 'rotate-credential',
  body: Record<string, unknown>,
) {
  return apiWrite<Record<string, unknown>>(`/api/v1/accounts.${command}`, body)
}

// 渠道账号创建（Q4，accounts-admin-write.md §4.2）：不接凭据——账号落盘后
// health 报 missing，凭据经 accounts.rotate-credential 补齐后随重建启动。
export function accountsCreate(input: {
  channel: string
  account_id: string
  platform?: string
  bot_token?: string
  bot_username?: string
  api_base_url?: string
}) {
  return apiWrite<{ channel: string; account_id: string; health: string; applied: boolean; degraded?: string[] }>(
    '/api/v1/accounts.create',
    input,
  )
}

export function metricsSnapshot(sessionKey: string) {
  return api<Record<string, unknown>>('/api/v1/llm.metrics.snapshot', {
    params: { session_key: sessionKey },
  })
}

export function metricsScheduling() {
  return apiAuth<Record<string, unknown>>('/api/v1/metrics.scheduling')
}

export interface SessionQueueGetPayload {
  session_key: string
  batches: Array<{ batch_id: string; status: string; seal_reason: string | null }>
  in_flight: string | null
  pending_load: unknown
}

// 会话队列概览（token 闸后）：in_flight 为当前运行中 batch_id（无则 null），用于在途状态权威对账
export function sessionsQueueGet(sessionKey: string) {
  return apiAuth<SessionQueueGetPayload>('/api/v1/sessions.queue.get', {
    params: { session_key: sessionKey },
  })
}

export function schedulingConfigGet() {
  return apiAuth<Record<string, unknown>>('/api/v1/config.scheduling.get')
}

export function projectionsList(params?: Record<string, string | number>) {
  return apiAuth<{ projections?: unknown[] }>('/api/v1/projections.list', { params })
}

export function projectionsRevoke(body: Record<string, unknown>) {
  return apiWrite<Record<string, unknown>>('/api/v1/projections.revoke', body)
}

export function configReload() {
  return apiWrite<Record<string, unknown>>('/api/v1/config.reload', {})
}

// ---- onboarding（Web 扫码接线，主仓 #867）----

export interface OnboardingBeginInput {
  channel: string
  account_id: string
  agent_id?: string
}

// begin 载荷：device_code 与凭据驻网关内存，web 只见 URL、01 矩阵与间隔。
export interface OnboardingBeginPayload {
  attempt_id: string
  channel: string
  platform: string
  verification_url: string
  qr_matrix: string[]
  interval: number
  expires_in: number
}

// poll 载荷：waiting|slow_down 为在途态；verification_required 等待
// onboarding.verify 提交验证码（会话未收）；其余为终态（authorized 时后端已
// 同步落地并回五态回执 + reload 三态 + restart_required/degraded）。
export interface OnboardingPollPayload {
  status:
    | 'waiting'
    | 'slow_down'
    | 'verification_required'
    | 'polling'
    | 'denied'
    | 'expired'
    | 'failed'
    | 'accepted'
    | 'unverified'
    | 'duplicate'
    | 'rejected'
    | 'cancelled'
  attempt_id: string
  interval?: number
  message?: string
  notes?: string[]
  ok?: boolean
  retryable?: boolean
  channel?: string
  account_id?: string
  verify_max?: number
  verify_window?: number
  verify_failure?: number
  reload?: 'applied' | 'failed' | 'skipped'
  reload_errors?: string[]
  restart_required?: string[]
  degraded?: string[]
}

export function onboardingBegin(input: OnboardingBeginInput) {
  return apiWrite<OnboardingBeginPayload>('/api/v1/onboarding.begin', input)
}

export function onboardingPoll(attemptId: string) {
  return apiWrite<OnboardingPollPayload>('/api/v1/onboarding.poll', { attempt_id: attemptId })
}

export function onboardingCancel(attemptId: string) {
  return apiWrite<OnboardingPollPayload>('/api/v1/onboarding.cancel', { attempt_id: attemptId })
}

// 验证码只在单次请求体流转：不落 localStorage、不进 URL、提交后立即清空输入框。
export function onboardingVerify(attemptId: string, code: string) {
  return apiWrite<OnboardingPollPayload>('/api/v1/onboarding.verify', { attempt_id: attemptId, code })
}

// ---- 记忆（M11.3-WP5 memory.* + memory.entries.list；均 token 闸后）----

export function memoryList(agentId: string) {
  return apiAuth<MemoryListPayload>('/api/v1/memory.list', {
    params: { agent_id: agentId },
  })
}

export function memoryRead(input: { agent_id: string; layer: string; date?: string }) {
  return apiAuth<MemoryReadPayload>('/api/v1/memory.read', {
    params: {
      agent_id: input.agent_id,
      layer: input.layer,
      ...(input.date ? { date: input.date } : {}),
    },
  })
}

export function memoryStatus(agentId: string) {
  return apiAuth<MemoryStatusPayload>('/api/v1/memory.status', {
    params: { agent_id: agentId },
  })
}

export function memoryEntriesList(input: {
  agent_id: string
  query?: string
  kind?: string
  limit?: number
  offset?: number
}) {
  const params: Record<string, string | number> = { agent_id: input.agent_id }
  if (input.query) params.query = input.query
  if (input.kind) params.kind = input.kind
  if (input.limit !== undefined) params.limit = input.limit
  if (input.offset !== undefined) params.offset = input.offset
  return apiAuth<MemoryEntriesListPayload>('/api/v1/memory.entries.list', { params })
}

// ---- MCP Client 只读管理面（M12-WP3 #1018）----
// 仅 GET admin HTTP；token 闸后；不直连 IPC/SQLite/MCP server；无写命令。

export function mcpServersList() {
  return apiAuth<McpServersListPayload>('/api/v1/mcp.servers.list')
}

export function mcpServerGet(serverId: string) {
  return apiAuth<McpServerGetPayload>(
    '/api/v1/mcp.servers.get',
    { params: { server_id: serverId } },
  )
}

export function mcpBridgeToolsList(serverId?: string) {
  return apiAuth<McpBridgeToolsListPayload>(
    '/api/v1/mcp.bridge.tools.list',
    serverId ? { params: { server_id: serverId } } : {},
  )
}
