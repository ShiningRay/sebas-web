// 运行视图：runs.list?state=（token 闸后）+ runs.get 详情 + runs.cancel/replay。
// 关联投影（workflow / trigger_event_id / session / forks）由服务端给出，前端不自行推断；
// 状态字段是 status（intents 段 pending/dispatched，tasks 段 running/done/…），不是 state。

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { runsCancel, runsGet, runsList, runsReplay } from '../api/commands'
import type { RunEntry, RunFork, RunsGetPayload } from '../api/types'
import { Badge, Btn, Empty, ErrorAlert, Loading, Panel, Row, errorText } from '../components/ui'

// 服务端枚举（RunsView::STATES）：unfinished / terminal / all，缺省 unfinished。
const STATES = ['unfinished', 'terminal', 'all']
// runs.cancel 的幂等终态词表（RunCancelWriter::TERMINAL）：其余状态才显示「取消」。
const TERMINAL_STATUSES = ['done', 'failed', 'stopped', 'cancelled']

type Tone = 'ok' | 'warn' | 'error' | 'muted' | 'info'

function statusTone(status: string): Tone {
  if (status === 'done') return 'ok'
  if (['failed', 'stopped', 'cancelled'].includes(status)) return 'error'
  if (['pending', 'dispatched', 'running', 'interrupted'].includes(status)) return 'info'
  return 'muted'
}

function runIdOf(run: RunEntry): string {
  return String(run.run_id ?? run.id ?? '')
}

function statusOf(run: RunEntry): string {
  return typeof run.status === 'string' ? run.status : ''
}

// runs.get 的 events 是服务端逐条 to_json 的字符串；解析失败原样展示，不吞错。
function parseEvent(raw: string): { ts: string; kind: string; payload: unknown } | null {
  try {
    const parsed = JSON.parse(raw) as { ts?: string; kind?: string; payload?: unknown }
    if (typeof parsed?.kind !== 'string') return null
    return { ts: String(parsed.ts ?? ''), kind: parsed.kind, payload: parsed.payload }
  } catch {
    return null
  }
}

function ForkBlock({ fork }: { fork: RunFork }) {
  const { t } = useTranslation()
  const members = fork.members ?? []
  return (
    <li className="rounded border border-neutral-800 bg-neutral-950/60 px-2 py-1.5">
      <div className="flex flex-wrap items-center gap-1.5">
        <code className="text-xs text-neutral-100">{fork.fork_id}</code>
        <Badge tone={statusTone(fork.status)}>{t(fork.status)}</Badge>
        <span className="text-[11px] text-neutral-500">
          {fork.mode} · {t('已汇聚 {{n}}', { n: fork.settled_count })}
        </span>
      </div>
      <div className="mt-1 text-[11px] text-neutral-500">
        {t('父会话')}：<code className="break-all">{fork.parent_session}</code>
      </div>
      {fork.result && <div className="mt-0.5 text-[11px] text-neutral-500">{fork.result}</div>}
      <ul className="mt-1 space-y-0.5">
        {members.map((member) => (
          <li key={member.task_id} className="flex flex-col gap-0.5 border-t border-neutral-800/60 pt-0.5">
            <span className="flex flex-wrap items-center gap-1.5">
              <code className="text-[11px] text-neutral-300">{member.task_id}</code>
              {member.status === null ? (
                <Badge tone="muted">{t('未落任务行')}</Badge>
              ) : (
                <Badge tone={statusTone(member.status)}>{t(member.status)}</Badge>
              )}
            </span>
            <code className="break-all text-[11px] text-neutral-500">{member.session_key}</code>
          </li>
        ))}
      </ul>
    </li>
  )
}

function RunDetail({ detail }: { detail: RunsGetPayload }) {
  const { t } = useTranslation()
  // 旧版后端尚无关联投影字段时按空集合渲染，不让详情页整页报错。
  const forks = detail.forks ?? []
  const events = detail.events ?? []
  return (
    <div>
      <Row label={t('运行 ID')}>
        <code className="break-all">{detail.run_id}</code>
      </Row>
      <Row label={t('工作流')}>{detail.workflow ?? t('未记录')}</Row>
      <Row label={t('触发事件')}>
        <code className="break-all">{detail.trigger_event_id ?? t('未记录')}</code>
      </Row>
      <Row label={t('归属会话')}>
        <code className="break-all">{detail.session ?? t('未记录')}</code>
      </Row>
      <Row label={t('任务状态')}>
        <Badge tone={statusTone(detail.task_status)}>{t(detail.task_status)}</Badge>
      </Row>
      <Row label={t('intent')}>{detail.intent}</Row>
      {detail.replay_of && (
        <Row label={t('重放自')}>
          <code className="break-all">{detail.replay_of}</code>
          {detail.attempt !== null && <span className="text-neutral-500">（{t('第 {{n}} 次', { n: detail.attempt })}）</span>}
        </Row>
      )}

      <p className="mt-3 text-xs text-neutral-500">{t('fork 谱系（{{n}}）', { n: forks.length })}</p>
      {forks.length === 0 ? (
        <Empty>{t('本次运行没有 fork')}</Empty>
      ) : (
        <ul className="mt-1 space-y-1.5">
          {forks.map((fork) => (
            <ForkBlock key={fork.fork_id} fork={fork} />
          ))}
        </ul>
      )}

      <p className="mt-3 text-xs text-neutral-500">{t('账本事件（{{n}}）', { n: detail.event_count ?? events.length })}</p>
      <ul className="mt-1 max-h-72 space-y-1 overflow-auto">
        {events.map((raw, index) => {
          const event = parseEvent(raw)
          return (
            <li key={index} className="rounded border border-neutral-800 bg-neutral-950/60 px-2 py-1">
              {event ? (
                <>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <code className="text-[11px] text-neutral-200">{event.kind}</code>
                    <span className="text-[11px] text-neutral-500">{event.ts}</span>
                  </div>
                  {event.payload !== undefined && (
                    <pre className="mt-0.5 break-all whitespace-pre-wrap text-[11px] text-neutral-500">
                      {typeof event.payload === 'string' ? event.payload : JSON.stringify(event.payload)}
                    </pre>
                  )}
                </>
              ) : (
                <pre className="break-all whitespace-pre-wrap text-[11px] text-neutral-400">{raw}</pre>
              )}
            </li>
          )
        })}
      </ul>
    </div>
  )
}

