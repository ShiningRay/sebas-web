// 会话聊天内的审批提示与决策（2026-12-25 用户要求「审批提示显示在聊天会话中」）：
// - 当前会话（item.run_id === session_key）的待决审批以内联卡片出现在转录末尾，
//   不离开聊天页即可批准 / 拒绝；deny_only 只渲染拒绝按钮（与 ApprovalsPage 同约束）。
// - 不属于当前会话（其他会话或非会话 run_id 如 processes:<id>）的待审批收进
//   OtherApprovalsBanner，绝不静默隐藏；会话列表侧用 ⚑ 计数徽标提示。
// - 决策走既有 approvals.approve / approvals.deny（Bearer token）；成功先从缓存移除
//   再 invalidate 对账，失败（含超时后 404 no pending approval）回显服务端原文，不伪造成功。

import { useEffect, useRef, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { approvalsApprove, approvalsDeny } from '../api/commands'
import type { ApprovalItem, ApprovalsPendingPayload, SessionEntry } from '../api/types'
import { approvalActions } from '../lib/semantics'
import { approvalBrief, approvalRemainingSeconds, removePendingApproval } from '../lib/approvals'
import { Badge, Btn, errorText } from './ui'

export function SessionApprovalsList({
  items,
  onDecided,
}: {
  items: ApprovalItem[]
  onDecided?: () => void
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [now, setNow] = useState<number>(() => Date.now())
  const [notice, setNotice] = useState('')
  const expiredRef = useRef<Set<string>>(new Set())

  // 只在有待审批时刷新倒计时，空闲会话不产生额外渲染。
  // 首次立即用 0ms setTimeout 校准一次（组件空列表挂载后 now 初值可能偏旧），
  // 之后每 1s 走 interval；更新都放在异步回调里，不触发同步 effect setState。
  useEffect(() => {
    if (items.length === 0) return
    const immediate = setTimeout(() => setNow(Date.now()), 0)
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => {
      clearTimeout(immediate)
      clearInterval(timer)
    }
  }, [items.length])

  // 本地倒计时归零后主动对账一次（服务端 timeout deny 后移除 pending），每个 id 只触发一次。
  useEffect(() => {
    const alive = new Set<string>()
    let crossed = false
    for (const item of items) {
      alive.add(item.id)
      const rem = approvalRemainingSeconds(item, now)
      if (rem === 0 && !expiredRef.current.has(item.id)) {
        expiredRef.current.add(item.id)
        crossed = true
      }
    }
    for (const id of [...expiredRef.current]) {
      if (!alive.has(id)) expiredRef.current.delete(id)
    }
    if (crossed) void queryClient.invalidateQueries({ queryKey: ['approvals'] })
  }, [items, now, queryClient])

  const decide = useMutation({
    mutationFn: async ({ item, action }: { item: ApprovalItem; action: 'approve' | 'deny' }) => {
      if (!approvalActions(item).includes(action)) throw new Error(t('该审批当前只允许 deny'))
      return action === 'approve' ? approvalsApprove(item.id) : approvalsDeny(item.id)
    },
    onMutate: () => setNotice(''),
    onSuccess: (_data, { item }) => {
      setNotice('')
      queryClient.setQueryData<ApprovalsPendingPayload>(['approvals'], (old) =>
        removePendingApproval(old, item.id),
      )
      void queryClient.invalidateQueries({ queryKey: ['approvals'] })
      onDecided?.()
    },
    onError: (error) => {
      // 超时/已被其他端裁决时服务端返回 404 原文；回显并立即对账让失效卡片消失。
      setNotice(t('审批决定未生效：{{error}}', { error: errorText(error) }))
      void queryClient.invalidateQueries({ queryKey: ['approvals'] })
    },
  })

  if (items.length === 0 && notice === '') return null

  return (
    <div data-testid="session-approvals" className="space-y-2 pb-1.5" aria-live="polite">
      {notice && (
        <div className="flex items-start justify-between gap-2 rounded border border-red-800/70 bg-red-950/30 px-2.5 py-1.5 text-[11px] text-red-200" role="alert">
          <span className="[overflow-wrap:anywhere]">{notice}</span>
          <button
            type="button"
            onClick={() => setNotice('')}
            className="shrink-0 text-neutral-400 hover:text-neutral-100"
            aria-label={t('关闭')}
          >
            ✕
          </button>
        </div>
      )}
      {items.map((item) => {
        const actions = approvalActions(item)
        const rem = approvalRemainingSeconds(item, now)
        const remLabel =
          rem === null ? item.deadline : rem === 0 ? t('已到期，正在结算') : t('剩余 {{n}}s', { n: rem })
        return (
          <div
            key={item.id}
            data-testid="session-approval-card"
            data-approval-id={item.id}
            className="rounded-lg border border-amber-700/70 bg-amber-950/20 px-3 py-2 text-xs"
          >
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="warn">⚑ {t('需要人工审批')}</Badge>
              <strong className="text-neutral-100">{item.tool}</strong>
              <Badge tone={item.deny_only ? 'warn' : 'muted'}>
                {item.deny_only ? t('仅可拒绝') : t('可批准')}
              </Badge>
              <span className="ml-auto text-[11px] text-amber-300/90">{remLabel}</span>
            </div>
            <pre className="mt-1.5 max-h-40 overflow-auto whitespace-pre-wrap rounded bg-neutral-950 px-2 py-1.5 text-[11px] text-neutral-200 [overflow-wrap:anywhere]">
              {item.args}
            </pre>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              {actions.includes('approve') && (
                <Btn
                  tone="primary"
                  disabled={decide.isPending}
                  onClick={() => decide.mutate({ item, action: 'approve' })}
                >
                  {t('批准')}
                </Btn>
              )}
              <Btn
                tone="danger"
                disabled={decide.isPending}
                onClick={() => decide.mutate({ item, action: 'deny' })}
              >
                {t('拒绝')}
              </Btn>
              <span className="text-[10px] text-neutral-500">deadline {item.deadline}</span>
            </div>
            <div className="mt-1 truncate font-mono text-[10px] text-neutral-600" title={item.id}>
              {item.id}
            </div>
          </div>
        )
      })}
    </div>
  )
}

export function OtherApprovalsBanner({
  others,
  entries,
  onSelectSession,
}: {
  others: ApprovalItem[]
  entries: SessionEntry[]
  onSelectSession: (entry: SessionEntry) => void
}) {
  const { t } = useTranslation()
  if (others.length === 0) return null
  return (
    <div
      data-testid="other-approvals-banner"
      className="mb-2 rounded border border-amber-800/60 bg-amber-950/20 px-2.5 py-1.5 text-[11px] text-amber-200"
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">⚑ {t('其他待审批（{{n}}）', { n: others.length })}</span>
        <a href="#/approvals" className="ml-auto text-amber-300 underline hover:text-amber-100">
          {t('全部审批')}
        </a>
      </div>
      <ul className="mt-1 max-h-24 space-y-1 overflow-y-auto">
        {others.map((item) => {
          const target = entries.find((entry) => entry.session_key === item.run_id)
          return (
            <li key={item.id} className="flex flex-wrap items-center gap-2">
              <span className="text-neutral-200">{item.tool}</span>
              <span className="max-w-64 text-neutral-300 [overflow-wrap:anywhere]" title={item.args}>
                {approvalBrief(item)}
              </span>
              {target ? (
                <button
                  type="button"
                  onClick={() => onSelectSession(target)}
                  className="text-emerald-300 underline hover:text-emerald-100"
                >
                  {t('前往该会话')}
                </button>
              ) : (
                <code className="text-[10px] text-neutral-400 [overflow-wrap:anywhere]">{item.run_id}</code>
              )}
            </li>
          )
        })}
      </ul>
    </div>
  )
}
