// 账号详情里的「当前 peers」：该渠道账号下已有哪些外部对话目标。
// 数据取 sessions.list 的 source 投影（#929）；旧网关没有 source 时
// 由 lib/channelPeers 按五段会话键回退。归档会话不算「当前」。

import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { sessionsList } from '../api/commands'
import type { ChannelPeer } from '../lib/channelPeers'
import { channelPeers } from '../lib/channelPeers'
import { relativeTime } from '../lib/sessionLabel'
import { Badge, ErrorAlert, errorText } from './ui'

const CONVERSATION_TYPE_LABELS: Record<string, string> = {
  p2p: '私聊',
  group: '群聊',
  local: '本地',
  unknown: '未知',
}

function typeTone(type: string): 'info' | 'ok' | 'muted' {
  if (type === 'group') return 'info'
  if (type === 'p2p') return 'ok'
  return 'muted'
}

function PeerRow({ peer }: { peer: ChannelPeer }) {
  const { t, i18n } = useTranslation()
  const label = CONVERSATION_TYPE_LABELS[peer.conversationType] ?? '未知'
  const meta = [
    ...peer.agents,
    t('{{n}} 个会话', { n: peer.sessionCount }),
    relativeTime(peer.lastActiveAt, i18n.language),
  ].filter((part) => part !== '')
  return (
    <li className="flex flex-wrap items-center gap-1.5 text-[11px]">
      <Badge tone={typeTone(peer.conversationType)}>{t(label)}</Badge>
      <code className="min-w-0 break-all font-mono text-neutral-200" title={peer.peer}>
        {peer.peer}
      </code>
      {peer.title && (
        <span className="text-neutral-400" title={peer.title}>
          {peer.title}
        </span>
      )}
      <span className="ml-auto text-neutral-500">{meta.join(' · ')}</span>
    </li>
  )
}

export function AccountPeers({ channel, accountId }: { channel: string; accountId: string }) {
  const { t } = useTranslation()
  // 与概览画布共用 ['sessions', null] 缓存；缺省 status 含 active/dormant/archived，
  // 归档由 channelPeers 过滤（这里只问「当前」）。
  const query = useQuery({ queryKey: ['sessions', null], queryFn: () => sessionsList(), retry: false })
  if (query.isLoading) return <p className="text-[11px] text-neutral-500">{t('加载 peers…')}</p>
  if (query.isError) return <ErrorAlert>{errorText(query.error)}</ErrorAlert>
  const peers = channelPeers(query.data?.entries ?? [], channel, accountId)
  return (
    <section className="space-y-1 border-t border-neutral-800 pt-1.5">
      <h3 className="text-[11px] text-neutral-400">{t('当前 peers（{{n}}）', { n: peers.length })}</h3>
      {peers.length === 0 ? (
        <p className="text-[11px] text-neutral-500">{t('暂无 peer（该账号收到消息后出现）。')}</p>
      ) : (
        <ul className="space-y-1">
          {peers.map((peer) => (
            <PeerRow key={peer.peer} peer={peer} />
          ))}
        </ul>
      )}
      <p className="text-[10px] text-neutral-600">
        {t('来自 sessions.list 的未归档外部会话；一个 peer 是一条对话目标，旧网关无 source 时按会话键回退。')}
      </p>
    </section>
  )
}