export function RunsPage() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [state, setState] = useState('unfinished')
  const [selectedId, setSelectedId] = useState('')
  const [opError, setOpError] = useState('')

  const listQuery = useQuery({
    queryKey: ['runs', state],
    queryFn: () => runsList(state),
    retry: false,
    refetchInterval: 10_000,
  })
  const detailQuery = useQuery({
    queryKey: ['runs', 'detail', selectedId],
    queryFn: () => runsGet(selectedId),
    enabled: selectedId !== '',
    retry: false,
  })

  const cancelMutation = useMutation({
    mutationFn: (input: { runId: string; force: boolean }) => runsCancel(input.runId, input.force),
    onSuccess: async () => {
      setOpError('')
      await queryClient.invalidateQueries({ queryKey: ['runs'] })
    },
    onError: (error) => setOpError(errorText(error)),
  })
  const replayMutation = useMutation({
    mutationFn: (runId: string) => runsReplay(runId),
    onSuccess: async () => {
      setOpError('')
      await queryClient.invalidateQueries({ queryKey: ['runs'] })
    },
    onError: (error) => setOpError(errorText(error)),
  })

  const runs = listQuery.data?.runs ?? []

  return (
    <div className="grid gap-3 lg:grid-cols-[1fr_380px]">
      <Panel
        title={listQuery.data ? t('运行（{{n}}）', { n: runs.length }) : t('运行')}
        actions={
          <select
            value={state}
            onChange={(event) => setState(event.target.value)}
            className="rounded border border-neutral-700 bg-neutral-950 px-2 py-1 text-xs text-neutral-100"
            aria-label={t('状态过滤')}
          >
            {STATES.map((value) => (
              <option key={value} value={value}>{value}</option>
            ))}
          </select>
        }
      >
        {listQuery.isLoading && <Loading />}
        {listQuery.isError && <ErrorAlert>{errorText(listQuery.error)}</ErrorAlert>}
        {listQuery.data && runs.length === 0 && <Empty>{t('没有运行记录')}</Empty>}
        <ul className="space-y-1.5">
          {runs.map((run, index) => {
            const id = runIdOf(run)
            const status = statusOf(run)
            const active = id !== '' && id === selectedId
            return (
              <li key={id || index}>
                <button
                  type="button"
                  onClick={() => setSelectedId(id)}
                  className={`flex w-full flex-wrap items-center gap-2 rounded border px-2.5 py-2 text-left transition-colors ${
                    active ? 'border-emerald-700 bg-emerald-950/40' : 'border-neutral-800 bg-neutral-900 hover:bg-neutral-800'
                  }`}
                >
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <code className="break-all text-xs text-neutral-100">{id}</code>
                    {typeof run.session === 'string' && (
                      <code className="break-all text-[11px] text-neutral-500">{run.session}</code>
                    )}
                  </span>
                  {status !== '' && <Badge tone={statusTone(status)}>{t(status)}</Badge>}
                  <span className="ml-auto flex items-center gap-1.5">
                    {status !== '' && !TERMINAL_STATUSES.includes(status) && (
                      <Btn
                        tone="danger"
                        disabled={cancelMutation.isPending}
                        onClick={(event) => {
                          event.stopPropagation()
                          cancelMutation.mutate({ runId: id, force: false })
                        }}
                      >
                        {t('取消')}
                      </Btn>
                    )}
                    <Btn
                      tone="ghost"
                      disabled={replayMutation.isPending}
                      onClick={(event) => {
                        event.stopPropagation()
                        replayMutation.mutate(id)
                      }}
                    >
                      {t('重放')}
                    </Btn>
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
        {opError && <ErrorAlert>{opError}</ErrorAlert>}
      </Panel>

      <Panel title={t('运行详情')}>
        {selectedId === '' ? (
          <Empty>{t('从左侧选择一次运行')}</Empty>
        ) : detailQuery.isLoading ? (
          <Loading />
        ) : detailQuery.isError ? (
          <ErrorAlert>{errorText(detailQuery.error)}</ErrorAlert>
        ) : detailQuery.data ? (
          <RunDetail detail={detailQuery.data} />
        ) : null}
      </Panel>
    </div>
  )
}
