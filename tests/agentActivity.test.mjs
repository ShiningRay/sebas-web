import test from 'node:test'
import assert from 'node:assert/strict'
import { AgentActivityTracker, agentIdFromSessionKey, formatModelLabel } from '../src/lib/agentActivity.ts'

function wire(type, payload) {
  return { type, parsed: { type, ts: '2026-12-25T00:00:00Z', payload } }
}

test('agentIdFromSessionKey 覆盖渠道、编排与内部会话键', () => {
  assert.equal(agentIdFromSessionKey('agent:main:local:tui:web'), 'main')
  assert.equal(agentIdFromSessionKey('agent:coder:acc1:lark:ou_x:c2c'), 'coder')
  assert.equal(agentIdFromSessionKey('agent:main:engine:orchestration'), 'main')
  assert.equal(agentIdFromSessionKey('agent:bot:internal:fork:fork:abcd:m1'), 'bot')
  assert.equal(agentIdFromSessionKey('agent:ops:internal:subagent:task-1'), 'ops')
  assert.equal(agentIdFromSessionKey('agent:ops:hooks:webhook:deploy'), 'ops')
  assert.equal(agentIdFromSessionKey('unknown:main:x:y'), null)
  assert.equal(agentIdFromSessionKey('agent:'), null)
  assert.equal(agentIdFromSessionKey('agent::local:tui:web'), null)
})

test('formatModelLabel 拼接 provider/model', () => {
  assert.equal(formatModelLabel('anthropic', 'claude-x'), 'anthropic/claude-x')
  assert.equal(formatModelLabel('', 'bare-model'), 'bare-model')
  assert.equal(formatModelLabel('openai', ''), 'openai')
  assert.equal(formatModelLabel(null, null), null)
})

test('batch.started/settled 驱动单会话与多会话聚合，快照引用稳定', () => {
  const t = new AgentActivityTracker()
  assert.equal(t.getAgentActivity('main'), null)
  assert.equal(t.getAgentActivity('main'), t.getAgentActivity('main'))

  assert.equal(t.applyEvent(wire('event.batch.started', { session_key: 'agent:main:a:lark:u1', batch_id: 'b1' }), 1000), true)
  assert.equal(t.applyEvent(wire('event.batch.started', { session_key: 'agent:main:internal:subagent:s1', batch_id: 'b2' }), 1100), true)
  assert.equal(t.getAgentActivity('other'), null)

  const agg = t.getAgentActivity('main')
  assert.equal(agg.count, 2)
  assert.deepEqual(agg.sessionKeys, ['agent:main:a:lark:u1', 'agent:main:internal:subagent:s1'])
  // 缓存引用稳定：未变更时重复读取返回同一对象
  assert.equal(t.getAgentActivity('main'), agg)

  // 重复 started 幂等：since 不变
  t.applyEvent(wire('event.batch.started', { session_key: 'agent:main:a:lark:u1', batch_id: 'b1' }), 1200)
  assert.equal(t.getSessionActivity('agent:main:a:lark:u1').since, 1000)
  assert.equal(t.getSessionActivity('agent:main:a:lark:u1').verifiedAt, 1200)

  assert.equal(t.applyEvent(wire('event.batch.settled', { session_key: 'agent:main:a:lark:u1', batch_id: 'b1' }), 2000), true)
  assert.equal(t.getAgentActivity('main').count, 1)
  assert.equal(t.getSessionActivity('agent:main:a:lark:u1'), null)
  assert.equal(t.getAgentActivity('main').agentId, 'main')
})

test('陈旧 batch.settled 不误删新批次', () => {
  const t = new AgentActivityTracker()
  t.applyEvent(wire('event.batch.started', { session_key: 'agent:main:a:lark:u1', batch_id: 'old' }), 1000)
  t.applyEvent(wire('event.batch.settled', { session_key: 'agent:main:a:lark:u1', batch_id: 'old' }), 1100)
  t.applyEvent(wire('event.batch.started', { session_key: 'agent:main:a:lark:u1', batch_id: 'new' }), 1200)
  // 模拟旧批次迟到 settled
  assert.equal(t.applyEvent(wire('event.batch.settled', { session_key: 'agent:main:a:lark:u1', batch_id: 'old' }), 1300), false)
  assert.equal(t.getSessionActivity('agent:main:a:lark:u1').batchId, 'new')
  // 当前批次的 settled 正常清除
  assert.equal(t.applyEvent(wire('event.batch.settled', { session_key: 'agent:main:a:lark:u1', batch_id: 'new' }), 1400), true)
  assert.equal(t.getSessionActivity('agent:main:a:lark:u1'), null)
})

