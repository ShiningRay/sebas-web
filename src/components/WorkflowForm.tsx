// 工作流表单编辑器：把 DSL 的常用面（id / description / enabled / trigger /
// actions / agent）结构化成表单，其余未知顶层键（batch / recovery 等）原样
// 保留透传，保存时仍由父组件走 workflows.update 的 DSL 全文替换——表单只是
// 源文的另一个视图，不改变写命令契约（#899 的写后对账另案）。
// 已知取舍：源文里的注释与键序不保真（YAML dump 重建）；解析失败时父组件
// 应回退源文模式（onParseError）。
import { useEffect, useRef, useState } from 'react'
import { parse, stringify } from 'yaml'
import { useTranslation } from 'react-i18next'
import { Btn } from './ui'

// 与 src/orchestration/dsl/dsl.cr 的 KNOWN_TOOLS 同源；plugin.* 前缀工具白名单
// 外自由填写，校验以服务端为准（validate_actions）。
export const KNOWN_TOOLS = [
  'message.send',
  'memory.search',
  'memory.save',
  'session.read',
  'fork',
  'join',
] as const

const TRIGGER_TYPES = ['cron', 'event', 'webhook', 'account'] as const
type TriggerType = (typeof TRIGGER_TYPES)[number]
type ReplayKind = '' | 'safe' | 'effectful'
type ApprovalKind = '' | 'manual' | 'smart' | 'off'

// dsl.cr 解析层认识的顶层键：之外的一律透传保留
const KNOWN_TOP_KEYS = ['id', 'description', 'trigger', 'actions', 'enabled', 'agent']

interface FormAction {
  key: number
  id: string
  tool: string
  argsText: string
  idempotencyKey: string
  replay: ReplayKind
  approvalMode: ApprovalKind
  approvalTimeout: string
}

interface FormDoc {
  id: string
  description: string
  enabled: boolean
  triggerType: TriggerType
  schedule: string
  triggerSource: string
  agent: string
  actions: FormAction[]
}

interface ParseOk {
  ok: true
  doc: FormDoc
  preserved: Record<string, unknown>
}

interface ParseFail {
  ok: false
  error: string
}

let actionKeySeq = 0
function nextActionKey(): number {
  actionKeySeq += 1
  return actionKeySeq
}

function blankAction(): FormAction {
  return {
    key: nextActionKey(),
    id: '',
    tool: '',
    argsText: '{}',
    idempotencyKey: '',
    replay: '',
    approvalMode: '',
    approvalTimeout: '',
  }
}

function defaultDoc(): FormDoc {
  return {
    id: '',
    description: '',
    enabled: true,
    triggerType: 'cron',
    schedule: '',
    triggerSource: '',
    agent: '',
    actions: [blankAction()],
  }
}

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

function parseSource(source: string): ParseOk | ParseFail {
  const trimmed = source.trim()
  if (trimmed === '') return { ok: true, doc: defaultDoc(), preserved: {} }
  let raw: unknown
  try {
    raw = parse(trimmed)
  } catch (ex) {
    return { ok: false, error: String((ex as Error)?.message ?? ex) }
  }
  if (raw === null || raw === undefined) return { ok: true, doc: defaultDoc(), preserved: {} }
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'DSL 根节点必须是键值映射' }
  }
  const root = raw as Record<string, unknown>
  const trigger = asRecord(root.trigger)
  const triggerType = TRIGGER_TYPES.includes(trigger.type as TriggerType)
    ? (trigger.type as TriggerType)
    : 'cron'
  const actionsRaw = Array.isArray(root.actions) ? root.actions : []
  const preserved: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(root)) {
    if (!KNOWN_TOP_KEYS.includes(key)) preserved[key] = value
  }
  const doc: FormDoc = {
    id: typeof root.id === 'string' ? root.id : '',
    description: typeof root.description === 'string' ? root.description : '',
    enabled: root.enabled === undefined ? true : root.enabled === true,
    triggerType,
    schedule: typeof trigger.schedule === 'string' ? trigger.schedule : '',
    triggerSource: typeof trigger.source === 'string' ? trigger.source : '',
    agent: typeof root.agent === 'string' ? root.agent : '',
    actions: actionsRaw.length
      ? actionsRaw.map((entry) => {
          const a = asRecord(entry)
          const approval = asRecord(a.approval)
          const args = a.args === undefined ? {} : a.args
          let argsText = '{}'
          try {
            argsText = JSON.stringify(args, null, 2)
          } catch {
            argsText = '{}'
          }
          return {
            key: nextActionKey(),
            id: typeof a.id === 'string' ? a.id : '',
            tool: typeof a.tool === 'string' ? a.tool : '',
            argsText,
            idempotencyKey: typeof a.idempotency_key === 'string' ? a.idempotency_key : '',
            replay: ['safe', 'effectful'].includes(a.replay as string) ? (a.replay as ReplayKind) : '',
            approvalMode: ['manual', 'smart', 'off'].includes(approval.mode as string)
              ? (approval.mode as ApprovalKind)
              : '',
            approvalTimeout:
              approval.timeout_seconds === undefined ? '' : String(approval.timeout_seconds),
          }
        })
      : [blankAction()],
  }
  return { ok: true, doc, preserved }
}

