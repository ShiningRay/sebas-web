// 渠道账号的「当前 peers」聚合：一个 peer 就是该账号下一个外部对话目标
// （私聊对方 / 群 / 邮箱地址），口径与主仓会话键第五段一致。
//
// 数据源是 sessions.list 的 entries：优先用 #929 的 source 投影（带标题与
// conversation_type）；旧网关不返回 source 时按五段会话键回退，规则对齐主仓
// SessionKey.source_parts（internal / hooks 账号与内部渠道不算外部会话）。
// 归档会话不是「当前」，不参与聚合。

import type { SessionEntry, SessionSource } from '../api/types'
import { parseSessionKey } from './sessionLabel'

export interface ChannelPeer {
  peer: string
  title: string | null
  conversationType: string
  agents: string[]
  sessionCount: number
  lastActiveAt: string
}

// 主仓 src/platform/store/session_query_store.cr 的同名常量。
const INTERNAL_ACCOUNTS = new Set(['internal', 'hooks'])
const INTERNAL_CHANNELS = new Set(['subagent', 'fork', 'collaboration'])

type PeerSource = Pick<
  SessionSource,
  'channel_type' | 'account_id' | 'conversation_id' | 'conversation_type' | 'title'
>

// source 缺失时从会话键回退：只认五段键里的普通渠道会话，不比 source 多猜字段。
function fallbackSource(entry: SessionEntry): PeerSource | null {
  if (entry.kind !== 'user') return null
  const parts = parseSessionKey(entry.session_key)
  if (parts.kind !== 'channel') return null
  if (INTERNAL_ACCOUNTS.has(parts.account) || INTERNAL_CHANNELS.has(parts.channel)) return null
  return {
    channel_type: parts.channel,
    account_id: parts.account,
    conversation_id: parts.peer,
    conversation_type: '',
    title: null,
  }
}

function sourceOf(entry: SessionEntry): PeerSource | null {
  const source = entry.source
  if (source) return source
  return fallbackSource(entry)
}

function timeOf(iso: string): number {
  const ms = Date.parse(iso)
  return Number.isNaN(ms) ? 0 : ms
}

// 一个 channel/account 下当前（非归档）的 peers，按最近活跃倒序；
// last_active_at 解析不了按 0 处理，同刻按 peer 字典序，结果稳定。
export function channelPeers(
  entries: readonly SessionEntry[],
  channel: string,
  accountId: string,
): ChannelPeer[] {
  const byPeer = new Map<string, ChannelPeer>()
  for (const entry of entries) {
    if (entry.kind !== 'user' || entry.status === 'archived') continue
    const source = sourceOf(entry)
    if (!source) continue
    if (source.channel_type !== channel || source.account_id !== accountId) continue
    const peer = source.conversation_id
    if (!peer) continue
    const existing = byPeer.get(peer)
    if (!existing) {
      byPeer.set(peer, {
        peer,
        title: source.title || null,
        conversationType: source.conversation_type,
        agents: entry.agent_id ? [entry.agent_id] : [],
        sessionCount: 1,
        lastActiveAt: entry.last_active_at,
      })
      continue
    }
    existing.sessionCount += 1
    if (entry.agent_id && !existing.agents.includes(entry.agent_id)) existing.agents.push(entry.agent_id)
    if (!existing.title && source.title) existing.title = source.title
    if ((!existing.conversationType || existing.conversationType === 'unknown') && source.conversation_type) {
      existing.conversationType = source.conversation_type
    }
    if (timeOf(entry.last_active_at) > timeOf(existing.lastActiveAt)) existing.lastActiveAt = entry.last_active_at
  }
  return [...byPeer.values()].sort((a, b) => {
    const diff = timeOf(b.lastActiveAt) - timeOf(a.lastActiveAt)
    return diff !== 0 ? diff : a.peer.localeCompare(b.peer)
  })
}
