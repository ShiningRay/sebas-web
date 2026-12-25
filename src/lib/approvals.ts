// 会话内审批的纯函数（不碰 DOM / React / 网络，供 node --test 直测）。
//
// 归属口径：工具 L3 审批（Executor#irreversible_gate）把 ctx.session_key 作为
// run_id 传给 Approvals::Center，因此 command.exec 等工具审批的 run_id === session_key；
// 非工具来源（如 processes.terminate 传 "processes:<id>"、技能沉淀传 "skill-review:<key>"）
// run_id 不一定是会话键——一律归入 others，绝不丢弃或静默隐藏。

import type { ApprovalItem, ApprovalsPendingPayload } from '../api/types'

export interface SessionApprovalPartition {
  current: ApprovalItem[]
  others: ApprovalItem[]
}

function deadlineMs(item: ApprovalItem): number {
  const ms = Date.parse(item.deadline)
  return Number.isFinite(ms) ? ms : Number.POSITIVE_INFINITY
}

function byUrgency(a: ApprovalItem, b: ApprovalItem): number {
  const diff = deadlineMs(a) - deadlineMs(b)
  return diff !== 0 ? diff : a.id.localeCompare(b.id)
}

export function partitionApprovalsForSession(
  items: readonly ApprovalItem[] | null | undefined,
  sessionKey: string | null | undefined,
): SessionApprovalPartition {
  const list = items ?? []
  const current: ApprovalItem[] = []
  const others: ApprovalItem[] = []
  for (const item of list) {
    if (sessionKey && item.run_id === sessionKey) current.push(item)
    else others.push(item)
  }
  current.sort(byUrgency)
  others.sort(byUrgency)
  return { current, others }
}

// 会话列表「待审批」计数：按 run_id 聚合，调用方用 session_key 查表。
export function countApprovalsByRunId(items: readonly ApprovalItem[] | null | undefined): Map<string, number> {
  const counts = new Map<string, number>()
  for (const item of items ?? []) {
    counts.set(item.run_id, (counts.get(item.run_id) ?? 0) + 1)
  }
  return counts
}

// 距 deadline 的剩余整秒数：向上取整（剩 0.4s 也显示 1s，避免提前显示 0s 误导）；
// 已过 deadline 返回 0；deadline 非法返回 null（调用方显式展示原始时间）。
export function approvalRemainingSeconds(item: { deadline: string }, nowMs: number): number | null {
  const ms = Date.parse(item.deadline)
  if (!Number.isFinite(ms)) return null
  return Math.max(0, Math.ceil((ms - nowMs) / 1000))
}

// 提示条里区分多条同工具审批的简短摘要：优先取 command: 行内容，否则压平空白截断。
export function approvalBrief(item: { args: string }, maxChars = 40): string {
  const text = item.args ?? ''
  const cmdLine = [...text.split('\n')].reverse().find((line) => line.startsWith('command: '))
  const raw = (cmdLine ? cmdLine.slice('command: '.length) : text).replace(/\s+/g, ' ').trim()
  return raw.length > maxChars ? raw.slice(0, maxChars) + '…' : raw
}

// 仅在服务端确认决策成功（2xx）后调用：先从缓存移除该条让卡片立即消失，再触发 invalidate 对账。
// 失败路径不得调用——404 / 5xx 由调用方回显服务端原文。
export function removePendingApproval(
  data: ApprovalsPendingPayload | undefined,
  id: string,
): ApprovalsPendingPayload | undefined {
  if (!data) return data
  return { ...data, pending: data.pending.filter((item) => item.id !== id) }
}
