// 各命令响应形状的类型定义（与 src/admin/service/*.cr 的 JSON 载荷一一对应）。
// 未暴露字段显式 null（契约 §4.3）：前端区分「没有」与「未暴露」，不当空值吞掉。

export interface AgentEntry {
  id: string
  display_name: string | null
  model: string
  category: string | null
  tags: string[]
  avatar: string | null
  avatar_kind: 'emoji' | 'url' | null
  // 工具白名单（2026-12-20 agents.update 放开 tools 块同步）：null = 未设置
  // （缺省全集），{allow} = 已设置；空数组是合法的「空集」。
  tools: { allow: string[] } | null
  persona: null
  skills: null
}

export interface AgentsListPayload {
  agents: AgentEntry[]
}

// 外部渠道会话的来源投影（M11-WP3 #929，契约 09 §sessions.list）：
// 非外部会话（internal / hooks / subagent / fork / collaboration）为 null。
export interface SessionSource {
  channel_type: string
  account_id: string
  account_name: string
  conversation_type: string
  conversation_id: string
  thread_id: string | null
  title: string | null
}

// 最近一条转录的预览：空历史会话为 null。
export interface SessionLastMessage {
  preview: string
  sender_id: string | null
  at: string
}

export interface SessionEntry {
  session_key: string
  agent_id: string
  kind: string
  status: string
  last_active_at: string
  archived_path: string | null
  // kind='fork_child' 的会话所属 fork；其余 kind 与「只有转录的隐式行」显式 null
  fork_id: string | null
  // 以下两项是 #929 之后的管理面字段；旧网关不返回时为 undefined，渲染方须回退会话键。
  source?: SessionSource | null
  last_message?: SessionLastMessage | null
}

export interface SessionsListPayload {
  sessions: string[]
  entries: SessionEntry[]
}

export interface TranscriptEntry {
  cursor: number
  created_at: string
  role: string
  content: string
}

export interface SessionsReadPayload {
  // 服务层把每条转录 to_json 后包成字符串（src/admin/service/sessions.cr），
  // HTTP 载荷里 entries 是 JSON 字符串数组；前端做二次解析。
  entries: (TranscriptEntry | string)[]
  has_more: boolean
  next_cursor?: number
}

export interface ApprovalItem {
  id: string
  tool: string
  args: string
  run_id: string
  deadline: string
  deny_only: boolean
}

export interface ApprovalsPendingPayload {
  pending: ApprovalItem[]
}

export interface TodayRow {
  id: string
  outcome: string
  state: string
  due_at: string
  [key: string]: unknown
}

export interface TodayViewPayload {
  current: TodayRow[]
  next_fixed: TodayRow | null
  tasks: TodayRow[]
  projections: { commitment_id: string; planned_window: string; actual: string }[]
  work_sessions: { commitment_id: string; planned_window: string; actual: string }[]
  inbox: TodayRow[]
  risks: unknown[]
  external_failures: unknown
  external_provider_verification: unknown
}

export interface WorkflowTrigger {
  type: string
  schedule: string | null
  source: string | null
}

export interface WorkflowEntry {
  id: string
  description: string
  enabled: boolean
  trigger: WorkflowTrigger
  actions_count: number
  revision: string | null
  /** 执行身份（DSL agent 字段，#740 视图暂未暴露）：缺省 main；后端暴露后自动生效 */
  agent?: string | null
}

export interface WorkflowsListPayload {
  workflows: WorkflowEntry[]
  directory: { loaded: string[]; skipped: { file: string; reason: string }[] }
}

export interface WorkflowsGetPayload {
  id: string
  source: string
  revision: string
}

/** workflows.run 回执：started=新 run；exists=同 event_id 已有 run（幂等去重） */
export interface WorkflowsRunPayload {
  run_id: string
  event_id: string
  status: 'started' | 'exists'
}

export interface RunEntry {
  [key: string]: unknown
  run_id?: string
  id?: string
  // 服务端字段名是 status（RunsView），不是 state：unfinished 段为 intents 的
  // pending/dispatched，terminal/all 段为 tasks 的 running/done/failed/… 。
  status?: string
  updated_at?: string
  // 关联投影：run_id 解析出的工作流与触发事件、tasks.payload 里的归属会话。
  // 旧 run 或非 run: 形状的历史 id 显式 null。
  workflow?: string | null
  trigger_event_id?: string | null
  session?: string | null
}

export interface RunsListPayload {
  runs: RunEntry[]
}

/** runs.get 的 fork 成员：status 在成员未落任务行时显式 null */
export interface RunForkMember {
  task_id: string
  status: string | null
  session_key: string
}

/** runs.get 的 fork 谱系（expectations.parent_task_id = run_id） */
export interface RunFork {
  fork_id: string
  status: string
  mode: string
  deadline: string
  settled_count: number
  result: string | null
  parent_session: string
  members: RunForkMember[]
}