function actionFromForm(action: FormAction, t: (key: string) => string): Record<string, unknown> | { error: string } {
  if (action.id.trim() === '') return { error: t('动作 id 必填') }
  if (action.tool.trim() === '') return { error: t('动作 tool 必填') }
  let args: unknown = {}
  if (action.argsText.trim() !== '') {
    try {
      args = JSON.parse(action.argsText)
    } catch (ex) {
      return { error: `${t('args 不是合法 JSON')}：${String((ex as Error)?.message ?? ex)}` }
    }
  }
  const out: Record<string, unknown> = { id: action.id.trim(), tool: action.tool.trim(), args }
  if (action.idempotencyKey.trim() !== '') out.idempotency_key = action.idempotencyKey.trim()
  if (action.replay !== '') out.replay = action.replay
  if (action.approvalMode !== '') {
    const approval: Record<string, unknown> = { mode: action.approvalMode }
    const timeout = Number(action.approvalTimeout)
    if (action.approvalTimeout.trim() !== '' && Number.isFinite(timeout)) {
      approval.timeout_seconds = timeout
    }
    out.approval = approval
  }
  return out
}

function serialize(
  doc: FormDoc,
  preserved: Record<string, unknown>,
  t: (key: string) => string,
): { source: string } | { error: string } {
  const id = doc.id.trim()
  if (id === '') return { error: t('workflow id 必填') }
  const ids = new Set<string>()
  const actions: Array<Record<string, unknown>> = []
  for (const action of doc.actions) {
    const built = actionFromForm(action, t)
    if ('error' in built) return { error: String(built.error) }
    if (ids.has((built.id as string).trim())) return { error: `${t('动作 id 重复')}：${built.id}` }
    ids.add(built.id as string)
    actions.push(built)
  }
  const trigger: Record<string, unknown> = { type: doc.triggerType }
  if (doc.triggerType === 'cron') {
    if (doc.schedule.trim() === '') return { error: t('cron 触发器必须填 schedule') }
    trigger.schedule = doc.schedule.trim()
  } else {
    if (doc.triggerSource.trim() === '') return { error: `${doc.triggerType} ${t('触发器必须填 source')}` }
    trigger.source = doc.triggerSource.trim()
  }
  const out: Record<string, unknown> = { ...preserved, id, trigger, actions }
  if (doc.description.trim() !== '') out.description = doc.description.trim()
  if (doc.agent.trim() !== '') out.agent = doc.agent.trim()
  out.enabled = doc.enabled
  return { source: stringify(out, { lineWidth: 0 }) }
}

const inputClass =
  'w-full rounded border border-neutral-700 bg-neutral-950 px-2 py-1 font-mono text-xs text-neutral-100'
const labelClass = 'text-[11px] text-neutral-400'

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className={labelClass}>{label}</span>
      <div className="mt-0.5">{children}</div>
    </label>
  )
}

