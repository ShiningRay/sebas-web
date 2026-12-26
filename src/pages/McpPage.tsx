// MCP 只读管理视图（M12-WP3 #1018）：两侧均只读，浏览器只访问 admin HTTP。
// - mcp.servers.list：当前 generation 的 server 状态、transport、协议版本、延迟、
//   最近错误、目录数量与发现错误；空配置 / degraded / 不可用分别展示。
// - mcp.bridge.tools.list：当前桥接工具全名、来源 server、风险、审批策略、schema 摘要、
//   可见性/排除原因；无写按钮、无启停、无直连 IPC/SQLite/外部 MCP server。

import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { mcpBridgeToolsList, mcpServerGet, mcpServersList } from '../api/commands'
import type { McpBridgeToolEntry, McpSchemaSummary, McpServerEntry } from '../api/types'
import { Badge, Empty, ErrorAlert, FieldTag, Loading, Panel, Row, errorText } from '../components/ui'

const STATE_TONES: Record<string, 'ok' | 'warn' | 'error' | 'muted' | 'info'> = {
  ready: 'ok',
  connecting: 'info',
  degraded: 'error',
  disabled: 'muted',
  stopped: 'muted',
}

function riskTone(risk: string | null | undefined): 'ok' | 'warn' | 'error' | 'muted' | 'info' {
  if (risk === 'high') return 'error'
  if (risk === 'medium') return 'warn'
  if (risk === 'low') return 'ok'
  return 'muted'
}

function schemaSummaryText(schema: McpSchemaSummary | null | undefined): string {
  if (schema === null || schema === undefined) return '未暴露'
  const parts: string[] = []
  parts.push(`type=${schema.type ?? '未暴露'}`)
  if (schema.properties === null || schema.properties === undefined) {
    parts.push('properties=未暴露')
  } else if (schema.properties.length === 0) {
    parts.push(`properties=[]${schema.property_count === null || schema.property_count === undefined ? '' : `(${schema.property_count})`}`)
  } else {
    const shown = schema.properties.slice(0, 6).join(', ')
    const suffix = schema.properties.length > 6 ? ', …' : ''
    parts.push(`properties=[${shown}${suffix}]`)
  }
  if (schema.required === null || schema.required === undefined) {
    parts.push('required=未暴露')
  } else if (schema.required.length > 0) {
    parts.push(`required=[${schema.required.slice(0, 6).join(', ')}]`)
  } else {
    parts.push('required=[]')
  }
  if (schema.bytes === null || schema.bytes === undefined) {
    parts.push('bytes=未暴露')
  } else {
    parts.push(`${schema.bytes}B`)
  }
  if (schema.digest) {
    parts.push(schema.digest.length > 28 ? `${schema.digest.slice(0, 27)}…` : schema.digest)
  } else {
    parts.push('digest=未暴露')
  }
  return parts.join(' · ')
}

function approvalCell(tool: McpBridgeToolEntry) {
  if (tool.approval_required === null || tool.approval_required === undefined) {
    return <FieldTag value={null} label="审批策略未暴露" />
  }
  const policy = tool.approval_policy ?? (tool.approval_required ? 'required' : 'none')
  return (
    <Badge tone={tool.approval_required ? 'warn' : 'muted'}>
      {policy}
      {tool.approval_required ? ' · L3' : ''}
    </Badge>
  )
}

function VisibilityCell({ tool }: { tool: McpBridgeToolEntry }) {
  const { t } = useTranslation()
  if (tool.visible === null || tool.visible === undefined) {
    return <FieldTag value={null} label="可见性未暴露" />
  }
  if (tool.visible) {
    return <Badge tone="ok">{t('可见')}</Badge>
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <Badge tone="warn">{t('已排除')}</Badge>
      <span className="text-[11px] text-neutral-400">
        {tool.excluded_reason ? tool.excluded_reason : t('原因未暴露')}
      </span>
    </span>
  )
}

function serverLastError(server: McpServerEntry): string {
  if (server.last_error === null || server.last_error === undefined) {
    return server.state === 'ready' ? '无最近错误' : '未提供最近错误'
  }
  return String(server.last_error)
}

function countCell(value: number | null | undefined) {
  if (value === null || value === undefined) return <FieldTag value={null} label="未暴露" />
  return <span>{String(value)}</span>
}