/** runs.get：概要 + 关联投影 + 账本事件（events 每项是服务端序列化的 JSON 字符串） */
export interface RunsGetPayload {
  run_id: string
  intent: string
  task_status: string
  workflow: string | null
  trigger_event_id: string | null
  session: string | null
  replay_of: string | null
  attempt: number | null
  forks: RunFork[]
  events: string[]
  event_count: number
}

export interface ToolEntry {
  name: string
  description: string
  source: string
  side_effect: string
  risk: string
  included: boolean
  excluded_by?: string
}

export interface ToolsListPayload {
  agent: string
  allow: { raw: string[]; normalized: string | string[] }
  tools: ToolEntry[]
  excluded: { name: string; source: string; reason: string }[]
}

export interface SkillUsage {
  count: number
  last_activity: string | null
}

export interface SkillEntry {
  name: string
  description: string
  role: string | null
  path: string
  locked: boolean
  usage: SkillUsage
  stale: boolean
}

export interface SkillsListPayload {
  skills: SkillEntry[]
  usage_available: boolean
}

export interface SkillViewPayload {
  name: string
  body: string
  front_matter: Record<string, unknown>
  role: string | null
  path: string
  locked: boolean
}

export interface PluginEntry {
  id: string
  versions: string[]
  active: string | null
  enabled: boolean
  approved_capabilities: string[]
  version_details?: {
    version: string
    api_version: string | null
    capabilities: string[] | null
    hooks: string[] | null
    entry: string | null
    sha256: string | null
  }[]
}

export interface PluginsListPayload {
  plugins: PluginEntry[]
}

export interface ProviderEntry {
  name: string
  protocol: string
  base_url: string | null
  base_url_source: string
  allow_insecure_http: boolean
  api_key: { status: 'configured' | 'missing' }
}

export interface ProvidersListPayload {
  providers: ProviderEntry[]
}

export interface ModelEntry {
  id: string
  owned_by: string | null
  /** 启停滑块口径：false=已禁用（hidden_models 隐藏中），缺省视为启用 */
  enabled?: boolean
}

export interface ModelsListPayload {
  provider: string
  base_url: string
  fetched_at: string
  cached: boolean
  models: ModelEntry[]
}

export interface AccountEntry {
  channel: string
  account_id: string
  health: string
  /** 展示用身份地址（email 收发地址）；无统一地址形态的渠道为 null/缺失 */
  address?: string | null
  [key: string]: unknown
}

export interface AccountsListPayload {
  accounts: AccountEntry[]
}

export interface ProjectionEntry {
  [key: string]: unknown
}

export interface MetricsSnapshotPayload {
  [key: string]: unknown
}

export interface SubmissionRecord {
  clientSubmissionId: string
  sessionKey: string
  content: string
  status: string
  reason: string | null
}

export interface CommitmentRow {
  [key: string]: unknown
  id?: string
  outcome?: string
  state?: string
  planned_at?: string
  owner?: string
  due_at?: string | null
  /** 墙钟兜底（与 due_at 在 DB CHECK 下互斥；成对出现才有效） */
  due_wall?: string | null
  due_tz?: string | null
  next_wake_at?: string | null
}

// 提醒意图行（reminders.list；channel_notices 见 commitment_admin.cr ADMISSION_NOTICE）
export interface ReminderEntry {
  id: string
  commitment_id: string
  why: string
  escalate_budget: number
  due_at: string | null
  state: string
  created_at: string
}

export interface RemindersListPayload {
  reminders: ReminderEntry[]
  channel_notices?: string[]
}

// 外部镜像对象六元可观测视图（PrivacyView.list_objects）：标题/位置/摘录已按
// 集合 privacy_profile 裁切——busy_only 时 title/location/description_excerpt 为 null
export interface ExternalObjectEntry {
  source: string
  writer: string
  access: string
  sync_direction: string
  privacy_profile: string
  last_reconcile_status: string
  last_reconciled_at: string | null
  provider: string
  account_id: string
  collection_id: string
  resource_id: string
  original_recurrence_key: string
  kind: string
  busy: boolean | null
  all_day: boolean
  start_at: string | null
  end_at: string | null
  wall_start: string | null
  wall_end: string | null
  todo_state: string | null
  label: string
  title: string | null
  location: string | null
  description_excerpt: string | null
  resource_href: string | null
}

export interface ExternalObjectsListPayload {
  objects: ExternalObjectEntry[]
}

// ---- 外部日历连接器（calendar.connectors 配置面 + 同步驱动，主仓契约 §9.13）----
// 集合通道行：游标值（Graph deltaLink 等可带凭据）与 watch 订阅 id 服务端不出管理面，
// 只有有无（has_cursor）与种类（cursor_kind）。
export interface ExternalCollectionEntry {
  provider: string
  account_id: string
  collection_id: string
  name: string | null
  collection_type: string
  access: string
  delta_mode: string
  privacy_profile: string
  enabled: boolean
  last_reconcile_status: string | null
  last_reconciled_at: string | null
  has_cursor: boolean
  cursor_kind: string | null
  auth_blocked: boolean
  auth_failed_count: number
  last_auth_error: string | null
  next_auth_probe_at: string | null
}

