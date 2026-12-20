// 智能体视图（契约 §4.2 / §6 / WP4-WP6 补记）：
// - 列表按前端派生分类树分组；avatar 按 kind 渲染；persona/skills 显式「未暴露」。
// - 编辑只收 display_name / model / tags / persona_file 四字段；agent_id 不可改
//   （前端 agentPatch 拦一次，服务端 AgentAdmin 再拒一次）。
// - 新建模板可选（不选＝后端从零建档）；model 选项按 provider 分组 + 自定义输入。

import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { agentsCreate, agentsList, agentsUpdate, templatesList, toolsList } from '../api/commands'
import type { AgentCreateInput } from '../api/commands'
import type { AgentEntry } from '../api/types'
import { agentPatchOf, categoryTree, AGENT_EDIT_FIELDS, modelGroupsOf } from '../lib/semantics'
import { TagInput } from '../components/TagInput'
import { Badge, Btn, Empty, ErrorAlert, FieldTag, Loading, Panel, errorText } from '../components/ui'
import { ToolPicker } from '../components/ToolPicker'

const PAGE_QUERY = ['agents'] as const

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

interface FormState {
  agent_id: string
  template: string
  display_name: string
  category: string
  model: string
  tags: string
  persona_file: string
  avatar: string
}

const EMPTY_FORM: FormState = { agent_id: '', template: '', display_name: '', category: '', model: '', tags: '', persona_file: '', avatar: '' }