function ServerCard({ server }: { server: McpServerEntry }) {
  const { t } = useTranslation()
  const tone = STATE_TONES[server.state] ?? 'muted'
  const errors: string[] | undefined = server.discovery_errors
  const detailQuery = useQuery({
    queryKey: ['mcp', 'server', server.server_id],
    queryFn: () => mcpServerGet(server.server_id),
    retry: false,
    refetchInterval: 15_000,
  })
  const config = detailQuery.data?.config
  return (
    <li className="rounded border border-neutral-800 bg-neutral-900/70 px-3 py-2">
      <div className="mb-1 flex flex-wrap items-center gap-2">
        <code className="text-xs font-semibold text-neutral-100">{server.server_id}</code>
        <Badge tone={tone}>{server.state || t('状态未暴露')}</Badge>
        <Badge tone="muted">{server.transport || t('transport 未暴露')}</Badge>
        <Badge tone={server.enabled === true ? 'info' : 'muted'}>
          {server.enabled === true ? t('已启用') : server.enabled === false ? t('已禁用') : t('enabled 未暴露')}
        </Badge>
        <span className="text-[11px] text-neutral-500">
          {t('generation {{generation}}', { generation: String(server.generation ?? '未暴露') })}
        </span>
      </div>
      <div className="grid gap-x-6 sm:grid-cols-2">
        <Row label={t('协议版本')}>
          <FieldTag value={server.protocol_version ?? null} />
        </Row>
        <Row label={t('延迟 (ms)')}>
          <FieldTag value={server.latency_ms ?? null} />
        </Row>
        <Row label={t('最近错误')}>
          <span className={server.last_error ? 'text-red-300' : 'text-neutral-400'}>
            {serverLastError(server)}
          </span>
        </Row>
        <Row label={t('重连次数')}>
          <FieldTag value={server.reconnect_attempts ?? null} />
        </Row>
        <Row label={t('目录数量')}>
          <span className="inline-flex flex-wrap items-center gap-2 text-[11px]">
            <span>{t('工具')} {countCell(server.tool_count)}</span>
            <span>{t('资源')} {countCell(server.resource_count)}</span>
            <span>{t('模板')} {countCell(server.template_count)}</span>
            <span>{t('提示词')} {countCell(server.prompt_count)}</span>
          </span>
        </Row>
        <Row label={t('发现错误')}>
          {errors === undefined || errors === null ? (
            <FieldTag value={null} label="发现错误未暴露" />
          ) : errors.length === 0 ? (
            <span className="text-neutral-500">{t('无')}</span>
          ) : (
            <ul className="space-y-0.5 text-[11px] text-amber-200/90">
              {errors.map((error, index) => (
                <li key={`${server.server_id}-err-${index}`}>{error}</li>
              ))}
            </ul>
          )}
        </Row>
      </div>
      <div className="mt-2 border-t border-neutral-800 pt-2">
        <div className="mb-1 text-[11px] font-medium text-neutral-400">
          {t('配置摘要（只读；不含 URL 与凭据）')}
        </div>
        {detailQuery.isLoading && <Loading />}
        {detailQuery.isError && (
          <>
            <ErrorAlert>{errorText(detailQuery.error)}</ErrorAlert>
            <p className="mt-1.5 text-[11px] text-amber-300/80">
              {t('配置摘要不可用（unavailable）：未填默认值。')}
            </p>
          </>
        )}
        {detailQuery.data && config && (
          <div className="grid gap-x-6 sm:grid-cols-2">
            <Row label={t('工具策略')}>
              <FieldTag value={config.tool_policy} />
            </Row>
            <Row label={t('调用超时 (ms)')}>
              <FieldTag value={config.timeout_ms} />
            </Row>
            <Row label={t('最大并发调用')}>
              <FieldTag value={config.max_concurrent_calls} />
            </Row>
            <Row label={t('最大响应字节')}>
              <FieldTag value={config.max_response_bytes} />
            </Row>
            <Row label={t('空闲超时 (ms)')}>
              <FieldTag value={config.idle_timeout_ms} label="不适用" />
            </Row>
            <Row label={t('认证')}>
              {config.auth === null ? (
                <FieldTag value={null} label="未配置" />
              ) : (
                <span className="inline-flex flex-wrap items-center gap-1">
                  <Badge tone="info">{config.auth.mode}</Badge>
                  <Badge tone={config.auth.configured ? 'ok' : 'muted'}>
                    {config.auth.configured ? t('凭据已配置') : t('凭据未配置')}
                  </Badge>
                  <span className="text-[11px] text-neutral-400">
                    {config.auth.scopes.length > 0
                      ? config.auth.scopes.join(', ')
                      : t('无 scopes')}
                  </span>
                </span>
              )}
            </Row>
          </div>
        )}
        {detailQuery.data && !config && (
          <FieldTag value={null} label="配置摘要未暴露" />
        )}
      </div>
    </li>
  )
}