test('setModel 只给活跃会话打模型标签，不创建或提前删除批次', () => {
  const t = new AgentActivityTracker()
  assert.equal(t.setModel('agent:main:a:lark:u1', 'p/m'), false)
  assert.equal(t.getSessionActivity('agent:main:a:lark:u1'), null)

  t.applyEvent(wire('event.batch.started', { session_key: 'agent:main:a:lark:u1', batch_id: 'b1' }), 1000)
  assert.equal(t.setModel('agent:main:a:lark:u1', 'p/m'), true)
  assert.equal(t.getAgentActivity('main').model, 'p/m')
  // 模型标签变化不刷新 batch 的 verifiedAt（工具期无 LLM 事件也能靠对账区分）
  assert.equal(t.getSessionActivity('agent:main:a:lark:u1').verifiedAt, 1000)

  assert.equal(t.setModel('agent:main:a:lark:u1', null), true)
  assert.equal(t.getAgentActivity('main').model, null)
  assert.notEqual(t.getSessionActivity('agent:main:a:lark:u1'), null)
})

test('reconcileSession 以 in_flight 为准清除丢 settled 的会话、补捞漏 started 的会话', () => {
  const t = new AgentActivityTracker()
  t.applyEvent(wire('event.batch.started', { session_key: 'agent:main:a:lark:u1', batch_id: 'b1' }), 1000)
  // 超时出现在 stale 列表
  assert.deepEqual(t.staleSessionKeys(61_000, 60_000), ['agent:main:a:lark:u1'])
  // 对账确认仍在跑：保留并刷新 verifiedAt，移出 stale 列表
  t.reconcileSession('agent:main:a:lark:u1', 'b1', 62_000)
  assert.deepEqual(t.staleSessionKeys(70_000, 60_000), [])
  // 对账确认不在跑：清除
  assert.equal(t.reconcileSession('agent:main:a:lark:u1', null, 130_000), true)
  assert.equal(t.getAgentActivity('main'), null)

  // 补捞页面刷新后错过 started 的在途会话（含内部键）
  assert.equal(t.reconcileSession('agent:ops:hooks:webhook:deploy', 'b-remote', 140_000), true)
  assert.equal(t.getAgentActivity('ops').count, 1)
  assert.equal(t.getSessionActivity('agent:ops:hooks:webhook:deploy').batchId, 'b-remote')
})

test('pruneIdle 仅清硬超时未核实的会话', () => {
  const t = new AgentActivityTracker()
  t.applyEvent(wire('event.batch.started', { session_key: 'agent:a:x:y:z', batch_id: 'b1' }), 0)
  t.applyEvent(wire('event.batch.started', { session_key: 'agent:b:x:y:z', batch_id: 'b2' }), 50_000)
  const removed = t.pruneIdle(100_000, 80_000)
  assert.deepEqual(removed, ['agent:a:x:y:z'])
  assert.equal(t.getAgentActivity('a'), null)
  assert.equal(t.getAgentActivity('b').count, 1)
})

test('兼容 llm.request.* 事件：只清模型不提前结束批次', () => {
  const t = new AgentActivityTracker()
  t.applyEvent(wire('event.llm.request.started', { session_key: 'agent:main:a:lark:u1', provider: 'p', model: 'm1' }), 1000)
  assert.equal(t.getAgentActivity('main').model, 'p/m1')
  t.applyEvent(wire('event.llm.request.completed', { session_key: 'agent:main:a:lark:u1' }), 1500)
  assert.notEqual(t.getSessionActivity('agent:main:a:lark:u1'), null)
  assert.equal(t.getAgentActivity('main').model, null)
});