export function WorkflowForm({
  source,
  onSourceChange,
  onParseError,
  onValidityChange,
  idEditable,
}: {
  source: string
  onSourceChange: (next: string) => void
  onParseError: (message: string) => void
  onValidityChange: (valid: boolean) => void
  idEditable: boolean
}) {
  const { t } = useTranslation()
  const [doc, setDoc] = useState<FormDoc>(defaultDoc)
  const [preserved, setPreserved] = useState<Record<string, unknown>>({})
  const [serializeError, setSerializeError] = useState('')
  // 只响应「外部」source 变化（编辑回填/模式切换）；自己 emit 的串不再回 parse，
  // 否则每个键入都重置表单。lastEmitted 记录自己产出过的串。
  const lastEmitted = useRef<string>('')
  useEffect(() => {
    if (source === lastEmitted.current) return
    const result = parseSource(source)
    if (!result.ok) {
      onParseError(result.error)
      return
    }
    setDoc(result.doc)
    setPreserved(result.preserved)
    lastEmitted.current = source
    onValidityChange(true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source])

  const emit = (nextDoc: FormDoc) => {
    setDoc(nextDoc)
    const result = serialize(nextDoc, preserved, t)
    if ('error' in result) {
      setSerializeError(result.error)
      onValidityChange(false)
      return
    }
    setSerializeError('')
    lastEmitted.current = result.source
    onValidityChange(true)
    onSourceChange(result.source)
  }

  const update = (patch: Partial<FormDoc>) => emit({ ...doc, ...patch })
  const updateAction = (key: number, patch: Partial<FormAction>) =>
    emit({ ...doc, actions: doc.actions.map((a) => (a.key === key ? { ...a, ...patch } : a)) })

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2">
        <Field label={t('工作流 id')}>
          <input
            value={doc.id}
            readOnly={!idEditable}
            onChange={(e) => update({ id: e.target.value })}
            className={idEditable ? inputClass : `${inputClass} opacity-60`}
          />
        </Field>
        <Field label={t('描述')}>
          <input value={doc.description} onChange={(e) => update({ description: e.target.value })} className={inputClass} />
        </Field>
      </div>

      <div className="grid grid-cols-3 gap-2">
        <Field label={t('触发器类型')}>
          <select
            value={doc.triggerType}
            onChange={(e) => update({ triggerType: e.target.value as TriggerType })}
            className={inputClass}
          >
            {TRIGGER_TYPES.map((type) => (
              <option key={type} value={type}>
                {type}
              </option>
            ))}
          </select>
        </Field>
        {doc.triggerType === 'cron' ? (
          <Field label={t('schedule（cron 5 段，UTC 语义）')}>
            <input
              value={doc.schedule}
              placeholder="0 1 * * *"
              onChange={(e) => update({ schedule: e.target.value })}
              className={inputClass}
            />
          </Field>
        ) : (
          <Field label={t('source（webhook 为 /hooks/ 后的路径段）')}>
            <input
              value={doc.triggerSource}
              onChange={(e) => update({ triggerSource: e.target.value })}
              className={inputClass}
            />
          </Field>
        )}
        <Field label={t('启用')}>
          <select
            value={doc.enabled ? 'yes' : 'no'}
            onChange={(e) => update({ enabled: e.target.value === 'yes' })}
            className={inputClass}
          >
            <option value="yes">{t('启用')}</option>
            <option value="no">{t('停用')}</option>
          </select>
        </Field>
      </div>

      <div>
        <div className="flex items-center justify-between">
          <span className={labelClass}>{t('动作（按顺序执行）')}</span>
          <Btn tone="ghost" onClick={() => emit({ ...doc, actions: [...doc.actions, blankAction()] })}>
            {t('添加动作')}
          </Btn>
        </div>
        <div className="mt-1 space-y-2">
          {doc.actions.map((action, index) => {
            let argsError = ''
            if (action.argsText.trim() !== '') {
              try {
                JSON.parse(action.argsText)
              } catch (ex) {
                argsError = String((ex as Error)?.message ?? ex)
              }
            }
            return (
              <div key={action.key} className="rounded border border-neutral-800 px-2 py-1.5">
                <div className="flex items-center gap-2">
                  <span className="text-[11px] text-neutral-500">#{index + 1}</span>
                  <input
                    value={action.id}
                    placeholder="id"
                    onChange={(e) => updateAction(action.key, { id: e.target.value })}
                    className={`${inputClass} w-28`}
                  />
                  <input
                    value={action.tool}
                    placeholder="tool"
                    list="workflow-known-tools"
                    onChange={(e) => updateAction(action.key, { tool: e.target.value })}
                    className={`${inputClass} w-44`}
                  />
                  <datalist id="workflow-known-tools">
                    {KNOWN_TOOLS.map((tool) => (
                      <option key={tool} value={tool} />
                    ))}
                  </datalist>
                  <input
                    value={action.idempotencyKey}
                    placeholder={t('幂等键（message.send 必填）')}
                    onChange={(e) => updateAction(action.key, { idempotencyKey: e.target.value })}
                    className={`${inputClass} flex-1`}
                  />
                  <select
                    value={action.replay}
                    onChange={(e) => updateAction(action.key, { replay: e.target.value as ReplayKind })}
                    className={`${inputClass} w-24`}
                    title={t('重放语义')}
                  >
                    <option value="">{t('replay：默认')}</option>
                    <option value="safe">safe</option>
                    <option value="effectful">effectful</option>
                  </select>
                  <select
                    value={action.approvalMode}
                    onChange={(e) => updateAction(action.key, { approvalMode: e.target.value as ApprovalKind })}
                    className={`${inputClass} w-24`}
                    title={t('审批模式')}
                  >
                    <option value="">{t('审批：默认')}</option>
                    <option value="manual">manual</option>
                    <option value="smart">smart</option>
                    <option value="off">off</option>
                  </select>
                  {action.approvalMode !== '' && (
                    <input
                      value={action.approvalTimeout}
                      placeholder={t('审批秒数')}
                      onChange={(e) => updateAction(action.key, { approvalTimeout: e.target.value })}
                      className={`${inputClass} w-20`}
                    />
                  )}
                  <Btn
                    tone="ghost"
                    onClick={() => emit({ ...doc, actions: doc.actions.filter((a) => a.key !== action.key) })}
                  >
                    {t('移除')}
                  </Btn>
                </div>
                <textarea
                  value={action.argsText}
                  rows={Math.max(2, action.argsText.split('\n').length)}
                  spellCheck={false}
                  onChange={(e) => updateAction(action.key, { argsText: e.target.value })}
                  className={`${inputClass} mt-1 ${argsError ? 'border-red-700' : ''}`}
                />
                {argsError && <p className="mt-0.5 text-[11px] text-red-400">args JSON：{argsError}</p>}
              </div>
            )
          })}
        </div>
      </div>

      <Field label={t('agent（可选）')}>
        <input value={doc.agent} onChange={(e) => update({ agent: e.target.value })} className={`${inputClass} w-56`} />
      </Field>
      {serializeError && <p className="text-[11px] text-red-400">{serializeError}</p>}
    </div>
  )
}
