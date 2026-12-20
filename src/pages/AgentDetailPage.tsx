// 智能体详情页（/agents/:agentId）：四域 Tab——会话 / 分叉 · 合并 / 审批 / 记忆。
// 归属口径（对齐原型 agent sections）：
// - 会话：sessions.list 原生 agent_id 过滤（后端真实字段）；
// - 分叉：forkBranches 按 child.agent_id === root.agent_id 归组，天然带归属；
// - 审批：条目按 run 维度管理，无 agent 归属口径——Tab 内呈现全局列表并明示；
// - 记忆：受控投影按批次管理，无 agent 归属口径——同上诚实标注。
// Tab 选中态存 URL search（?tab=），对齐原型「?sec=」口径。

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useEffect, useMemo, useState } from 'react'
import type { AgentEntry } from '../api/types'
import { agentsList, agentsUpdate, modelsList, providersList, toolsList } from '../api/commands'
import { AGENT_EDIT_FIELDS, agentPatchOf } from '../lib/semantics'
import { TagInput } from '../components/TagInput'
import { Badge, Btn, ErrorAlert, Loading, Panel, errorText } from '../components/ui'
import { ToolPicker } from '../components/ToolPicker'
import { ApprovalsPage } from './ApprovalsPage'
import { ForksPage } from './ForksPage'
import { MemoryPage } from './MemoryPage'
import { SessionsPage } from './SessionsPage'

const TABS = [
  { key: 'sessions', label: '会话', icon: '💬' },
  { key: 'forks', label: '分身 · 合并', icon: '⑂' },
  { key: 'approvals', label: '审批', icon: '⚑' },
  { key: 'memory', label: '记忆', icon: '▤' },
  { key: 'settings', label: '设置', icon: '⚙️' },
] as const

type TabKey = (typeof TABS)[number]['key']

// 与 AgentsPage 的 Avatar 同形（小副本；两处共用形态，抽共享待三处以上再提）。
function Avatar({ agent }: { agent: AgentEntry }) {
  if (agent.avatar_kind === 'emoji') {
    return <span className="flex h-7 w-7 items-center justify-center rounded-full bg-neutral-800 text-base">{agent.avatar}</span>
  }
  if (agent.avatar_kind === 'url') {
    return (
      <img
        src={String(agent.avatar)}
        alt={`${agent.id} avatar`}
        loading="lazy"
        className="h-7 w-7 rounded-full border border-neutral-700 object-cover"
      />
    )
  }
  return (
    <span className="flex h-7 w-7 items-center justify-center rounded-full bg-neutral-800 text-xs text-neutral-400">
      {(agent.display_name || agent.id || '·').slice(0, 1).toUpperCase()}
    </span>
  )
}

