import test from 'node:test'
import assert from 'node:assert/strict'
import {
  approvalBrief,
  approvalRemainingSeconds,
  countApprovalsByRunId,
  partitionApprovalsForSession,
  removePendingApproval,
} from '../src/lib/approvals.ts'

function item(id, runId, deadline = '2026-12-25T10:00:00.000Z') {
  return { id, tool: 'command.exec', args: 'mode: argv\\ncwd: .\\ncommand: ls', run_id: runId, deadline, deny_only: false }
}

test('partitionApprovalsForSession 按 run_id === session_key 归到当前会话，其余归 others 不丢项', () => {
  const sk = 'agent:main:local:tui:operator'
  const a = item('a', sk, '2026-12-25T10:01:00Z')
  const b = item('b', sk, '2026-12-25T10:00:00Z')
  const proc = item('c', 'processes:42')
  const skill = item('d', 'skill-review:agent:main:local:tui:operator')
  const other = item('e', 'agent:main:local:tui:other')

  const part = partitionApprovalsForSession([a, proc, b, skill, other], sk)
  assert.deepEqual(part.current.map((x) => x.id), ['b', 'a']) // deadline 升序（最紧急在前）
  assert.deepEqual(part.others.map((x) => x.id).sort(), ['c', 'd', 'e'])
  assert.equal(part.current.length + part.others.length, 5)

  // 未选会话 / 空列表：全部进 others，不隐藏
  assert.equal(partitionApprovalsForSession([a, proc], null).others.length, 2)
  assert.deepEqual(partitionApprovalsForSession(null, sk), { current: [], others: [] })
  assert.deepEqual(partitionApprovalsForSession(undefined, undefined), { current: [], others: [] })
})

test('同 deadline 按 id 稳定排序，非法 deadline 排最后', () => {
  const sk = 's1'
  const part = partitionApprovalsForSession(
    [item('z', sk), item('a', sk), item('bad', sk, 'not-a-date')],
    sk,
  )
  assert.deepEqual(part.current.map((x) => x.id), ['a', 'z', 'bad'])
})

test('countApprovalsByRunId 聚合同会话多条审批', () => {
  const counts = countApprovalsByRunId([item('1', 's1'), item('2', 's1'), item('3', 'processes:9')])
  assert.equal(counts.get('s1'), 2)
  assert.equal(counts.get('processes:9'), 1)
  assert.equal(counts.get('missing'), undefined)
  assert.equal(countApprovalsByRunId(undefined).size, 0)
})

test('approvalRemainingSeconds 向上取整、超时归零、非法日期返回 null', () => {
  const now = Date.parse('2026-12-25T10:00:00Z')
  assert.equal(approvalRemainingSeconds({ deadline: new Date(now + 240_400).toISOString() }, now), 241)
  assert.equal(approvalRemainingSeconds({ deadline: new Date(now + 240_000).toISOString() }, now), 240)
  assert.equal(approvalRemainingSeconds({ deadline: new Date(now - 1).toISOString() }, now), 0)
  assert.equal(approvalRemainingSeconds({ deadline: 'invalid' }, now), null)
})

test('approvalBrief 提取 command: 行并截断长文本，非命令摘要压平空白', () => {
  assert.equal(approvalBrief({ args: 'mode: argv\ncwd: .\ncommand: git status' }), 'git status')
  assert.equal(approvalBrief({ args: 'mode: argv\ncommand: ' + 'x'.repeat(50) }).length, 41)
  assert.equal(approvalBrief({ args: 'terminate   process\npid=42' }), 'terminate process pid=42')
})

test('removePendingApproval 只移除已确认决策项并保留其余字段', () => {
  const data = { pending: [item('1', 's1'), item('2', 's1')] }
  const next = removePendingApproval(data, '1')
  assert.deepEqual(next?.pending.map((x) => x.id), ['2'])
  assert.equal(data.pending.length, 2) // 不改原对象
  assert.equal(removePendingApproval(undefined, '1'), undefined)
})