// 连接器状态：配置里每条一项；未能装配的（缺凭据 / 已停用）status = not_assembled，
// errors 首项即原因（只含 vault 键路径，不含秘密）。
export interface ExternalConnectorStatus {
  provider: string
  account: string
  status: string
  started_at: string | null
  finished_at: string | null
  collections: number
  upserted: number
  deleted: number
  errors: string[]
}

export interface ProviderVerification {
  provider: string
  status: string
  label: string
}

export interface ExternalCollectionsListPayload {
  collections: ExternalCollectionEntry[]
  connectors: ExternalConnectorStatus[]
  provider_verification: ProviderVerification[]
}

// 四失败态 + revoked（PrivacyView.failure_summary）：不掩盖局部失败，逐集合一条
export interface ExternalFailureEntry {
  status: string
  source: string
  provider: string
  account_id: string
  collection_id: string
  last_reconciled_at: string | null
  affected_link_count: number
  severity: string
  fail_closed: boolean
  message: string
}

export interface ExternalFailuresListPayload {
  failures: {
    stale: ExternalFailureEntry[]
    conflicted: ExternalFailureEntry[]
    partial_failure: ExternalFailureEntry[]
    unknown: ExternalFailureEntry[]
    revoked: ExternalFailureEntry[]
  }
  provider_verification: ProviderVerification[]
}

// ---- 记忆（M11.3-WP5 memory.* 五层文件 + memory.entries.list 索引条目）----

export interface MemoryLayerMeta {
  exists: boolean
  bytes: number
  lines: number
  mtime: string | null
  // note 层汇总附加字段；其余层无
  count?: number
}

export interface MemoryNoteMeta {
  date: string
  exists: boolean
  bytes: number
  lines: number
  mtime: string | null
}

export interface MemoryListPayload {
  agent_id: string
  layers: Record<string, MemoryLayerMeta>
  notes: MemoryNoteMeta[]
}

export interface MemoryReadPayload {
  agent_id: string
  layer: string
  date: string | null
  exists: boolean
  bytes: number
  sha256: string
  content: string
}

export interface MemoryStatusPayload {
  agent_id: string
  inject: { enabled: boolean; soul: number; memory: number; user: number }
  consolidate: { enabled: boolean; window: number; idle_after_seconds: number }
  history: { max_lines: number; entry_chars: number }
  consolidation: {
    cursor: number | null
    last_at: string | null
    blocked_after: number | null
    inflight: boolean
    last_result: Record<string, unknown> | null
  }
  indexed_notes: number
}

export interface MemoryEntry {
  kind: string
  key: string
  body: string
}

export interface MemoryEntriesListPayload {
  agent_id: string
  query: string | null
  kind: string | null
  limit: number
  offset: number
  total: number
  truncated: boolean
  entries: MemoryEntry[]
}

// ---- MCP Client 只读管理面（M12-WP3 #1018；主仓契约 §8.1，2026-12-25）----
// 所有字段只读；缺失字段显式 null，前端不得把 null/缺失写成 0 或 healthy。
// config 仅安全白名单摘要（不含 env / URL / token_ref / client_id / 命令）。

export interface McpAuthSummary {
  configured: boolean
  mode: string
  scopes: string[]
}

export interface McpConfigSummary {
  transport: string
  enabled: boolean
  tool_policy: string
  timeout_ms: number
  max_concurrent_calls: number
  max_response_bytes: number
  idle_timeout_ms: number | null
  auth: McpAuthSummary | null
}

export interface McpServerEntry {
  server_id: string
  transport: string
  enabled: boolean
  state: string
  protocol_version: string | null
  latency_ms: number | null
  last_error: string | null
  tool_count: number
  resource_count: number
  template_count: number
  prompt_count: number
  generation: number
  reconnect_attempts: number
  discovery_errors: string[]
}

export interface McpServersListPayload {
  generation: number
  servers: McpServerEntry[]
}

export interface McpServerGetPayload extends McpServerEntry {
  config: McpConfigSummary | null
}

export interface McpSchemaSummary {
  type: string | null
  properties: string[] | null
  required: string[] | null
  property_count: number | null
  bytes: number | null
  digest: string | null
}

export interface McpBridgeToolEntry {
  name: string
  server_id: string | null
  remote_name: string | null
  kind: 'remote' | 'generic' | string
  source: string
  risk: string | null
  replay: string | null
  side_effect: string | null
  approval_required: boolean | null
  approval_policy: string | null
  schema_summary: McpSchemaSummary | null
  visible: boolean | null
  excluded_reason: string | null
}

export interface McpBridgeToolsListPayload {
  generation: number
  tools: McpBridgeToolEntry[]
}
