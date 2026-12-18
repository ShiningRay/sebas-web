// 外部日历连接器面板（calendar.connectors 配置面 + 同步驱动的管理面，主仓契约 §9.13）：
// 列连接器状态、集合通道与四失败态；可手动唤醒同步、停用 / 恢复集合。
// 连接器本身只能在服务端配置文件里声明（凭据走 vault，不进配置文件），本面板不做
// 增删表单；未配置时给出配置片段与凭据写入命令。
// 取数：external.collections.list / external.failures.list；
// 写：external.sync.trigger / external.connectors.disable / external.collections.restore。

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import {
  externalCollectionsList,
  externalCollectionsRestore,
  externalConnectorsDisable,
  externalFailuresList,
  externalSyncTrigger,
} from '../api/commands'
import type {
  ExternalCollectionEntry,
  ExternalConnectorStatus,
  ExternalFailureEntry,
  ExternalFailuresListPayload,
  ProviderVerification,
} from '../api/types'
import { CALENDAR_CONNECTORS_GUIDE } from '../lib/calendarConnectorsGuide'
import { Badge, Btn, Empty, ErrorAlert, Loading, Panel, errorText } from '../components/ui'

// 产品名不翻译；未登记的 provider 显示原值
const PROVIDER_LABELS: Record<string, string> = {
  caldav: 'CalDAV',
  google: 'Google Calendar',
  microsoft: 'Microsoft 365',
}

// 驱动状态与集合对账状态 → 徽标色。取值域：主仓 SyncRunner::RunStatus#status、
// ExternalCollectionRow#last_reconcile_status；未登记的值按 warn 显示原文，不猜。
type Tone = 'ok' | 'warn' | 'error' | 'muted' | 'info'
const STATUS_TONE: Record<string, Tone> = {
  synced: 'ok',
  pending: 'muted',
  partial_failure: 'warn',
  stale: 'warn',
  conflicted: 'error',
  unknown: 'error',
  revoked: 'error',
  not_assembled: 'error',
  no_collections: 'warn',
}
const STATUS_TEXT: Record<string, string> = {
  synced: '已同步',
  pending: '待首轮',
  partial_failure: '部分失败',
  stale: '镜像过期',
  conflicted: '版本冲突',
  unknown: '状态未知',
  revoked: '凭据失效或已撤销',
  not_assembled: '未装配',
  no_collections: '无可同步集合',
}

// 手动唤醒后的短轮询窗口：一轮同步通常几秒内结束，15 秒后停
const TRIGGER_POLL_MS = 1500
const TRIGGER_POLL_WINDOW_MS = 15_000

function providerLabel(provider: string): string {
  return PROVIDER_LABELS[provider] ?? provider
}

function fmtStamp(iso: string | null): string {
  if (!iso) return '—'
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString()
}

// 全部失败态条目（五组摊平）；空数组 = 无失败
function allFailures(payload: ExternalFailuresListPayload | undefined): ExternalFailureEntry[] {
  if (!payload) return []
  const groups = payload.failures
  return [...groups.stale, ...groups.conflicted, ...groups.partial_failure, ...groups.unknown, ...groups.revoked]
}

