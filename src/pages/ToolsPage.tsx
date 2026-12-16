// 工具视图：tools.list（匿名只读，报 turn 期真值 + allow 差集口径）。
// agent 省略取 main；included=false 的行给出 excluded_by 原因词表。

import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { agentsList, toolsList } from '../api/commands'
import { Badge, Empty, ErrorAlert, Loading, Panel, errorText } from '../components/ui'

const SIDE_EFFECT_TONES: Record<string, 'ok' | 'warn' | 'error' | 'muted' | 'info'> = {
  read_only: 'ok',
  network_read: 'info',
  file_write: 'warn',
  net_write: 'warn',
  irreversible: 'error',
}

export function ToolsPage() {
  const { t } = useTranslation()
  const agentsQuery = useQuery({ queryKey: ['agents'], queryFn: agentsList })
  const [agent, setAgent] = useState('')
  const query = useQuery({
    queryKey: ['tools', agent],
    queryFn: () => toolsList(agent || undefined),
  })

  const payload = query.data
  const allow = payload?.allow.normalized

  return (
    <div className="space-y-3">
      <Panel
        title={payload ? t('工具面 · agent {{agent}}', { agent: payload.agent }) : t('工具面')}
        actions={
          <select
            value={agent}
            onChange={(event) => setAgent(event.target.value)}
            className="rounded border border-neutral-700 bg-neutral-950 px-2 py-1 text-xs text-neutral-100"
            aria-label={t('选择 agent')}
          >
            <option value="">{t('main（缺省）')}</option>
            {(agentsQuery.data?.agents ?? []).map((entry) => (
              <option key={entry.id} value={entry.id}>{entry.id}</option>
            ))}
          </select>
        }
      >
        {query.isLoading && <Loading />}
        {query.isError && <ErrorAlert>{errorText(query.error)}</ErrorAlert>}
        {payload && (
          <>
            <p className="mb-2 text-[11px] text-neutral-500">
              {t('allow 原文：{{raw}} · 归一化：{{normalized}} · 生效 {{active}} / 全集 {{total}}', {
                raw: payload.allow.raw.join(', '),
                normalized: typeof allow === 'string' ? allow : (allow as string[]).join(', '),
                active: payload.tools.filter((tool) => tool.included).length,
                total: payload.tools.length,
              })}
            </p>
            {payload.tools.length === 0 && <Empty>{t('没有工具')}</Empty>}
            <ul className="space-y-1">
              {payload.tools.map((tool) => (
                <li key={tool.name} className="flex flex-wrap items-center gap-2 rounded border border-neutral-800 bg-neutral-900 px-2.5 py-1.5">
                  <code className="text-xs text-neutral-100">{tool.name}</code>
                  <Badge tone="muted">{tool.source}</Badge>
                  <Badge tone={SIDE_EFFECT_TONES[tool.side_effect] ?? 'muted'}>{tool.side_effect}</Badge>
                  <Badge tone={tool.risk === 'high' ? 'error' : tool.risk === 'medium' ? 'warn' : 'muted'}>
                    risk {tool.risk}
                  </Badge>
                  {tool.included ? (
                    <Badge tone="ok">{t('生效')}</Badge>
                  ) : (
                    <Badge tone="warn">{t('被裁 · {{reason}}', { reason: tool.excluded_by ?? 'unknown' })}</Badge>
                  )}
                </li>
              ))}
            </ul>
          </>
        )}
      </Panel>
      {payload && payload.excluded.length > 0 && (
        <Panel title={t('装配期排除（Face#excluded）')}>
          <ul className="space-y-1">
            {payload.excluded.map((entry) => (
              <li key={entry.name} className="flex flex-wrap items-center gap-2 text-xs">
                <code className="text-neutral-200">{entry.name}</code>
                <Badge tone="muted">{entry.source}</Badge>
                <span className="text-[11px] text-neutral-400">{entry.reason}</span>
              </li>
            ))}
          </ul>
        </Panel>
      )}
    </div>
  )
}
