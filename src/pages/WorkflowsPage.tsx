// 工作流视图：workflows.list（含 directory.skipped：目录里有但没装载的文件 +
// 原因，运维能看「我加的 workflow 为什么没生效」）+ create/update/delete/enable
// 写命令（source 为 DSL 全文，update 带 if_revision 乐观并发）+ run 手动立即
// 运行（缺省一次性 event_id，一次点击一次新 run）。
// 2026-12-18 用户裁决：触发器只是工作流的一个切面，原 /triggers 只读派生视图
// 并入本页（行内补 trigger.source，路由重定向 /triggers → /workflows）。

import { useEffect, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import {
  workflowsCreate,
  workflowsDelete,
  workflowsEnable,
  workflowsGet,
  workflowsList,
  workflowsRun,
  workflowsUpdate,
} from '../api/commands'
import type { WorkflowEntry } from '../api/types'
import { Badge, Btn, Empty, ErrorAlert, Loading, Panel, errorText } from '../components/ui'
import { WorkflowForm } from '../components/WorkflowForm'

function triggerTone(type: string): 'ok' | 'warn' | 'error' | 'muted' | 'info' {
  if (type === 'cron') return 'info'
  if (type === 'event') return 'ok'
  if (type === 'webhook') return 'warn'
  return 'muted'
}

function TriggerBadge({ entry }: { entry: WorkflowEntry }) {
  return (
    <Badge tone={triggerTone(entry.trigger.type)}>
      {entry.trigger.type}
      {entry.trigger.schedule ? ` ${entry.trigger.schedule}` : ''}
    </Badge>
  )
}

export function WorkflowsPage() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const query = useQuery({ queryKey: ['workflows'], queryFn: workflowsList })
  const [editingId, setEditingId] = useState<string | null>(null)
  const [source, setSource] = useState('')
  const [newSource, setNewSource] = useState('')
  const [opError, setOpError] = useState('')
  const [opNotice, setOpNotice] = useState('')
  // 编辑器双视图：form=结构化表单（默认），raw=DSL 源文兜底。表单解析失败自动弹回源文。
  const [editorMode, setEditorMode] = useState<'form' | 'raw'>('form')
  const [formError, setFormError] = useState('')
  const [formValid, setFormValid] = useState(true)

  const invalidate = async () => {
    await queryClient.invalidateQueries({ queryKey: ['workflows'] })
  }

  const createMutation = useMutation({
    mutationFn: () => workflowsCreate(newSource),
    onSuccess: async (receipt) => {
      setOpError('')
      setOpNotice(t('已创建 {{id}}', { id: String((receipt as { id?: string }).id ?? '') }))
      setNewSource('')
      await invalidate()
    },
    onError: (error) => {
      setOpNotice('')
      setOpError(errorText(error))
    },
  })

  const updateMutation = useMutation({
    mutationFn: (input: { id: string; revision: string | null }) =>
      workflowsUpdate(input.id, source, input.revision ?? undefined),
    onSuccess: async (receipt) => {
      setOpError('')
      setOpNotice(t('已更新 {{id}}', { id: String((receipt as { id?: string }).id ?? editingId ?? '') }))
      await invalidate()
    },
    onError: (error) => {
      setOpNotice('')
      setOpError(errorText(error))
    },
  })

  const deleteMutation = useMutation({
    mutationFn: (id: string) => workflowsDelete(id),
    onSuccess: async () => {
      setOpError('')
      setOpNotice(t('已删除 {{id}}', { id: editingId ?? '' }))
      closeEditor()
      await invalidate()
    },
    onError: (error) => {
      setOpNotice('')
      setOpError(errorText(error))
    },
  })

  const enableMutation = useMutation({
    mutationFn: (input: { id: string; enabled: boolean }) => workflowsEnable(input.id, input.enabled),
    onSuccess: async () => {
      setOpError('')
      await invalidate()
    },
    onError: (error) => {
      setOpNotice('')
      setOpError(errorText(error))
    },
  })

  // 立即运行：回执带 run_id 与 started/exists；runs 视图若开着则同步刷新。
  const runMutation = useMutation({
    mutationFn: (id: string) => workflowsRun(id),
    onSuccess: async (receipt) => {
      setOpError('')
      setOpNotice(
        receipt.status === 'started'
          ? t('已启动 {{run_id}}', { run_id: receipt.run_id })
          : t('已有同 event_id 的运行，未重复启动：{{run_id}}', { run_id: receipt.run_id }),
      )
      await queryClient.invalidateQueries({ queryKey: ['runs'] })
    },
    onError: (error) => {
      setOpNotice('')
      setOpError(errorText(error))
    },
  })

  const workflows = query.data?.workflows ?? []
  const skipped = query.data?.directory.skipped ?? []
  const editing = workflows.find((entry) => entry.id === editingId) ?? null
  // 编辑回填：workflows.get 读当前源文（主仓 feat/workflows-get-source，读 <id>.yaml 全文
  // + 内容 sha256 revision）。载荷到达且本轮尚未编辑过时回填一次；此后以本地 state 为准，
  // refetch 不冲掉用户已敲的内容。
  const editQuery = useQuery({
    queryKey: ['workflow-source', editingId],
    queryFn: () => workflowsGet(editingId ?? ''),
    enabled: editingId !== null,
    retry: false,
  })
  const editFilledRef = useRef<string | null>(null)
  useEffect(() => {
    if (editingId === null) {
      editFilledRef.current = null
      return
    }
    const data = editQuery.data
    if (data && editFilledRef.current !== editingId) {
      editFilledRef.current = editingId
      setSource(data.source)
    }
  }, [editingId, editQuery.data])

  function startEdit(entry: WorkflowEntry) {
    setEditingId(entry.id)
    setSource('')
    setOpError('')
    setOpNotice('')
    setEditorMode('form')
    setFormError('')
    setFormValid(true)
  }

  // 关闭编辑/返回新建：编辑器状态一并复位
  function closeEditor() {
    setEditingId(null)
    setSource('')
    setEditorMode('form')
    setFormError('')
    setFormValid(true)
  }

  function switchMode(mode: 'form' | 'raw') {
    if (mode === editorMode) return
    setEditorMode(mode)
    if (mode === 'form') setFormError('') // 仍不可解析时表单会自动弹回源文并重新置错
  }

  return (
    <div className="space-y-3">
      <Panel title={query.data ? t('工作流（{{n}}）', { n: workflows.length }) : t('工作流')}>
        {query.isLoading && <Loading />}
        {query.isError && <ErrorAlert>{errorText(query.error)}</ErrorAlert>}
        {query.data && workflows.length === 0 && <Empty>{t('没有已装载的工作流')}</Empty>}
        <ul className="space-y-1.5">
          {workflows.map((entry) => (
            <li key={entry.id} className="rounded border border-neutral-800 bg-neutral-900 px-2.5 py-2">
              <div className="flex flex-wrap items-center gap-2">
                <strong className="text-sm text-neutral-100">{entry.id}</strong>
                <Badge tone={entry.enabled ? 'ok' : 'muted'}>{entry.enabled ? 'enabled' : 'disabled'}</Badge>
                <TriggerBadge entry={entry} />
                {entry.trigger.source && <code className="text-[11px] text-neutral-500">{entry.trigger.source}</code>}
                <span className="text-[11px] text-neutral-500">{entry.actions_count} actions · rev {entry.revision?.slice(0, 8) ?? '—'}</span>
                <span className="ml-auto flex items-center gap-1.5">
                  <Btn
                    tone="primary"
                    disabled={runMutation.isPending}
                    onClick={() => runMutation.mutate(entry.id)}
                  >
                    {t('立即运行')}
                  </Btn>
                  <Btn tone="ghost" onClick={() => startEdit(entry)}>{t('编辑')}</Btn>
                  <Btn
                    disabled={enableMutation.isPending}
                    onClick={() => enableMutation.mutate({ id: entry.id, enabled: !entry.enabled })}
                  >
                    {entry.enabled ? t('停用') : t('启用')}
                  </Btn>
                  <Btn
                    tone="danger"
                    disabled={deleteMutation.isPending}
                    onClick={() => {
                      if (window.confirm(t('确认删除工作流 {{id}}？', { id: entry.id }))) deleteMutation.mutate(entry.id)
                    }}
                  >
                    {t('删除')}
                  </Btn>
                </span>
              </div>
              {entry.description && <p className="mt-1 text-xs text-neutral-400">{entry.description}</p>}
            </li>
          ))}
        </ul>
        <p className="mt-2 text-[11px] text-neutral-500">{t('触发器经工作流 DSL 定义')}</p>
        {skipped.length > 0 && (
          <div className="mt-3 rounded border border-amber-900 bg-amber-950/40 px-2.5 py-2">
            <h3 className="text-xs font-medium text-amber-300">{t('目录中未装载（{{n}}）', { n: skipped.length })}</h3>
            <ul className="mt-1 space-y-1">
              {skipped.map((item) => (
                <li key={item.file} className="text-[11px] text-amber-200/80">
                  <code>{item.file}</code> — {item.reason}
                </li>
              ))}
            </ul>
          </div>
        )}
        {opNotice && <p className="mt-2 text-xs text-emerald-400">{opNotice}</p>}
        {opError && <ErrorAlert>{opError}</ErrorAlert>}
      </Panel>

      <Panel title={editing ? t('编辑工作流 · {{id}}', { id: editing.id }) : t('新建工作流（DSL 源文）')}>
        {editing ? (
          <>
            <p className="mb-2 text-[11px] text-neutral-500">
              {editorMode === 'form'
                ? t('表单覆盖常用字段，保存时生成完整 DSL 源文（注释不保留）。revision {{rev}} 作为 if_revision 乐观并发依据。', { rev: editing.revision?.slice(0, 12) ?? '—' })
                : t('编辑即 DSL 全文替换；已载入当前源文，改完保存。revision {{rev}} 作为 if_revision 乐观并发依据。', { rev: editing.revision?.slice(0, 12) ?? '—' })}
            </p>
            <div className="mb-2 flex items-center gap-1.5">
              <Btn tone={editorMode === 'form' ? 'primary' : 'ghost'} onClick={() => switchMode('form')}>
                {t('表单')}
              </Btn>
              <Btn tone={editorMode === 'raw' ? 'primary' : 'ghost'} onClick={() => switchMode('raw')}>
                {t('源文')}
              </Btn>
              {formError && <span className="text-[11px] text-red-400">{t('无法按表单编辑：{{msg}}', { msg: formError })}</span>}
            </div>
            {editQuery.isError && <ErrorAlert>{errorText(editQuery.error)}</ErrorAlert>}
            {editQuery.isLoading && <Loading />}
            {editorMode === 'form' ? (
              <WorkflowForm
                source={source}
                idEditable={false}
                onSourceChange={setSource}
                onParseError={(message) => {
                  setFormError(message)
                  setEditorMode('raw')
                  setFormValid(false)
                }}
                onValidityChange={(valid) => {
                  setFormValid(valid)
                  if (valid) setFormError('')
                }}
              />
            ) : (
              <textarea
                value={source}
                rows={10}
                onChange={(event) => setSource(event.target.value)}
                className="w-full rounded border border-neutral-700 bg-neutral-950 px-2 py-1.5 font-mono text-xs text-neutral-100"
              />
            )}
            <div className="mt-2 flex items-center gap-2">
              <Btn
                tone="primary"
                disabled={
                  updateMutation.isPending ||
                  editQuery.isLoading ||
                  editQuery.isError ||
                  source.trim() === '' ||
                  (editorMode === 'form' && !formValid)
                }
                onClick={() => updateMutation.mutate({ id: editing.id, revision: editing.revision })}
              >
                {t('保存')}
              </Btn>
              <Btn tone="ghost" onClick={() => closeEditor()}>{t('取消')}</Btn>
            </div>
          </>
        ) : (
          <>
            <div className="mb-2 flex items-center gap-1.5">
              <Btn tone={editorMode === 'form' ? 'primary' : 'ghost'} onClick={() => switchMode('form')}>
                {t('表单')}
              </Btn>
              <Btn tone={editorMode === 'raw' ? 'primary' : 'ghost'} onClick={() => switchMode('raw')}>
                {t('源文')}
              </Btn>
              {formError && <span className="text-[11px] text-red-400">{t('无法按表单编辑：{{msg}}', { msg: formError })}</span>}
            </div>
            {editorMode === 'form' ? (
              <WorkflowForm
                source={newSource}
                idEditable
                onSourceChange={setNewSource}
                onParseError={(message) => {
                  setFormError(message)
                  setEditorMode('raw')
                  setFormValid(false)
                }}
                onValidityChange={(valid) => {
                  setFormValid(valid)
                  if (valid) setFormError('')
                }}
              />
            ) : (
              <textarea
                value={newSource}
                rows={10}
                placeholder={t('workflow DSL 全文（id / trigger / actions …）')}
                onChange={(event) => setNewSource(event.target.value)}
                className="w-full rounded border border-neutral-700 bg-neutral-950 px-2 py-1.5 font-mono text-xs text-neutral-100"
              />
            )}
            <div className="mt-2">
              <Btn
                tone="primary"
                disabled={
                  createMutation.isPending ||
                  newSource.trim() === '' ||
                  (editorMode === 'form' && !formValid)
                }
                onClick={() => createMutation.mutate()}
              >
                {t('创建')}
              </Btn>
            </div>
          </>
        )}
      </Panel>
    </div>
  )
}

// 触发器视图已并入工作流页（2026-12-18）：/triggers 路由重定向 /workflows。
