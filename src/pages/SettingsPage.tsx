// 设置视图（已并入原配置页，/config 重定向至此）：
// - 本地设置：管理 token 录入（2026-12-16 起持久化到 localStorage，key sebas.token，
//   刷新自动回填；仍不进 URL、不落日志；清空录入即清除持久化）+ 连接状态总览。
// - 服务端配置操作：config.reload（热重载，token）+ 调度配置四命令
//   （config.scheduling.get / validate / update / reset）。
//   其余配置域（模型路由、渠道、仓库等）后端只走文件与 IPC，不在 HTTP 面开放；
//   外部日历连接器同属此类，本页只给配置指引，状态与管理在日历页。

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useSyncExternalStore } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { hasToken, setToken, subscribeToken } from '../lib/api'
import { eventFeed } from '../lib/sse'
import { configReload, schedulingConfigGet, sessionsList } from '../api/commands'
import { Badge, Btn, Empty, ErrorAlert, Loading, Panel, errorText } from '../components/ui'
import { CALENDAR_CONNECTORS_GUIDE } from '../lib/calendarConnectorsGuide'

function useToken() {
  return useSyncExternalStore(subscribeToken, hasToken, hasToken)
}

export function SettingsPage() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const tokenSet = useToken()
  const [value, setValue] = useState('')
  const [notice, setNotice] = useState('')
  const [opError, setOpError] = useState('')
  const feedSnapshot = useSyncExternalStore(eventFeed.subscribe, eventFeed.getSnapshot.bind(eventFeed))
  const probeQuery = useQuery({
    queryKey: ['probe', tokenSet],
    queryFn: () => sessionsList('active'),
    retry: false,
    refetchInterval: 30_000,
  })
  const schedulingQuery = useQuery({
    queryKey: ['scheduling-config'],
    queryFn: () => schedulingConfigGet(),
    retry: false,
  })

  function submit() {
    setToken(value)
    setValue('')
    if (tokenSet) eventFeed.start()
  }

  function clearToken() {
    setToken('')
    eventFeed.stop()
  }

  const reloadMutation = useMutation({
    mutationFn: () => configReload(),
    onSuccess: (receipt) => {
      setOpError('')
      setNotice(t('热重载完成：{{detail}}', { detail: JSON.stringify(receipt).slice(0, 200) }))
      void queryClient.invalidateQueries()
    },
    onError: (error) => {
      setNotice('')
      setOpError(errorText(error))
    },
  })

  const connTone = probeQuery.isError ? 'error' : probeQuery.data ? 'ok' : 'muted'
  const schedulingPayload = schedulingQuery.data

  return (
    <div className="space-y-3">
      <Panel title={t('管理 token')}>
        <p className="mb-2 text-xs text-neutral-400">
          {t('token 保存在浏览器 localStorage（仅本机本浏览器），刷新自动回填；不写 URL、不落日志，清空录入即删除存储。 服务端来源：')}
          <code className="text-neutral-300">SEBAS_HTTP_TOKEN</code> {t('环境变量（gateway 启动时读取）。')}
        </p>
        <div className="flex items-center gap-2">
          <input
            type="password"
            value={value}
            placeholder={tokenSet ? t('（已录入，输入可替换）') : t('粘贴管理 token')}
            onChange={(event) => setValue(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') submit()
            }}
            className="min-w-0 flex-1 rounded border border-neutral-700 bg-neutral-950 px-2 py-1.5 text-xs text-neutral-100"
          />
          <Btn tone="primary" disabled={value.trim() === ''} onClick={submit}>
            {t('录入')}
          </Btn>
          {tokenSet && (
            <Btn tone="danger" onClick={clearToken}>
              {t('清除并退出')}
            </Btn>
          )}
        </div>
        <div className="mt-2 flex items-center gap-2 text-xs">
          <Badge tone={tokenSet ? 'ok' : 'warn'}>{tokenSet ? t('已录入') : t('未录入')}</Badge>
          <span className="text-neutral-500">
            {t('除连接探针（sessions.list）匿名外，其余命令一律需要 token；token 也用于事件流与账号启停等写命令。')}
          </span>
        </div>
      </Panel>

      <Panel title={t('连接状态')}>
        <div className="space-y-1.5 text-xs">
          <div className="flex items-center gap-2">
            <Badge tone={connTone}>
              {probeQuery.isError ? t('网关不可达') : probeQuery.data ? t('网关已连接') : t('检查中')}
            </Badge>
            <span className="text-neutral-500">{t('GET /api/v1/sessions.list（匿名探针）')}</span>
          </div>
          <div className="flex items-center gap-2">
            <Badge tone={feedSnapshot.status === 'live' ? 'ok' : feedSnapshot.status === 'needs-token' ? 'warn' : 'muted'}>
              SSE {feedSnapshot.status}
            </Badge>
            <span className="text-neutral-500">{t('GET /api/v1/events（token 闸后）')}</span>
          </div>
          {probeQuery.isError && (
            <p className="text-[11px] text-neutral-500">
              {t('探针失败：')}{probeQuery.error instanceof Error ? probeQuery.error.message : String(probeQuery.error)}{t('。 本地联调先起 gateway（crystal run src/main.cr -- --config …），Vite 已把 /api 代理到 127.0.0.1:18790。')}
            </p>
          )}
        </div>
      </Panel>

      <Panel title={t('配置热重载')}>
        <div className="flex items-center gap-2">
          <Btn
            tone="primary"
            disabled={reloadMutation.isPending}
            onClick={() => {
              if (window.confirm(t('确认从磁盘重载全部配置？（写路径直改文件的热更新入口）'))) reloadMutation.mutate()
            }}
          >
            config.reload
          </Btn>
          {notice && <span className="text-xs text-emerald-400">{notice}</span>}
        </div>
        {opError && <ErrorAlert>{opError}</ErrorAlert>}
        <p className="mt-2 text-[11px] text-neutral-500">
          {t('配置文件本体在服务端磁盘；Web 面不做通用配置编辑器（服务端校验单源在 loader）。')}
        </p>
      </Panel>

      <Panel
        title={t('外部日历同步')}
        actions={<Link className="text-xs text-emerald-400 hover:underline" to="/calendar">{t('去日历看状态')}</Link>}
      >
        <p className="text-xs text-neutral-400">
          {t('外部日历（CalDAV / Google Calendar / Microsoft 365）的只读镜像连接器在服务端 config.yaml 的 calendar.connectors 下声明；凭据不进配置文件，经 vault 写入。保存后热重载或重启 gateway 即开始同步。')}
        </p>
        <pre className="mt-2 max-h-72 overflow-auto rounded bg-neutral-950 px-2.5 py-2 text-[11px] text-neutral-300">
          {CALENDAR_CONNECTORS_GUIDE.yaml}
        </pre>
        <p className="mt-2 text-[11px] text-neutral-500">{t('凭据从标准输入写入 vault（不回显、不进 shell 历史）：')}</p>
        <pre className="mt-1 overflow-x-auto rounded bg-neutral-950 px-2.5 py-2 text-[11px] text-neutral-300">
          {CALENDAR_CONNECTORS_GUIDE.vault.join('\n')}
        </pre>
      </Panel>

      <Panel
        title={t('调度配置')}
        actions={<Badge tone="muted">{t('config.scheduling.*（token）')}</Badge>}
      >
        {schedulingQuery.isLoading && <Loading />}
        {schedulingQuery.isError && <ErrorAlert>{errorText(schedulingQuery.error)}</ErrorAlert>}
        {schedulingPayload && (
          <>
            <pre className="max-h-72 overflow-auto rounded bg-neutral-950 px-2.5 py-2 text-[11px] text-neutral-300">
              {JSON.stringify(schedulingPayload, null, 2)}
            </pre>
            <p className="mt-2 text-[11px] text-neutral-500">
              {t('validate / update / reset 需按服务端 schema 构造载荷；本版先只读呈现 + 热重载。')}
            </p>
          </>
        )}
        {!schedulingPayload && !schedulingQuery.isLoading && !schedulingQuery.isError && (
          <Empty>{t('无调度配置')}</Empty>
        )}
      </Panel>
    </div>
  )
}