export function AgentsPage() {
  const navigate = useNavigate()
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const agentsQuery = useQuery({ queryKey: PAGE_QUERY, queryFn: agentsList })
  const templatesQuery = useQuery({ queryKey: ['templates'], queryFn: templatesList, retry: false })
  const toolsQuery = useQuery({ queryKey: ['tools'], queryFn: () => toolsList(), retry: false })

  const [editingId, setEditingId] = useState<string | null>(null) // null = 新建模式
  const [form, setForm] = useState<FormState>(EMPTY_FORM)
  const [formError, setFormError] = useState('')
  const [modelCustom, setModelCustom] = useState(false)
  // 工具白名单勾选态（ToolPicker）：仅编辑态使用
  const [toolAll, setToolAll] = useState(false)
  const [toolSelected, setToolSelected] = useState<string[]>([])
  // 新建/编辑表单走模态框：打开时挂 Esc 关闭，窄屏限高滚动（原型 a5243621 教训）。
  const [formOpen, setFormOpen] = useState(false)

  useEffect(() => {
    if (!formOpen) return
    const handler = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setFormOpen(false)
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [formOpen])

  const agents = useMemo(() => agentsQuery.data?.agents ?? [], [agentsQuery.data])
  const groups = useMemo(() => categoryTree(agents), [agents])
  const modelOptions = useMemo(() => modelGroupsOf(agents.map((agent) => agent.model)), [agents])
  // 全站已有标签集合（去重），供标签点选建议
  const allTags = useMemo(() => [...new Set(agents.flatMap((agent) => agent.tags ?? []))], [agents])

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (editingId === null) {
        if (form.agent_id.trim() === '') {
          throw new Error(t('agent_id 必填'))
        }
        const body: AgentCreateInput = {
          agent_id: form.agent_id.trim(),
          template: form.template,
        }
        if (form.display_name !== '') body.display_name = form.display_name.trim()
        if (form.model !== '') body.model = form.model.trim()
        if (form.tags.trim() !== '') body.tags = form.tags.split(',').map((tag) => tag.trim()).filter(Boolean)
        if (form.avatar.trim() !== '') body.avatar = form.avatar.trim()
        return agentsCreate(body)
      }
      const original = agents.find((agent) => agent.id === editingId)
      const built = agentPatchOf(original ?? { id: editingId } as AgentEntry, { ...form, tools_allow: toolAll ? ['*'] : toolSelected })
      if ('error' in built) throw new Error(built.error)
      return agentsUpdate({ agent_id: editingId, patch: built.patch })
    },
    onSuccess: async () => {
      setFormError('')
      setFormOpen(false)
      setForm(EMPTY_FORM)
      setModelCustom(false)
      await queryClient.invalidateQueries({ queryKey: PAGE_QUERY })
    },
    onError: (error) => {
      // 服务端原文回显；表单保留用户输入（失败不清空）。
      setFormError(errorText(error))
    },
  })

  function startEdit(agent: AgentEntry) {
    setEditingId(agent.id)
    setForm({
      ...EMPTY_FORM,
      agent_id: agent.id,
      display_name: agent.display_name ?? '',
      category: agent.category ?? '',
      model: agent.model ?? '',
      tags: (agent.tags ?? []).join(', '),
      avatar: agent.avatar ?? '',
    })
    // null = 未设置（缺省全集）与 ["*"] 生效面相同，统一显示为全选态
    const allow = agent.tools?.allow ?? ['*']
    setToolAll(allow.includes('*'))
    setToolSelected(allow.filter((name) => name !== '*'))
    setFormError('')
    setFormOpen(true)
  }

  function startCreate() {
    setEditingId(null)
    setForm(EMPTY_FORM)
    setModelCustom(false)
    setFormError('')
    setFormOpen(true)
  }

  const isCreating = editingId === null

  return (
    <div className="space-y-3">
      <Panel
        title={agentsQuery.data ? t('智能体列表（{{n}}）', { n: agents.length }) : t('智能体列表')}
        actions={<Btn tone="primary" onClick={startCreate}>{t('＋ 新建智能体')}</Btn>}
      >
        {agentsQuery.isLoading && <Loading />}
        {agentsQuery.isError && <ErrorAlert>{errorText(agentsQuery.error)}</ErrorAlert>}
        {agentsQuery.data && agents.length === 0 && <Empty>{t('没有 agent')}</Empty>}
        <div className="space-y-4">
          {groups.map((group) => (
            <div key={group.category}>
              <h3 className="mb-1.5 text-xs font-medium text-neutral-400">{group.category}</h3>
              <ul className="space-y-1.5">
                {group.agents.map((agent) => (
                  <li key={agent.id}>
                    {/* 整行可点进详情（同 RunsPage 行按钮惯法）；动作按钮 stopPropagation 不触发行导航 */}
                    <button
                      type="button"
                      onClick={() => navigate(`/agents/${agent.id}`)}
                      className="flex w-full flex-col rounded border border-neutral-800 bg-neutral-900 px-2.5 py-2 text-left transition-colors hover:bg-neutral-800"
                    >
                      <div className="flex w-full items-center gap-2">
                        <Avatar agent={agent} />
                        <strong className="min-w-0 flex-1 truncate text-sm text-neutral-100">
                          {agent.display_name || agent.id}
                        </strong>
                        <code className="shrink-0 text-[11px] text-neutral-500">{agent.model}</code>
                        <Btn
                          tone="ghost"
                          onClick={(event) => {
                            event.stopPropagation()
                            navigate(`/agents/${agent.id}`)
                          }}
                        >
                          {t('详情')}
                        </Btn>
                        <Btn
                          tone="ghost"
                          onClick={(event) => {
                            event.stopPropagation()
                            startEdit(agent)
                          }}
                        >
                          {t('编辑')}
                        </Btn>
                      </div>
                      <div className="mt-1 flex w-full flex-wrap items-center gap-1">
                        <FieldTag value={agent.persona} />
                        <FieldTag value={agent.skills} />
                        {(agent.tags ?? []).map((tag) => (
                          <Badge key={tag}>{tag}</Badge>
                        ))}
                      </div>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </Panel>

      {formOpen && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/60 p-4 sm:items-center"
          onClick={() => setFormOpen(false)}
        >
          <div
            className="max-h-[calc(100vh-2rem)] w-full max-w-md overflow-y-auto rounded-lg border border-neutral-800 bg-card shadow-xl"
            onClick={(event) => event.stopPropagation()}
          >
            <Panel
              title={isCreating ? t('新建智能体') : t('编辑智能体 · {{id}}', { id: editingId })}
              actions={
                <Btn tone="ghost" onClick={() => setFormOpen(false)}>
                  {t('收起')}
                </Btn>
              }
            >
              <form
          className="space-y-2.5"
          onSubmit={(event) => {
            event.preventDefault()
            saveMutation.mutate()
          }}
        >
          <label className="block text-xs text-neutral-400">
            {t('agent_id')}
            <input
              value={form.agent_id}
              readOnly={!isCreating}
              onChange={(event) => setForm({ ...form, agent_id: event.target.value })}
              className="mt-1 w-full rounded border border-neutral-700 bg-neutral-950 px-2 py-1.5 text-xs text-neutral-100 disabled:opacity-50"
            />
          </label>
          <label className="block text-xs text-neutral-400">
            {t('模板')}
            <select
              value={form.template}
              disabled={!isCreating}
              onChange={(event) => setForm({ ...form, template: event.target.value })}
              className="mt-1 w-full rounded border border-neutral-700 bg-neutral-950 px-2 py-1.5 text-xs text-neutral-100 disabled:opacity-50"
            >
              <option value="">{isCreating ? t('（不选＝从零新建）') : t('（不可改）')}</option>
              {(templatesQuery.data?.templates ?? []).map((id) => (
                <option key={id} value={id}>{id}</option>
              ))}
            </select>
          </label>
          <label className="block text-xs text-neutral-400">
            {t('display_name')}
            <input
              value={form.display_name}
              onChange={(event) => setForm({ ...form, display_name: event.target.value })}
              className="mt-1 w-full rounded border border-neutral-700 bg-neutral-950 px-2 py-1.5 text-xs text-neutral-100"
            />
          </label>
          <label className="block text-xs text-neutral-400">
            {t('头像')}
            <input
              value={form.avatar}
              placeholder={t('emoji 或 https://…')}
              onChange={(event) => setForm({ ...form, avatar: event.target.value })}
              className="mt-1 w-full rounded border border-neutral-700 bg-neutral-950 px-2 py-1.5 text-xs text-neutral-100"
            />
          </label>
          <label className="block text-xs text-neutral-400">
            {t('model')}
            <select
              value={modelCustom ? '__custom__' : form.model}
              onChange={(event) => {
                const custom = event.target.value === '__custom__'
                setModelCustom(custom)
                if (!custom) setForm({ ...form, model: event.target.value })
              }}
              className="mt-1 w-full rounded border border-neutral-700 bg-neutral-950 px-2 py-1.5 text-xs text-neutral-100"
            >
              <option value="">{t('（默认沿用模板或 main）')}</option>
              <option value="__custom__">{t('自定义…')}</option>
              {modelOptions.map((group) => (
                <optgroup key={group.provider} label={group.provider}>
                  {group.models.map((model) => (
                    <option key={model} value={model}>{model}</option>
                  ))}
                </optgroup>
              ))}
            </select>
          </label>
          {modelCustom && (
            <input
              value={form.model}
              placeholder={t('自定义 model id')}
              onChange={(event) => setForm({ ...form, model: event.target.value })}
              className="w-full rounded border border-neutral-700 bg-neutral-950 px-2 py-1.5 text-xs text-neutral-100"
            />
          )}
          {!isCreating && (
            <label className="block text-xs text-neutral-400">
              {t('分类')}
              <select
                value={form.category === '' ? '__uncategorized__' : form.category}
                onChange={(event) => {
                  const value = event.target.value
                  setForm({ ...form, category: value === '__uncategorized__' ? '' : value })
                }}
                className="mt-1 w-full rounded border border-neutral-700 bg-neutral-950 px-2 py-1.5 text-xs text-neutral-100"
              >
                <option value="__uncategorized__">{t('未分类')}</option>
                {[...new Set(agents.map((agent) => agent.category ?? ''))].filter(Boolean).map((name) => (
                  <option key={name} value={name}>{name}</option>
                ))}
              </select>
            </label>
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
          <label className="block text-xs text-neutral-400">
            {t('persona_file')}{isCreating && t('（新建后经编辑态设置）')}
            <input
              value={form.persona_file}
              disabled={isCreating}
              onChange={(event) => setForm({ ...form, persona_file: event.target.value })}
              className="mt-1 w-full rounded border border-neutral-700 bg-neutral-950 px-2 py-1.5 text-xs text-neutral-100 disabled:opacity-50"
            />
          </label>
          {!isCreating && (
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
          )}
          <div className="flex items-center gap-2 pt-1">
            <Btn type="submit" tone="primary" disabled={saveMutation.isPending}>
              {saveMutation.isPending ? t('提交中…') : isCreating ? t('创建') : t('保存')}
            </Btn>
            <Btn tone="ghost" onClick={startCreate}>{t('重置')}</Btn>
            <span className="text-[11px] text-neutral-600">{t('可编辑字段：')}{AGENT_EDIT_FIELDS.join(' / ')}</span>
          </div>
          {formError && <ErrorAlert>{formError}</ErrorAlert>}
          {templatesQuery.isError && (
            <p className="text-[11px] text-neutral-500">{t('模板列表未加载（需要 token）——新建时手填模板 id 亦可。')}</p>
          )}
              </form>
            </Panel>
          </div>
        </div>
      )}
    </div>
  )
}