export function McpPage() {
  const { t } = useTranslation()
  const serversQuery = useQuery({
    queryKey: ['mcp', 'servers'],
    queryFn: mcpServersList,
    retry: false,
    refetchInterval: 15_000,
  })
  const toolsQuery = useQuery({
    queryKey: ['mcp', 'bridge-tools'],
    queryFn: () => mcpBridgeToolsList(),
    retry: false,
    refetchInterval: 15_000,
  })

  const servers = serversQuery.data?.servers
  const tools = toolsQuery.data?.tools
  const nonReady = servers?.some((server) => server.state !== 'ready') ?? false

  return (
    <div className="space-y-3">
      <Panel
        title={
          serversQuery.data
            ? t('MCP Client · 当前 generation {{generation}}', {
                generation: String(serversQuery.data.generation ?? '未暴露'),
              })
            : t('MCP Client 只读视图')
        }
      >
        <p className="mb-2 text-[11px] text-neutral-500">
          {t(
            '只读管理面：配置是唯一真相；浏览器只访问 admin HTTP，不直连 IPC / SQLite / 外部 MCP server，无启停或写入口。',
          )}
        </p>
        {serversQuery.isLoading && <Loading />}
        {serversQuery.isError && (
          <>
            <ErrorAlert>{errorText(serversQuery.error)}</ErrorAlert>
            <p className="mt-1.5 text-[11px] text-amber-300/80">
              {t('服务端不可用（unavailable）：未展示空态、0 或 healthy 值。')}
            </p>
          </>
        )}
        {serversQuery.data && (
          <>
            {nonReady && (
              <p className="mb-2 text-[11px] text-amber-300/80">
                {t('存在非 ready server（如 degraded/disabled）；目录数量是当前 generation 的实际值，不代表健康。')}
              </p>
            )}
            {servers && servers.length === 0 ? (
              <Empty>
                {t('未配置 MCP Client server（generation {{generation}}）', {
                  generation: String(serversQuery.data.generation ?? '未暴露'),
                })}
              </Empty>
            ) : (
              <ul className="space-y-2">
                {(servers ?? []).map((server) => (
                  <ServerCard key={server.server_id} server={server} />
                ))}
              </ul>
            )}
          </>
        )}
      </Panel>

      <Panel
        title={
          toolsQuery.data
            ? t('MCP 桥接工具 · 只读表（generation {{generation}}）', {
                generation: String(toolsQuery.data.generation ?? '未暴露'),
              })
            : t('MCP 桥接工具 · 只读表')
        }
      >
        {toolsQuery.isLoading && <Loading />}
        {toolsQuery.isError && (
          <>
            <ErrorAlert>{errorText(toolsQuery.error)}</ErrorAlert>
            <p className="mt-1.5 text-[11px] text-amber-300/80">
              {t('工具目录不可用（unavailable）：未展示空表或伪造可见性。')}
            </p>
          </>
        )}
        {toolsQuery.data && tools && tools.length === 0 && (
          <Empty>{t('当前 generation 没有可桥接的 MCP 工具')}</Empty>
        )}
        {toolsQuery.data && tools && tools.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="text-neutral-500">
                  <th className="px-2 py-1">{t('工具全名')}</th>
                  <th className="px-2 py-1">{t('来源 server')}</th>
                  <th className="px-2 py-1">{t('类型')}</th>
                  <th className="px-2 py-1">{t('风险')}</th>
                  <th className="px-2 py-1">{t('审批策略')}</th>
                  <th className="px-2 py-1">{t('schema 摘要')}</th>
                  <th className="px-2 py-1">{t('可见性 / 排除原因')}</th>
                </tr>
              </thead>
              <tbody>
                {tools.map((tool, index) => (
                  <tr key={`${tool.name}-${index}`} className="border-t border-neutral-800 align-top">
                    <td className="px-2 py-1.5">
                      <code className="break-all text-neutral-100">{tool.name}</code>
                      {tool.remote_name && tool.remote_name !== tool.name && (
                        <div className="text-[10px] text-neutral-500">{tool.remote_name}</div>
                      )}
                    </td>
                    <td className="px-2 py-1.5 text-neutral-300">
                      <FieldTag value={tool.server_id ?? null} />
                    </td>
                    <td className="px-2 py-1.5">
                      <Badge tone={tool.kind === 'generic' ? 'info' : 'muted'}>{tool.kind}</Badge>
                    </td>
                    <td className="px-2 py-1.5">
                      {tool.risk === null || tool.risk === undefined ? (
                        <FieldTag value={null} label="风险未暴露" />
                      ) : (
                        <Badge tone={riskTone(tool.risk)}>{tool.risk}</Badge>
                      )}
                    </td>
                    <td className="px-2 py-1.5">{approvalCell(tool)}</td>
                    <td className="px-2 py-1.5 font-mono text-[11px] text-neutral-300">
                      {schemaSummaryText(tool.schema_summary)}
                    </td>
                    <td className="px-2 py-1.5">
                      <VisibilityCell tool={tool} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="mt-2 text-[11px] text-neutral-500">
          {t(
            'MCP 工具默认 default-deny：仅当目标 Agent 的 tools.allow 精确列出工具全名时才可调用；本表只展示当前 generation 桥接投影与排除原因。',
          )}
        </p>
      </Panel>
    </div>
  )
}