export function CalendarConnectors() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [polling, setPolling] = useState(false)
  const [notice, setNotice] = useState('')
  const [opError, setOpError] = useState('')

  const collectionsQ = useQuery({
    queryKey: ['external-collections'],
    queryFn: externalCollectionsList,
    retry: false,
    refetchInterval: polling ? TRIGGER_POLL_MS : false,
  })
  const failuresQ = useQuery({
    queryKey: ['external-failures'],
    queryFn: externalFailuresList,
    retry: false,
    refetchInterval: polling ? TRIGGER_POLL_MS : false,
  })

  // 唤醒是异步受理：开一段短轮询，让「最近一轮」与失败态在本轮结束后自己刷上来
  function pollBriefly() {
    setPolling(true)
    window.setTimeout(() => setPolling(false), TRIGGER_POLL_WINDOW_MS)
  }

  const triggerMutation = useMutation({
    mutationFn: externalSyncTrigger,
    onSuccess: () => {
      setOpError('')
      setNotice(t('已受理：同步在后台进行，面板会自动刷新'))
      pollBriefly()
    },
    onError: (error) => {
      setNotice('')
      setOpError(errorText(error))
    },
  })

  const disableMutation = useMutation({
    mutationFn: externalConnectorsDisable,
    onSuccess: async () => {
      setOpError('')
      await queryClient.invalidateQueries({ queryKey: ['external-collections'] })
      await queryClient.invalidateQueries({ queryKey: ['external-failures'] })
    },
    onError: (error) => setOpError(errorText(error)),
  })

  const restoreMutation = useMutation({
    mutationFn: externalCollectionsRestore,
    onSuccess: async () => {
      setOpError('')
      await queryClient.invalidateQueries({ queryKey: ['external-collections'] })
      await queryClient.invalidateQueries({ queryKey: ['external-failures'] })
    },
    onError: (error) => setOpError(errorText(error)),
  })

  const connectors = collectionsQ.data?.connectors ?? []
  const collections = collectionsQ.data?.collections ?? []
  const verification = collectionsQ.data?.provider_verification ?? []
  const failures = allFailures(failuresQ.data)
  const assembled = connectors.filter((c) => c.status !== 'not_assembled')
  const verificationByProvider = new Map(verification.map((v) => [v.provider, v]))
  // 配置里一条连接器都没有：分两种空态——镜像库也为空（全新安装）给完整指引；
  // 镜像库还有历史集合（连接器被移除）则提示这些集合不再同步，指引照给
  const noConnectors = collectionsQ.isSuccess && connectors.length === 0
  const unconfigured = noConnectors && collections.length === 0

  function confirmDisable(collection: ExternalCollectionEntry, policy: 'keep' | 'cleanup') {
    const head = t('停用集合「{{id}}」？', { id: collection.collection_id })
    const body =
      policy === 'keep'
        ? t('将停止从该 provider 拉取，关联置为 revoked；已写入外部日历的投影保留。本地承诺、历史与原文快照不删。')
        : t('将停止从该 provider 拉取，并撤销清理已写入外部日历的投影。本地承诺、历史与原文快照不删。')
    if (window.confirm(`${head}${body}`)) {
      disableMutation.mutate({
        provider: collection.provider,
        account_id: collection.account_id,
        collection_id: collection.collection_id,
        projection_policy: policy,
      })
    }
  }

  function restore(collection: ExternalCollectionEntry) {
    restoreMutation.mutate({
      provider: collection.provider,
      account_id: collection.account_id,
      collection_id: collection.collection_id,
    })
  }

  return (
    <Panel
      title={t('外部日历连接器')}
      actions={
        <div className="flex items-center gap-1.5">
          <Badge tone={assembled.length > 0 ? 'ok' : 'muted'}>
            {t('已装配 {{n}}', { n: assembled.length })}
          </Badge>
          <Btn
            tone="primary"
            disabled={assembled.length === 0 || triggerMutation.isPending}
            onClick={() => triggerMutation.mutate()}
          >
            {triggerMutation.isPending ? t('提交中…') : t('立即同步')}
          </Btn>
        </div>
      }
    >
      {(collectionsQ.error || failuresQ.error) && (
        <ErrorAlert>{[collectionsQ.error, failuresQ.error].filter(Boolean).map(errorText).join('；')}</ErrorAlert>
      )}
      {opError && <ErrorAlert>{opError}</ErrorAlert>}
      {notice && <p className="mb-2 text-xs text-emerald-400">{notice}</p>}
      {collectionsQ.isLoading && <Loading />}

      {unconfigured && (
        <Empty>{t('还没有配置外部日历连接器：月历里的「外部镜像」要靠它们拉进来。')}</Empty>
      )}
      {noConnectors && !unconfigured && (
        <p className="mb-2 text-xs text-amber-300">
          {t('当前配置里没有外部日历连接器：下面的集合是镜像库里的历史数据，不再同步；重新声明连接器并热重载即恢复。')}
        </p>
      )}
      {noConnectors && (
        <div className="space-y-2 text-xs text-neutral-400">
          <p>{t('在服务端 config.yaml 的 calendar.connectors 下声明连接器（凭据不进配置文件，走 vault），保存后热重载或重启 gateway 即开始同步。')}</p>
          <pre className="overflow-x-auto rounded bg-neutral-950 px-2.5 py-2 text-[11px] text-neutral-300">
            {CALENDAR_CONNECTORS_GUIDE.yaml}
          </pre>
          <p>{t('凭据从标准输入写入（不回显、不进 shell 历史）：')}</p>
          <pre className="overflow-x-auto rounded bg-neutral-950 px-2.5 py-2 text-[11px] text-neutral-300">
            {CALENDAR_CONNECTORS_GUIDE.vault.join('\n')}
          </pre>
          <p>
            {t('privacy 缺省 busy_only：月历只显示忙闲色块；设为 details 才显示事件标题。CalDAV 的验证标注是「实验/未验证」，Google 是「部分验证」。')}
          </p>
        </div>
      )}

      {connectors.length > 0 && (

        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-[11px] text-neutral-500">
                <th className="py-1 pr-3 font-normal">{t('连接器')}</th>
                <th className="py-1 pr-3 font-normal">{t('状态')}</th>
                <th className="py-1 pr-3 font-normal">{t('最近一轮')}</th>
                <th className="py-1 pr-3 font-normal">{t('验证标注')}</th>
                <th className="py-1 font-normal">{t('说明')}</th>
              </tr>
            </thead>
            <tbody>
              {connectors.map((connector) => (
                <ConnectorRow key={`${connector.provider}:${connector.account}`} connector={connector} verification={verificationByProvider.get(connector.provider)} />
              ))}
            </tbody>
          </table>
        </div>
      )}

      {collections.length > 0 && (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-[11px] text-neutral-500">
                <th className="py-1 pr-3 font-normal">{t('集合')}</th>
                <th className="py-1 pr-3 font-normal">{t('隐私档')}</th>
                <th className="py-1 pr-3 font-normal">{t('对账')}</th>
                <th className="py-1 pr-3 font-normal">{t('游标')}</th>
                <th className="py-1 font-normal">{t('操作')}</th>
              </tr>
            </thead>
            <tbody>
              {collections.map((collection) => (
                <CollectionRow
                  key={`${collection.provider}:${collection.account_id}:${collection.collection_id}`}
                  collection={collection}
                  busy={disableMutation.isPending || restoreMutation.isPending}
                  onDisable={confirmDisable}
                  onRestore={restore}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}

      {failures.length > 0 && (
        <div className="mt-3 space-y-1">
          <p className="text-[11px] text-neutral-500">{t('失败态（不掩盖局部失败）')}</p>
          {failures.map((failure) => (
            <p key={`${failure.source}:${failure.status}`} className="text-[11px] text-amber-300">
              <span className="font-mono text-neutral-400">{failure.source}</span> · {t(STATUS_TEXT[failure.status] ?? failure.status)} · {failure.message}
            </p>
          ))}
        </div>
      )}
    </Panel>
  )
}

function ConnectorRow({ connector, verification }: {
  connector: ExternalConnectorStatus
  verification?: ProviderVerification
}) {
  const { t } = useTranslation()
  const text = STATUS_TEXT[connector.status]
  return (
    <tr className="border-t border-neutral-800 align-top">
      <td className="py-1.5 pr-3">
        <div className="font-semibold text-neutral-100">{providerLabel(connector.provider)}</div>
        <div className="font-mono text-[11px] text-neutral-500">{connector.account}</div>
      </td>
      <td className="py-1.5 pr-3">
        <Badge tone={STATUS_TONE[connector.status] ?? 'warn'}>{text ? t(text) : connector.status}</Badge>
      </td>
      <td className="py-1.5 pr-3 text-neutral-300">
        {connector.started_at ? (
          <>
            <div>{t('完成 {{at}}', { at: fmtStamp(connector.finished_at) })}</div>
            <div className="text-[11px] text-neutral-500">
              {t('{{n}} 集合 · +{{up}} / −{{del}}', { n: connector.collections, up: connector.upserted, del: connector.deleted })}
            </div>
          </>
        ) : (
          <span className="text-neutral-500">—</span>
        )}
      </td>
      <td className="py-1.5 pr-3 text-[11px] text-neutral-400">{verification?.label ?? '—'}</td>
      <td className="py-1.5 text-[11px] text-neutral-400">
        {connector.errors.map((error) => (
          <div key={error} className="[overflow-wrap:anywhere]">{error}</div>
        ))}
      </td>
    </tr>
  )
}

function CollectionRow({ collection, busy, onDisable, onRestore }: {
  collection: ExternalCollectionEntry
  busy: boolean
  onDisable: (collection: ExternalCollectionEntry, policy: 'keep' | 'cleanup') => void
  onRestore: (collection: ExternalCollectionEntry) => void
}) {
  const { t } = useTranslation()
  const details = collection.privacy_profile === 'details'
  return (
    <tr className="border-t border-neutral-800 align-top">
      <td className="py-1.5 pr-3">
        <div className="text-neutral-100">{collection.name || collection.collection_id}</div>
        <div className="font-mono text-[11px] text-neutral-500">
          {providerLabel(collection.provider)} · {collection.account_id} · {collection.collection_id}
        </div>
      </td>
      <td className="py-1.5 pr-3">
        <Badge tone={details ? 'info' : 'muted'}>{details ? t('显示标题') : t('仅忙闲')}</Badge>
      </td>
      <td className="py-1.5 pr-3">
        <Badge tone={collection.enabled ? (STATUS_TONE[collection.last_reconcile_status ?? 'unknown'] ?? 'warn') : 'muted'}>
          {!collection.enabled
            ? t('已停用')
            : collection.last_reconcile_status
              ? t(STATUS_TEXT[collection.last_reconcile_status] ?? collection.last_reconcile_status)
              : t('尚未对账')}
        </Badge>
        <div className="mt-0.5 text-[11px] text-neutral-500">
          {collection.auth_blocked
            ? t('凭据退避中：第 {{n}} 次失败，{{at}} 再试', { n: collection.auth_failed_count, at: fmtStamp(collection.next_auth_probe_at) })
            : t('对账 {{at}}', { at: fmtStamp(collection.last_reconciled_at) })}
        </div>
      </td>
      <td className="py-1.5 pr-3 text-[11px] text-neutral-400">
        {collection.has_cursor ? t('增量（{{kind}}）', { kind: collection.cursor_kind }) : t('每轮全量扫描')}
      </td>
      <td className="py-1.5">
        {collection.enabled ? (
          <div className="flex flex-wrap gap-1">
            <Btn tone="ghost" disabled={busy} onClick={() => onDisable(collection, 'keep')}>{t('停用')}</Btn>
            <Btn tone="danger" disabled={busy} onClick={() => onDisable(collection, 'cleanup')}>{t('停用并清理投影')}</Btn>
          </div>
        ) : (
          <Btn tone="default" disabled={busy} onClick={() => onRestore(collection)}>{t('恢复')}</Btn>
        )}
      </td>
    </tr>
  )
}