export function AgentDetailPage() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { agentId = '' } = useParams()
  const [searchParams, setSearchParams] = useSearchParams()
  const tabParam = searchParams.get('tab')
  const tab: TabKey = TABS.some((item) => item.key === tabParam) ? (tabParam as TabKey) : 'sessions'

  const agentsQuery = useQuery({ queryKey: ['agents'], queryFn: agentsList, retry: false })
  const providersQuery = useQuery({ queryKey: ['providers'], queryFn: providersList, retry: false })
  const toolsQuery = useQuery({ queryKey: ['tools'], queryFn: () => toolsList(), retry: false })
  const agent = agentsQuery.data?.agents.find((entry) => entry.id === agentId)

  // 设置 Tab：编辑表单（display_name/provider→model 两步/tags/persona_file，
  // agents.update）。model 值形态 = `provider/模型名`（provider/model 两步下拉）
  // 或自定义完整串；表单 hooks 全部置于 early return 之前（hooks 顺序规则）。
  const [form, setForm] = useState({ display_name: '', category: '', tags: '', persona_file: '' })
  // 工具白名单勾选态（ToolPicker）：all = 「全部工具(*)」，selected = 逐项名单。
  const [toolAll, setToolAll] = useState(false)
  const [toolSelected, setToolSelected] = useState<string[]>([])
  const [providerChoice, setProviderChoice] = useState('') // provider 名；'__custom__' = 自定义完整 model
  const [draftModel, setDraftModel] = useState('') // provider 模式下的裸模型名（下拉值或自定义输入）
  const [modelCustomInput, setModelCustomInput] = useState(false) // model 下拉的「自定义…」输入框开关
  const [categoryCustom, setCategoryCustom] = useState(false) // 分类「自定义…」输入框开关
  const [customModel, setCustomModel] = useState('') // 自定义完整 model 串
  const [formError, setFormError] = useState('')
  useEffect(() => {
    if (!agent) return
    setForm({
      display_name: agent.display_name ?? '',
      category: agent.category ?? '',
      tags: (agent.tags ?? []).join(', '),
      persona_file: '', // 后端未暴露（agents.list 无该字段），编辑态空值起步同 AgentsPage 口径
    })
    // null = 未设置（缺省全集）与 ["*"] 生效面相同，统一显示为全选态
    const allow = agent.tools?.allow ?? ['*']
    setToolAll(allow.includes('*'))
    setToolSelected(allow.filter((name) => name !== '*'))
    const slash = agent.model.indexOf('/')
    if (slash > 0) {
      setProviderChoice(agent.model.slice(0, slash))
      setDraftModel(agent.model.slice(slash + 1))
      setCustomModel('')
      setModelCustomInput(false)
    } else {
      // 裸模型名（agents.provider 显式配置形态）：无法拆前缀，进自定义分支
      setProviderChoice('__custom__')
      setCustomModel(agent.model)
      setDraftModel('')
      setModelCustomInput(false)
    }
  }, [agent])

  const saveMutation = useMutation({
    mutationFn: async () => {
      const nextModel =
        providerChoice === '__custom__' ? customModel.trim() : `${providerChoice}/${draftModel.trim()}`
      const built = agentPatchOf(agent ?? { id: agentId } as AgentEntry, {
        agent_id: agentId,
        display_name: form.display_name,
        model: nextModel,
        tags: form.tags,
        category: form.category,
        persona_file: form.persona_file,
        tools_allow: toolAll ? ['*'] : toolSelected,
      })
      if ('error' in built) throw new Error(built.error)
      return agentsUpdate({ agent_id: agentId, patch: built.patch })
    },
    onSuccess: async () => {
      setFormError('')
      await queryClient.invalidateQueries({ queryKey: ['agents'] })
      setFormError(t('已保存 {{id}}', { id: agentId }))
    },
    onError: (error) => setFormError(errorText(error)),
  })

  // provider 下拉候选：已配置 providers ∪ 当前 model 前缀（如 auto 路由前缀）
  // 全站已有标签集合（去重），供设置 Tab 标签点选建议
  const allTags = useMemo(
    () => [...new Set((agentsQuery.data?.agents ?? []).flatMap((entry) => entry.tags ?? []))],
    [agentsQuery.data],
  )
  const providerOptions = useMemo(() => {
    const names = new Set((providersQuery.data?.providers ?? []).map((entry) => entry.name))
    if (providerChoice && providerChoice !== '__custom__') names.add(providerChoice)
    return [...names].sort()
  }, [providersQuery.data, providerChoice])

  // 选中 provider 后拉取其模型清单（models.list 缓存优先）；model 下拉候选
  const modelsQuery = useQuery({
    queryKey: ['models', providerChoice],
    queryFn: () => modelsList(providerChoice),
    enabled: providerChoice !== '' && providerChoice !== '__custom__',
    retry: false,
  })
  const modelOptions = useMemo(() => {
    const ids = new Set((modelsQuery.data?.models ?? []).map((entry) => entry.id))
    if (draftModel) ids.add(draftModel)
    return [...ids]
  }, [modelsQuery.data, draftModel])

  const nextModelValid =
    providerChoice === '__custom__' ? customModel.trim() !== '' : providerChoice !== '' && draftModel.trim() !== '' && draftModel !== '__custom__'

  function selectTab(next: TabKey) {
    setSearchParams(next === 'sessions' ? {} : { tab: next }, { replace: true })
  }

  if (agentsQuery.isLoading) return <Loading />
  if (agentsQuery.isError) return <ErrorAlert>{errorText(agentsQuery.error)}</ErrorAlert>
  if (!agent) {
    return (
      <div className="space-y-3">
        <ErrorAlert>{t('智能体不存在：{{id}}', { id: agentId })}</ErrorAlert>
        <Btn onClick={() => navigate('/agents')}>{t('返回智能体列表')}</Btn>
      </div>
    )
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-card px-3 py-2">
        <Avatar agent={agent} />
        <strong className="text-sm text-neutral-100">{agent.display_name || agent.id}</strong>
        <code className="text-[11px] text-neutral-500">{String(agent.id)}</code>
        {agent.model && <Badge tone="muted">{String(agent.model)}</Badge>}
        <Btn tone="ghost" className="ml-auto" onClick={() => navigate('/agents')}>
          {t('返回列表')}
        </Btn>
      </div>

      <div role="tablist" aria-label={t('智能体域分区')} className="flex gap-1 border-b border-neutral-800">
        {TABS.map((item) => (
          <button
            key={item.key}
            type="button"
            role="tab"
            aria-selected={tab === item.key}
            onClick={() => selectTab(item.key)}
            className={`flex items-center gap-1.5 rounded-t border-b-2 px-3 py-1.5 text-xs transition-colors ${
              tab === item.key
                ? 'border-emerald-600 bg-neutral-900/60 text-emerald-200'
                : 'border-transparent text-neutral-400 hover:bg-neutral-900/40'
            }`}
          >
            <span aria-hidden>{item.icon}</span>
            {t(item.label)}
          </button>
        ))}
      </div>

      {/* 只渲染当前选中 Tab（原型 ?sec= 口径）；无归属口径的域明示全局视角 */}
      <div role="tabpanel">
        {tab === 'sessions' && <SessionsPage agentFilter={agentId} agent={agent} />}
        {tab === 'forks' && <ForksPage agentFilter={agentId} />}
        {tab === 'approvals' && (
          <div className="space-y-2">
            <p className="text-[11px] text-neutral-500">
              {t('审批按 run 维度管理，无 agent 归属口径——此处呈现全局审批列表。')}
            </p>
            <ApprovalsPage />
          </div>
        )}
        {tab === 'memory' && (
          <div className="space-y-2">
            <p className="text-[11px] text-neutral-500">
              {t('记忆受控投影按批次管理，无 agent 归属口径——此处呈现全局投影列表。')}
            </p>
            <MemoryPage />
          </div>
        )}
        {tab === 'settings' && (
          <Panel title={t('编辑智能体 · {{id}}', { id: agentId })}>
            <form
              className="max-w-md space-y-2.5"
              onSubmit={(event) => {
                event.preventDefault()
                saveMutation.mutate()
              }}
            >
              <label className="block text-xs text-neutral-400">
                display_name
                <input
                  value={form.display_name}
                  onChange={(event) => setForm({ ...form, display_name: event.target.value })}
                  className="mt-1 w-full rounded border border-neutral-700 bg-neutral-950 px-2 py-1.5 text-xs text-neutral-100"
                />
              </label>
              <label className="block text-xs text-neutral-400">
                provider
                <select
                  value={providerChoice}
                  onChange={(event) => {
                    setProviderChoice(event.target.value)
                    setDraftModel('')
                    setModelCustomInput(false)
                  }}
                  className="mt-1 w-full rounded border border-neutral-700 bg-neutral-950 px-2 py-1.5 text-xs text-neutral-100"
                >
                  {providerOptions.map((name) => (
                    <option key={name} value={name}>{name}</option>
                  ))}
                  <option value="__custom__">{t('自定义…')}</option>
                </select>
              </label>
              {providerChoice === '__custom__' ? (
                <label className="block text-xs text-neutral-400">
                  model（完整 provider/model 或裸名）
                  <input
                    value={customModel}
                    onChange={(event) => setCustomModel(event.target.value)}
                    className="mt-1 w-full rounded border border-neutral-700 bg-neutral-950 px-2 py-1.5 text-xs text-neutral-100"
                  />
                </label>
              ) : (
                <>
                  <label className="block text-xs text-neutral-400">
                    model
                    {modelsQuery.isError && (
                      <span className="ml-1 text-[11px] text-amber-400">{t('清单拉取失败，可手填')}</span>
                    )}
                    <select
                      value={modelCustomInput ? '__custom__' : draftModel}
                      onChange={(event) => {
                        const custom = event.target.value === '__custom__'
                        setModelCustomInput(custom)
                        if (!custom) setDraftModel(event.target.value)
                      }}
                      className="mt-1 w-full rounded border border-neutral-700 bg-neutral-950 px-2 py-1.5 text-xs text-neutral-100"
                    >
                      <option value="">{t('（选择模型）')}</option>
                      {modelOptions.map((id) => (
                        <option key={id} value={id}>{id}</option>
                      ))}
                      <option value="__custom__">{t('自定义…')}</option>
                    </select>
                  </label>
                  {modelCustomInput && (
                    <input
                      value={draftModel}
                      placeholder={t('模型名（不含 provider 前缀）')}
                      onChange={(event) => setDraftModel(event.target.value)}
                      className="w-full rounded border border-neutral-700 bg-neutral-950 px-2 py-1.5 text-xs text-neutral-100"
                    />
                  )}
                </>
              )}
              <label className="block text-xs text-neutral-400">
                {t('分类')}
                <select
                  value={form.category === '' ? '__uncategorized__' : categoryCustom ? '__custom__' : form.category}
                  onChange={(event) => {
                    const value = event.target.value
                    if (value === '__custom__') {
                      setCategoryCustom(true)
                    } else {
                      setCategoryCustom(false)
                      setForm({ ...form, category: value === '__uncategorized__' ? '' : value })
                    }
                  }}
                  className="mt-1 w-full rounded border border-neutral-700 bg-neutral-950 px-2 py-1.5 text-xs text-neutral-100"
                >
                  <option value="__uncategorized__">{t('未分类')}</option>
                  {(agentsQuery.data?.agents ?? []).map((entry) => entry.category ?? '').filter((name) => name !== '').map((name) => (
                    <option key={name} value={name}>{name}</option>
                  ))}
                  <option value="__custom__">{t('自定义…')}</option>
                </select>
              </label>
              {categoryCustom && (
                <input
                  value={form.category}
                  placeholder={t('新分类名（支持中文）')}
                  onChange={(event) => setForm({ ...form, category: event.target.value })}
                  className="w-full rounded border border-neutral-700 bg-neutral-950 px-2 py-1.5 text-xs text-neutral-100"
                />
              )}
              <label className="block text-xs text-neutral-400">
                {t('标签')}
                <TagInput
                  value={form.tags === '' ? [] : form.tags.split(', ')}
                  onChange={(next) => setForm({ ...form, tags: next.join(', ') })}
                  suggestions={allTags}
                  placeholder={t('输入后回车添加')}
                />
              </label>
              <div className="block text-xs text-neutral-400">
                {t('工具白名单')}
                <ToolPicker
                  tools={toolsQuery.data?.tools ?? []}
                  all={toolAll}
                  selected={toolSelected}
                  onChange={(all, selected) => { setToolAll(all); setToolSelected(selected) }}
                  loading={toolsQuery.isLoading}
                  error={toolsQuery.isError ? toolsQuery.error : undefined}
                />
              </div>
              <label className="block text-xs text-neutral-400">
                persona_file
                <input
                  value={form.persona_file}
                  onChange={(event) => setForm({ ...form, persona_file: event.target.value })}
                  className="mt-1 w-full rounded border border-neutral-700 bg-neutral-950 px-2 py-1.5 text-xs text-neutral-100"
                />
              </label>
              {formError && <ErrorAlert>{formError}</ErrorAlert>}
              <p className="text-[11px] text-neutral-600">{t('可编辑字段：')}{AGENT_EDIT_FIELDS.join(' / ')}</p>
              <Btn type="submit" tone="primary" disabled={saveMutation.isPending || !nextModelValid}>
                {saveMutation.isPending ? t('提交中…') : t('保存')}
              </Btn>
            </form>
          </Panel>
        )}
      </div>
    </div>
  )
}
