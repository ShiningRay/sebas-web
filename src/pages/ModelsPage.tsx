// 模型视图：providers.list 打底 → models.list（进程内缓存 600s）/
// models.refresh（恒拉取）+ models.add / models.remove 手动条目管理
// （extra 合并展示 / hidden 隐藏远端条目，随 config 落盘）。
// 失败显式 unsupported/unauthorized/unreachable，不以空清单冒充；密钥只回状态不回值。

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { modelsAdd, modelsEnable, modelsList, modelsRefresh, modelsRemove, providersCreate, providersDelete, providersList } from '../api/commands'
import { Badge, Btn, Empty, ErrorAlert, Loading, Panel, Switch, errorText } from '../components/ui'

export function ModelsPage() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const providersQuery = useQuery({ queryKey: ['providers'], queryFn: providersList, retry: false })
  const [provider, setProvider] = useState('')
  const [listError, setListError] = useState('')
  const [draftModel, setDraftModel] = useState('')

  const modelsQuery = useQuery({
    queryKey: ['models', provider],
    queryFn: () => modelsList(provider),
    enabled: provider !== '',
    retry: false,
  })

  const refreshMutation = useMutation({
    mutationFn: () => modelsRefresh(provider),
    onSuccess: async (payload) => {
      setListError('')
      await queryClient.setQueryData(['models', provider], payload)
    },
    onError: (error) => setListError(errorText(error)),
  })

  // 增删成功后重拉 models.list（后端按 extra/hidden 合并返回）；手动条目 owned_by="manual"。
  const addMutation = useMutation({
    mutationFn: (model: string) => modelsAdd(provider, model),
    onSuccess: async () => {
      setListError('')
      setDraftModel('')
      await queryClient.invalidateQueries({ queryKey: ['models', provider] })
    },
    onError: (error) => setListError(errorText(error)),
  })

  const removeMutation = useMutation({
    mutationFn: (model: string) => modelsRemove(provider, model),
    onSuccess: async () => {
      setListError('')
      await queryClient.invalidateQueries({ queryKey: ['models', provider] })
    },
    onError: (error) => setListError(errorText(error)),
  })

  // 启用侧（models.enable）：从 hidden_models 移除隐藏标记；禁用条目留在清单灰显。
  const enableMutation = useMutation({
    mutationFn: (model: string) => modelsEnable(provider, model),
    onSuccess: async () => {
      setListError('')
      await queryClient.invalidateQueries({ queryKey: ['models', provider] })
    },
    onError: (error) => setListError(errorText(error)),
  })

  const submitAdd = () => {
    const model = draftModel.trim()
    if (model !== '' && provider !== '' && !addMutation.isPending) addMutation.mutate(model)
  }

  // 批量启停：只对状态与目标不同的条目逐个串行调用（并发会竞态丢更新），
  // 全部到位后统一 invalidate；耗时随差异数线性增长。
  const [bulkPending, setBulkPending] = useState<'enable' | 'disable' | null>(null)
  const bulkToggle = async (target: 'enable' | 'disable') => {
    setBulkPending(target)
    setListError('')
    try {
      const targets = models.filter((model) => (model.enabled !== false) !== (target === 'enable'))
      for (const model of targets) {
        if (target === 'enable') await modelsEnable(provider, model.id)
        else await modelsRemove(provider, model.id)
      }
      await queryClient.invalidateQueries({ queryKey: ['models', provider] })
    } catch (error) {
      setListError(errorText(error))
    } finally {
      setBulkPending(null)
    }
  }

  // provider 管理（M9.4-WP2 #721 写命令前端化）：create 表单内联展开；删除带
  // 引用保护（409 referenced_by 显式回显）；api_key 提交后不回显。
  const [showProviderForm, setShowProviderForm] = useState(false)
  const [form, setForm] = useState({ name: '', protocol: 'openai-compatible', base_url: '', api_key: '', allow_insecure_http: false })
  const [providerError, setProviderError] = useState('')

  const createProviderMutation = useMutation({
    mutationFn: () =>
      providersCreate({
        name: form.name.trim(),
        protocol: form.protocol,
        base_url: form.base_url.trim() || undefined,
        api_key: form.api_key || undefined,
        allow_insecure_http: form.allow_insecure_http || undefined,
      }),
    onSuccess: async () => {
      setProviderError('')
      setShowProviderForm(false)
      setForm({ name: '', protocol: 'openai-compatible', base_url: '', api_key: '', allow_insecure_http: false })
      await queryClient.invalidateQueries({ queryKey: ['providers'] })
    },
    onError: (error) => setProviderError(errorText(error)),
  })

  const deleteProviderMutation = useMutation({
    mutationFn: (name: string) => providersDelete(name),
    onSuccess: async (_payload, name) => {
      setProviderError('')
      if (provider === name) setProvider('')
      await queryClient.invalidateQueries({ queryKey: ['providers'] })
    },
    onError: (error) => setProviderError(errorText(error)),
  })

  const submitProvider = () => {
    if (form.name.trim() === '' || createProviderMutation.isPending) return
    createProviderMutation.mutate()
  }

  const providers = providersQuery.data?.providers ?? []
  const models = modelsQuery.data?.models ?? []

  return (
    <div className="grid gap-3 lg:grid-cols-[320px_1fr]">
      <Panel
        title={t('供应商（{{n}}）', { n: providers.length })}
        actions={
          <Btn tone="ghost" onClick={() => setShowProviderForm((v) => !v)}>
            {showProviderForm ? t('收起') : t('＋ 添加供应商')}
          </Btn>
        }
      >
        {showProviderForm && (
          <div className="mb-2 space-y-1.5 rounded border border-neutral-800 bg-neutral-950/60 p-2">
            <input
              value={form.name}
              placeholder={t('供应商名（如 deepseek）')}
              onChange={(event) => setForm({ ...form, name: event.target.value })}
              className="w-full rounded border border-neutral-700 bg-neutral-950 px-2 py-1 text-xs text-neutral-100"
            />
            <select
              value={form.protocol}
              onChange={(event) => setForm({ ...form, protocol: event.target.value })}
              className="w-full rounded border border-neutral-700 bg-neutral-950 px-2 py-1 text-xs text-neutral-100"
            >
              <option value="openai-compatible">openai-compatible</option>
              <option value="anthropic">anthropic</option>
            </select>
            <input
              value={form.base_url}
              placeholder={t('base_url（规格表内可留空）')}
              onChange={(event) => setForm({ ...form, base_url: event.target.value })}
              className="w-full rounded border border-neutral-700 bg-neutral-950 px-2 py-1 text-xs text-neutral-100"
            />
            <input
              type="password"
              value={form.api_key}
              placeholder={t('api_key（可空，存 vault）')}
              onChange={(event) => setForm({ ...form, api_key: event.target.value })}
              className="w-full rounded border border-neutral-700 bg-neutral-950 px-2 py-1 text-xs text-neutral-100"
            />
            <label className="flex items-center gap-1.5 text-[11px] text-neutral-400">
              <input
                type="checkbox"
                checked={form.allow_insecure_http}
                onChange={(event) => setForm({ ...form, allow_insecure_http: event.target.checked })}
              />
              {t('允许远程明文 HTTP（不推荐）')}
            </label>
            {providerError && <ErrorAlert>{providerError}</ErrorAlert>}
            <Btn tone="primary" disabled={form.name.trim() === '' || createProviderMutation.isPending} onClick={submitProvider}>
              {createProviderMutation.isPending ? t('提交中…') : t('创建')}
            </Btn>
          </div>
        )}
        {!showProviderForm && providerError && <ErrorAlert>{providerError}</ErrorAlert>}
        <ul className="space-y-1">
          {providers.map((entry) => (
            <li key={entry.name}>
              <button
                type="button"
                onClick={() => {
                  setProvider(entry.name)
                  setListError('')
                }}
                className={`flex w-full flex-wrap items-center gap-2 rounded border px-2.5 py-1.5 text-left transition-colors ${
                  provider === entry.name
                    ? 'border-emerald-700 bg-emerald-950/40'
                    : 'border-neutral-800 bg-neutral-900 hover:bg-neutral-800'
                }`}
              >
                <code className="text-xs text-neutral-100">{entry.name}</code>
                <Badge tone="muted">{entry.protocol}</Badge>
                <Badge tone={entry.api_key.status === 'configured' ? 'ok' : 'warn'}>
                  key {entry.api_key.status}
                </Badge>
                <Btn
                  tone="danger"
                  className="ml-auto"
                  disabled={deleteProviderMutation.isPending}
                  onClick={(event) => {
                    event.stopPropagation()
                    if (window.confirm(t('确认删除 provider {{name}}？（被 agent 引用时将被拒绝）', { name: entry.name }))) {
                      deleteProviderMutation.mutate(entry.name)
                    }
                  }}
                >
                  {t('删除')}
                </Btn>
              </button>
            </li>
          ))}
        </ul>
        {providersQuery.data && providers.length === 0 && <Empty>{t('没有已配置 provider')}</Empty>}
      </Panel>

      <Panel
        title={provider ? t('模型清单 · {{provider}}', { provider }) : t('模型清单')}
        actions={
          provider !== '' && (
            <>
              <input
                value={draftModel}
                placeholder={t('model id')}
                onChange={(event) => setDraftModel(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') submitAdd()
                }}
                className="w-44 rounded border border-neutral-700 bg-neutral-950 px-2 py-1 text-xs text-neutral-100"
              />
              <Btn tone="primary" disabled={draftModel.trim() === '' || addMutation.isPending} onClick={submitAdd}>
                {t('添加模型')}
              </Btn>
              <Btn
                tone="ghost"
                disabled={bulkPending !== null || models.length === 0}
                onClick={() => void bulkToggle('enable')}
              >
                {bulkPending === 'enable' ? t('启用中…') : t('全部启用')}
              </Btn>
              <Btn
                tone="ghost"
                disabled={bulkPending !== null || models.length === 0}
                onClick={() => void bulkToggle('disable')}
              >
                {bulkPending === 'disable' ? t('停用中…') : t('全部停用')}
              </Btn>
              <Btn
                tone="ghost"
                disabled={refreshMutation.isPending}
                onClick={() => refreshMutation.mutate()}
              >
                {refreshMutation.isPending ? t('拉取中…') : t('强制刷新')}
              </Btn>
            </>
          )
        }
      >
        {provider === '' ? (
          <Empty>{t('从左侧选择一个供应商')}</Empty>
        ) : modelsQuery.isLoading ? (
          <Loading label={t('拉取模型清单…')} />
        ) : modelsQuery.isError ? (
          <ErrorAlert>{errorText(modelsQuery.error)}</ErrorAlert>
        ) : (
          <>
            <p className="mb-2 text-[11px] text-neutral-500">
              base_url {modelsQuery.data!.base_url} · fetched {modelsQuery.data!.fetched_at} ·{' '}
              {modelsQuery.data!.cached ? <Badge tone="info">{t('缓存命中')}</Badge> : <Badge tone="ok">{t('实时拉取')}</Badge>}
            </p>
            {listError && <ErrorAlert>{listError}</ErrorAlert>}
            {models.length === 0 ? (
              <Empty>{t('清单为空')}</Empty>
            ) : (
              <ul className="max-h-[56vh] space-y-1 overflow-auto">
                {models.map((model) => {
                  const enabled = model.enabled !== false
                  return (
                    <li
                      key={model.id}
                      className={`flex items-center gap-2 rounded border border-neutral-800 bg-neutral-900 px-2.5 py-1.5 ${enabled ? '' : 'opacity-50'}`}
                    >
                      <code className={`min-w-0 flex-1 truncate text-xs ${enabled ? 'text-neutral-100' : 'text-neutral-500'}`}>{model.id}</code>
                      {model.owned_by && (
                        <span className="text-[11px] text-neutral-500">{model.owned_by}</span>
                      )}
                      {/* 启停滑块（models.remove / models.enable）：禁用条目留在清单灰显，
                          才滑得回来；删除语义已由 remove=隐藏取代，不再提供真删按钮。 */}
                      <Switch
                        checked={enabled}
                        label={t('启用/停用')}
                        disabled={removeMutation.isPending || enableMutation.isPending || bulkPending !== null}
                        onToggle={(next) => (next ? enableMutation : removeMutation).mutate(model.id)}
                      />
                    </li>
                  )
                })}
              </ul>
            )}
          </>
        )}
      </Panel>
    </div>
  )
}
