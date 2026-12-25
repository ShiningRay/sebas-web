// 账号视图：accounts.list / get / create / enable / disable / delete /
// rotate-credential（source-only）与 channels.probe（token）。Telegram 经
// onboarding.begin/poll/verify/cancel 扫码创建（Managed Bots）。

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  accountAction,
  accountsCreate,
  accountsGet,
  accountsList,
  channelsProbe,
  onboardingBegin,
  onboardingCancel,
  onboardingPoll,
  onboardingVerify,
  type OnboardingBeginPayload,
  type OnboardingPollPayload,
} from '../api/commands'
import { AccountPeers } from '../components/AccountPeers'
import { Badge, Btn, Empty, ErrorAlert, Loading, Panel, Switch, errorText } from '../components/ui'

// health 取值域见 accounts_admin.cr：online/offline/degraded/disabled/unbound。
const HEALTH_TONES: Record<string, 'ok' | 'warn' | 'error' | 'muted'> = {
  online: 'ok',
  healthy: 'ok',
  degraded: 'warn',
  offline: 'error',
  unhealthy: 'error',
  disabled: 'muted',
  unbound: 'muted',
}

// 可添加的渠道清单（对齐主仓 src/channels/ 注册面；tui 是本地交互渠道，不入清单）。
// mode 对齐接入现状：form=accounts.create 已接线（Q4 不接凭据）；qr=扫码 onboarding
// 真接线（onboarding.begin/poll/verify/cancel，#867 + M10.2）——会话与 device_code
// 驻网关，web 只见 URL、二维码矩阵与回执；both=扫码 + 手工填写（Telegram：
// 手工路径 accounts.create 带 bot_token，先写 vault 再落 credential_refs）；
// disabled=无接入通道。
const ADDABLE_CHANNELS: Array<{ type: string; mode: 'form' | 'qr' | 'both' | 'disabled' }> = [
  { type: 'email', mode: 'form' },
  { type: 'wecom', mode: 'qr' },
  { type: 'lark', mode: 'qr' },
  { type: 'telegram', mode: 'both' },
  { type: 'slack', mode: 'disabled' },
]

// 扫码接入面板（wecom/lark）：onboarding.begin/poll/cancel 真接线（#867）。
// 流程对齐 channel-qr-onboarding.md §3.1–§3.3：begin 拿 URL 与二维码矩阵 →
// 按 interval 轮询 → authorized 时后端同步落地并回五态回执 → 刷新账号列表。
// 会话与 device_code 驻网关内存，凭据不出服务端；unmount 时对在途会话 cancel。
type OnboardingReceipt = {
  status: string
  ok: boolean
  message: string
  notes: string[]
  reload?: OnboardingPollPayload['reload']
  reloadErrors: string[]
  restartRequired: string[]
}

function receiptOf(payload: OnboardingPollPayload): OnboardingReceipt {
  return {
    status: payload.status,
    ok: payload.ok ?? false,
    message: payload.message ?? '',
    notes: payload.notes ?? [],
    reload: payload.reload,
    reloadErrors: payload.reload_errors ?? [],
    restartRequired: payload.restart_required ?? [],
  }
}

// Telegram 手工创建（BotFather bot_token）：一次性提交到受认证管理 API，
// 服务端先写 vault 再落 credential_refs（YAML 无明文、回执不回显）；提交成功后
// 立即清空输入框状态，不在浏览器持久存储。二维码扫码走旁边的 QrOnboardingPanel。
function TelegramTokenForm({ onDone }: { onDone: () => Promise<void> }) {
  const { t } = useTranslation()
  const [accountId, setAccountId] = useState('')
  const [botToken, setBotToken] = useState('')
  const [botUsername, setBotUsername] = useState('')
  const [apiBaseUrl, setApiBaseUrl] = useState('')
  const [created, setCreated] = useState<{ account_id: string; health: string } | null>(null)
  const [error, setError] = useState('')
  const accountIdValid = /^[a-z0-9][a-z0-9_-]{0,63}$/.test(accountId.trim())
  const reset = () => {
    setAccountId('')
    setBotToken('')
    setBotUsername('')
    setApiBaseUrl('')
    setError('')
    setCreated(null)
  }
  const createMutation = useMutation({
    mutationFn: () =>
      accountsCreate({
        channel: 'telegram',
        account_id: accountId.trim(),
        bot_token: botToken.trim(),
        bot_username: botUsername.trim() || undefined,
        api_base_url: apiBaseUrl.trim() || undefined,
      }),
    onSuccess: async (receipt) => {
      setError('')
      setBotToken('')
      setCreated({ account_id: receipt.account_id, health: receipt.health })
      await onDone()
    },
    onError: async (e) => {
      setCreated(null)
      setError(errorText(e))
      await onDone()
    },
  })

  if (created) {
    return (
      <div className="space-y-1.5 rounded border border-neutral-800 bg-neutral-950/60 p-2">
        <p className="text-xs text-emerald-400">
          {t('Telegram 账号已创建')}：<code className="font-mono">{created.account_id}</code>（{t(created.health)}）
        </p>
        <p className="text-[11px] text-neutral-500">
          {t('bot_token 已写入 vault，配置只保留 credential_refs；凭据不回显、不落 YAML。')}
        </p>
        <Btn tone="ghost" onClick={reset}>
          {t('继续添加')}
        </Btn>
      </div>
    )
  }

  return (
    <form
      className="space-y-1.5"
      autoComplete="off"
      onSubmit={(event) => {
        event.preventDefault()
        if (accountIdValid && botToken.trim() !== '' && !createMutation.isPending) createMutation.mutate()
      }}
    >
      <p className="text-[11px] leading-relaxed text-neutral-400">
        {t('在 @BotFather 用 /newbot 创建 Bot 并取得 token。手工路径只需 bot_token；创建后自动写入 vault 并触发热更新启动适配器。')}
      </p>
      <input
        value={accountId}
        placeholder={t('账号 ID（如 tg-main），小写字母/数字/连字符')}
        onChange={(event) => setAccountId(event.target.value)}
        className="w-full rounded border border-neutral-700 bg-neutral-950 px-2 py-1 text-xs text-neutral-100"
      />
      <input
        type="password"
        autoComplete="off"
        spellCheck={false}
        value={botToken}
        placeholder={t('bot_token（如 123456:ABC-DEF…，仅写入 vault）')}
        onChange={(event) => setBotToken(event.target.value)}
        className="w-full rounded border border-neutral-700 bg-neutral-950 px-2 py-1 font-mono text-xs text-neutral-100"
      />
      <input
        value={botUsername}
        placeholder={t('Bot 用户名（可选，如 sebas_bot，不含 @）')}
        onChange={(event) => setBotUsername(event.target.value)}
        className="w-full rounded border border-neutral-700 bg-neutral-950 px-2 py-1 text-xs text-neutral-100"
      />
      <input
        value={apiBaseUrl}
        placeholder={t('API Base URL（可选，自建 Bot API 反代；缺省官方 api.telegram.org）')}
        onChange={(event) => setApiBaseUrl(event.target.value)}
        className="w-full rounded border border-neutral-700 bg-neutral-950 px-2 py-1 text-xs text-neutral-100"
      />
      {error && <ErrorAlert>{error}</ErrorAlert>}
      <Btn
        type="submit"
        tone="primary"
        disabled={!accountIdValid || botToken.trim() === '' || createMutation.isPending}
      >
        {createMutation.isPending ? t('提交中…') : t('创建 Telegram 账号')}
      </Btn>
      <p className="text-[11px] text-neutral-500">
        {t('bot_token 仅经本次认证管理请求提交到 gateway，非秘密身份字段与引用落配置；凭据值不回显。')}
      </p>
    </form>
  )
}

function QrOnboardingPanel({
  channel,
  onDone,
}: {
  channel: 'wecom' | 'lark' | 'telegram'
  onDone: () => Promise<void>
}) {
  const { t } = useTranslation()
  const [accountId, setAccountId] = useState('')
  const [agentId, setAgentId] = useState('main')
  const [attempt, setAttempt] = useState<OnboardingBeginPayload | null>(null)
  const [receipt, setReceipt] = useState<OnboardingReceipt | null>(null)
  const [verify, setVerify] = useState<{ max: number; failure: number } | null>(null)
  const [pollRound, setPollRound] = useState(0)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const attemptRef = useRef<string | null>(null)
  const settledRef = useRef(false)
  // 验证码只读自非受控输入框，提交后立刻清空；不进 React 状态、localStorage 或日志。
  const codeRef = useRef<HTMLInputElement | null>(null)
  // 验证码通过后从同一 attempt 恢复轮询：cleanup 不能把这次重挂当成卸载而 cancel。
  const resumeRef = useRef(false)
  const onDoneRef = useRef(onDone)

  useEffect(() => {
    onDoneRef.current = onDone
  }, [onDone])

  const accountIdValid = /^[a-z0-9][a-z0-9_-]{0,63}$/.test(accountId.trim())

  // 轮询：按 begin/interval 建议间隔推进；verification_required 暂停等 verify；
  // 终态落回执，ok 时刷新账号列表。
  useEffect(() => {
    if (!attempt) return
    let stopped = false
    let timer: number | undefined
    const tick = async () => {
      try {
        const payload = await onboardingPoll(attempt.attempt_id)
        if (stopped) return
        if (payload.status === 'waiting' || payload.status === 'slow_down') {
          timer = window.setTimeout(tick, (payload.interval ?? attempt.interval) * 1000)
          return
        }
        if (payload.status === 'verification_required') {
          setVerify({ max: payload.verify_max ?? 3, failure: payload.verify_failure ?? 0 })
          return
        }
        settledRef.current = true
        setVerify(null)
        setReceipt(receiptOf(payload))
        if (payload.ok) await onDoneRef.current()
      } catch (e) {
        if (stopped) return
        settledRef.current = true
        setVerify(null)
        setReceipt({ status: 'failed', ok: false, message: errorText(e), notes: [], reloadErrors: [], restartRequired: [] })
      }
    }
    timer = window.setTimeout(tick, attempt.interval * 1000)
    return () => {
      stopped = true
      if (timer !== undefined) window.clearTimeout(timer)
      // 在途会话随面板卸载取消（终态/未开始/验证码受理重挂时为 no-op）
      if (!settledRef.current && attemptRef.current !== null) {
        if (resumeRef.current) {
          resumeRef.current = false
        } else {
          void onboardingCancel(attemptRef.current).catch(() => undefined)
        }
      }
    }
  }, [attempt, pollRound])

  const start = async () => {
    setError('')
    setReceipt(null)
    setVerify(null)
    setPollRound(0)
    settledRef.current = false
    setBusy(true)
    try {
      const began = await onboardingBegin({
        channel,
        account_id: accountId.trim(),
        agent_id: agentId.trim() === 'main' ? undefined : agentId.trim(),
      })
      attemptRef.current = began.attempt_id
      setAttempt(began)
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  const submitVerify = async () => {
    if (!attempt) return
    const code = codeRef.current?.value.trim() ?? ''
    if (codeRef.current) codeRef.current.value = ''
    if (code === '') {
      setError(t('请输入验证码'))
      return
    }
    setError('')
    setBusy(true)
    try {
      const result = await onboardingVerify(attempt.attempt_id, code)
      if (result.status === 'verification_required') {
        setVerify({ max: result.verify_max ?? verify?.max ?? 3, failure: result.verify_failure ?? 0 })
        setError(result.message && result.message !== '' ? result.message : t('验证码被平台拒绝，请重新输入。'))
        return
      }
      if (result.status === 'failed') {
        settledRef.current = true
        setVerify(null)
        setReceipt(receiptOf(result))
        return
      }
      if (result.status === 'polling' || result.status === 'waiting') {
        setVerify(null)
        resumeRef.current = true
        setPollRound((round) => round + 1)
        return
      }
      settledRef.current = true
      setVerify(null)
      setReceipt(receiptOf(result))
      if (result.ok) await onDoneRef.current()
    } catch (e) {
      setError(errorText(e))
    } finally {
      if (codeRef.current) codeRef.current.value = ''
      setBusy(false)
    }
  }

  const reset = () => {
    const id = attemptRef.current
    if (id !== null && !settledRef.current) {
      void onboardingCancel(id).catch(() => undefined)
    }
    settledRef.current = true
    attemptRef.current = null
    setAttempt(null)
    setReceipt(null)
    setVerify(null)
    setError('')
  }

  const steps = [t('扫码授权'), t('自动获取凭据'), t('写入 vault 与账号配置'), t('探测连接')]
  const active = attempt !== null && receipt === null
  const reloadFailed = receipt !== null && receipt.ok && receipt.reload === 'failed'
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-start gap-3">
        {attempt ? (
          <div className="size-24 shrink-0 rounded border border-neutral-700 bg-white p-1.5">
            <QrSvg matrix={attempt.qr_matrix} />
          </div>
        ) : (
          <div
            aria-hidden
            className="flex size-24 shrink-0 items-center justify-center rounded border border-dashed border-neutral-700 bg-neutral-950 p-2 text-center text-[10px] leading-tight text-neutral-600"
          >
            {t('填写账号信息后开始扫码')}
          </div>
        )}
        <div className="min-w-0 flex-1 space-y-2">
          <ol className="space-y-1">
            {steps.map((step, index) => (
              <li key={step} className="flex items-center gap-1.5 text-xs text-neutral-400">
                <span className="flex size-4 shrink-0 items-center justify-center rounded-full border border-neutral-700 text-[10px] text-neutral-500">
                  {index + 1}
                </span>
                {step}
              </li>
            ))}
          </ol>
          <p className="text-[11px] text-neutral-500">
            {channel === 'wecom'
              ? t('扫码后自动创建企业微信智能机器人，取得 bot_id 与 aibot_secret，账号以 aibot-longconn 模式接入。')
              : channel === 'telegram'
                ? t('Telegram 托管创建：扫描 t.me/newbot 深链确认后，manager bot 创建子 Bot，token 自动写 vault，账号落地并热生效。')
                : t('设备授权扫码新建飞书应用（仅允许新建），取得 App ID 与 App Secret，账号以 ws-longconn 模式接入。')}
          </p>
        </div>
      </div>

      {!attempt && (
        <div className="space-y-1.5">
          {channel === 'telegram' && (
            <div className="space-y-1 rounded border border-amber-900/70 bg-amber-950/30 p-2 text-[11px] leading-relaxed text-amber-200/85">
              <p>{t('Telegram 扫码创建前需在 gateway 完成 manager bot 一次性配置：')}</p>
              <ol className="list-decimal space-y-0.5 pl-4">
                <li>{t('在 @BotFather 创建 manager bot 并开启 Bot Management Mode。')}</li>
                <li>{t('用 sebas setup 的 Telegram 渠道分支配置 manager bot：token 写入 vault 的 telegram/__manager__/bot_token，owner_user_id 写入 channels.telegram.manager_bot。')}</li>
                <li>{t('重启 gateway 让 manager listener 就绪，再回到此页生成深链。')}</li>
              </ol>
              <p>{t('手工填写 bot_token 请切到「手工填写 bot token」标签；CLI / sebas setup 仍可用于运维。')}</p>
            </div>
          )}
          <input
            value={accountId}
            placeholder={t('账号 ID（如 lark-main），小写字母/数字/连字符')}
            onChange={(event) => setAccountId(event.target.value)}
            className="w-full rounded border border-neutral-700 bg-neutral-950 px-2 py-1 text-xs text-neutral-100"
          />
          <input
            value={agentId}
            placeholder={t('目标智能体 ID（缺省 main）')}
            onChange={(event) => setAgentId(event.target.value)}
            className="w-full rounded border border-neutral-700 bg-neutral-950 px-2 py-1 text-xs text-neutral-100"
          />
          {error && <ErrorAlert>{error}</ErrorAlert>}
          <Btn tone="primary" disabled={!accountIdValid || busy} onClick={() => void start()}>
            {busy ? t('提交中…') : t('生成二维码并开始扫码')}
          </Btn>
          <p className="text-[11px] text-neutral-500">
            {t('扫码会话与凭据驻网关内存；web 只拿链接与回执，凭据本体不出服务端。')}
          </p>
        </div>
      )}

      {attempt && active && (
        <div className="space-y-1.5">
          {verify ? (
            <form
              className="space-y-1.5"
              onSubmit={(event) => {
                event.preventDefault()
                void submitVerify()
              }}
            >
              <p className="text-xs text-neutral-300">
                {t('需要二次验证码（已连错 {{failure}} 次，上限 {{max}} 次）。', { failure: verify.failure, max: verify.max })}
              </p>
              <input
                ref={codeRef}
                type="password"
                inputMode="numeric"
                autoComplete="off"
                maxLength={8}
                placeholder={t('4–8 位数字验证码（提交后立即清空）')}
                className="w-full rounded border border-neutral-700 bg-neutral-950 px-2 py-1 text-xs text-neutral-100"
              />
              {error && <ErrorAlert>{error}</ErrorAlert>}
              <Btn type="submit" tone="primary" disabled={busy}>
                {busy ? t('提交中…') : t('提交验证码')}
              </Btn>
            </form>
          ) : (
            <p className="text-xs text-neutral-300">
              {t('等待扫码授权…')}{' '}
              <a href={attempt.verification_url} target="_blank" rel="noreferrer" className="text-[11px] text-blue-400 underline">
                {t('或在本机浏览器打开授权页')}
              </a>
            </p>
          )}
          <Btn tone="ghost" onClick={reset}>
            {t('取消本次扫码')}
          </Btn>
        </div>
      )}

      {receipt && (
        <div className="space-y-1.5">
          <p className={`text-xs ${receipt.ok && !reloadFailed ? 'text-emerald-400' : 'text-red-400'}`}>
            {reloadFailed ? t('配置已保存，运行态未生效') : receipt.ok ? t('接入完成') : t('接入未完成')}：
            {t(receipt.status)}
            {receipt.message !== '' && <span className="text-neutral-400"> — {receipt.message}</span>}
          </p>
          {receipt.notes.length > 0 && (
            <ul className="space-y-0.5">
              {receipt.notes.map((note) => (
                <li key={note} className="text-[11px] text-neutral-400">· {note}</li>
              ))}
            </ul>
          )}
          {receipt.ok && reloadFailed && (
            <div className="space-y-0.5 text-[11px] text-amber-300">
              <p>{t('配置已写盘，但热更新未接受；修复下列错误后重试或重启 gateway：')}</p>
              {receipt.reloadErrors.length > 0 ? (
                <ul className="space-y-0.5">
                  {receipt.reloadErrors.map((item) => (
                    <li key={item} className="font-mono text-neutral-300">· {item}</li>
                  ))}
                </ul>
              ) : (
                <p>{t('服务端未返回具体错误。')}</p>
              )}
            </div>
          )}
          {receipt.ok && receipt.reload === 'skipped' && (
            <p className="text-[11px] text-amber-300">{t('未触发热更新；请确认运行态是否生效，必要时重启 gateway。')}</p>
          )}
          {receipt.ok && receipt.reload !== 'failed' && receipt.restartRequired.length > 0 && (
            <p className="text-[11px] text-amber-300">
              {t('需重启项：')}
              <span className="font-mono">{receipt.restartRequired.join(', ')}</span>
            </p>
          )}
          {receipt.ok && !reloadFailed && receipt.reload !== 'skipped' && (
            <p className="text-[11px] text-neutral-500">{t('账号已写入配置并热生效；凭据存 vault 不回显。')}</p>
          )}
          <Btn tone="ghost" onClick={reset}>
            {t('重新开始')}
          </Btn>
        </div>
      )}
    </div>
  )
}

// 二维码渲染：begin 下发的 01 行矩阵画成 SVG（静区 4 模块自加）；URL 才是
// 规范事实，矩阵只是渲染辅助。
function QrSvg({ matrix }: { matrix: string[] }) {
  const quiet = 4
  const total = matrix.length + quiet * 2
  return (
    <svg viewBox={`0 0 ${total} ${total}`} className="block size-full" shapeRendering="crispEdges" role="img" aria-label="QR code">
      <rect width={total} height={total} fill="#ffffff" />
      {matrix.flatMap((row, r) =>
        [...row].map((ch, c) =>
          ch === '1' ? <rect key={`${r}-${c}`} x={c + quiet} y={r + quiet} width={1} height={1} fill="#000000" /> : null,
        ),
      )}
    </svg>
  )
}

// 单账号详情展开块：accounts.get 只读事实；凭据只列引用名（值在 vault 不回显）。
function AccountDetailPanel({ channel, accountId }: { channel: string; accountId: string }) {
  const { t } = useTranslation()
  const detail = useQuery({
    queryKey: ['accounts', 'detail', channel, accountId],
    queryFn: () => accountsGet(channel, accountId),
    retry: false,
  })
  if (detail.isLoading) return <Loading />
  if (detail.isError) return <ErrorAlert>{errorText(detail.error)}</ErrorAlert>
  const d = detail.data
  if (!d) return null
  const rows: Array<[string, string]> =
    channel === 'telegram'
      ? [
          [t('Bot 用户名'), d.bot_username ?? d.address ?? '-'],
          [t('API Base URL'), d.api_base_url ?? '-'],
          [t('最近事件'), d.last_event_at ?? '-'],
          [t('凭据引用'), d.credential_refs.length > 0 ? d.credential_refs.join(', ') : '-'],
        ]
      : [
          [t('地址'), d.address ?? '-'],
          [t('最近事件'), d.last_event_at ?? '-'],
          [t('IMAP 平台'), d.platform ?? '-'],
          [t('接收模式'), d.receive ?? '-'],
          [t('SMTP 主机'), d.smtp_host ?? '-'],
          [t('SMTP 端口'), d.smtp_port != null ? String(d.smtp_port) : '-'],
          [t('TLS 模式'), d.smtp_tls ?? '-'],
          [t('凭据引用'), d.credential_refs.length > 0 ? d.credential_refs.join(', ') : '-'],
        ]
  return (
    <div className="w-full basis-full space-y-1 rounded border border-neutral-800 bg-neutral-950/60 px-2.5 py-2">
      <div className="flex flex-wrap items-center gap-2 text-[11px]">
        <span className="text-neutral-400">{t('绑定状态')}</span>
        <span className="text-neutral-200">{d.bound ? t('已绑定适配器') : t('未绑定')}</span>
        <span className="text-neutral-600">·</span>
        <span className="text-neutral-400">{t('健康')}</span>
        <span className="text-neutral-200">{t(d.health)}</span>
      </div>
      <dl className="space-y-0.5">
        {rows.map(([label, value]) => (
          <div key={label} className="flex gap-2 text-[11px]">
            <dt className="w-20 shrink-0 text-neutral-500">{label}</dt>
            <dd className="min-w-0 flex-1 truncate font-mono text-neutral-300" title={value}>{value}</dd>
          </div>
        ))}
      </dl>
      <AccountPeers channel={channel} accountId={accountId} />
      <p className="text-[10px] text-neutral-600">{t('凭据值存 vault，不回显。')}</p>
    </div>
  )
}

export function AccountsPage() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const query = useQuery({ queryKey: ['accounts'], queryFn: accountsList, retry: false })
  const refreshAccounts = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: ['accounts'] })
  }, [queryClient])
  const [probeResult, setProbeResult] = useState<string | null>(null)
  const [opError, setOpError] = useState('')

  const probeMutation = useMutation({
    mutationFn: (input?: { channel: string; account_id: string }) => channelsProbe(input?.channel, input?.account_id),
    onSuccess: (receipt) => {
      setOpError('')
      setProbeResult(JSON.stringify(receipt, null, 2))
    },
    onError: (error) => {
      setOpError(errorText(error))
      setProbeResult(null)
    },
  })

  const opMutation = useMutation({
    mutationFn: (input: { command: 'disable' | 'enable'; channel: string; account_id: string }) =>
      accountAction(input.command, { channel: input.channel, account_id: input.account_id }),
    onSuccess: async () => {
      setOpError('')
      await queryClient.invalidateQueries({ queryKey: ['accounts'] })
    },
    onError: (error) => setOpError(errorText(error)),
  })

  // 轮换凭据（列表行）：source-only（契约 §4.3）。HTTP 只接受 gateway 本机
  // file / env 来源；浏览器不提交、不回显、不保存凭据明文。
  const rotateMutation = useMutation({
    mutationFn: (input: {
      channel: string
      account_id: string
      name: string
      source: { kind: 'file'; path: string } | { kind: 'env'; name: string }
    }) =>
      accountAction('rotate-credential', {
        channel: input.channel,
        account_id: input.account_id,
        name: input.name,
        source: input.source,
      }),
    onSuccess: async () => {
      setOpError('')
      await queryClient.invalidateQueries({ queryKey: ['accounts'] })
    },
    onError: (error) => setOpError(errorText(error)),
  })

  const accounts = query.data?.accounts ?? []
  const [openDetail, setOpenDetail] = useState<string | null>(null)

  // 添加账号（M8.8 契约，两步）：①选渠道 → ②create 落盘（Q4 不接凭据，
  // health=missing）→ rotate 补 user/password 后凭据齐全即随重建启动。
  // wecom/lark/telegram 扫码 onboarding 真接线；Telegram 另有手工 bot_token
  // 一步创建（accounts.create，服务端先写 vault 再落 credential_refs）。
  const [showForm, setShowForm] = useState(false)
  const [formChannel, setFormChannel] = useState<string | null>(null)
  const [telegramMode, setTelegramMode] = useState<'qr' | 'token'>('qr')
  const [form, setForm] = useState({ account_id: '', platform: '' })
  const [credential, setCredential] = useState({ user: '', password: '' })
  const [createdAccount, setCreatedAccount] = useState<string | null>(null)
  const [formError, setFormError] = useState('')
  const closeForm = () => {
    setShowForm(false)
    setFormChannel(null)
    setTelegramMode('qr')
    setFormError('')
    setCreatedAccount(null)
    setForm({ account_id: '', platform: '' })
    setCredential({ user: '', password: '' })
  }
  const createMutation = useMutation({
    mutationFn: () =>
      accountsCreate({
        channel: 'email',
        account_id: form.account_id.trim(),
        platform: form.platform.trim() || undefined,
      }),
    onSuccess: async (receipt) => {
      setFormError('')
      setCreatedAccount(receipt.account_id)
      await queryClient.invalidateQueries({ queryKey: ['accounts'] })
    },
    onError: (error) => setFormError(errorText(error)),
  })
  const rotateBothMutation = useMutation({
    mutationFn: async () => {
      const base = { channel: 'email', account_id: createdAccount ?? '' }
      await accountAction('rotate-credential', { ...base, name: 'user', secret: credential.user.trim() })
      await accountAction('rotate-credential', { ...base, name: 'password', secret: credential.password })
    },
    onSuccess: async () => {
      setFormError('')
      closeForm()
      await queryClient.invalidateQueries({ queryKey: ['accounts'] })
    },
    onError: (error) => setFormError(errorText(error)),
  })

  return (
    <div className="space-y-3">
      <Panel
        title={t('渠道账号（{{n}}）', { n: accounts.length })}
        actions={
          <Btn tone="ghost" onClick={() => (showForm ? closeForm() : setShowForm(true))}>
            {showForm ? t('收起') : t('＋ 添加账号')}
          </Btn>
        }
      >
        {showForm && (
          <div className="mb-2 space-y-1.5 rounded border border-neutral-800 bg-neutral-950/60 p-2">
            {formChannel === null ? (
              <>
                <p className="text-xs text-neutral-400">{t('选择要添加的渠道')}</p>
                <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                  {ADDABLE_CHANNELS.map((channel) => (
                    <button
                      key={channel.type}
                      type="button"
                      disabled={channel.mode === 'disabled'}
                      onClick={() => setFormChannel(channel.type)}
                      className={`rounded border px-2.5 py-2 text-left transition-colors ${
                        channel.mode !== 'disabled'
                          ? 'border-neutral-700 bg-neutral-900 text-neutral-100 hover:bg-accent hover:text-accent-foreground'
                          : 'cursor-not-allowed border-neutral-800 bg-neutral-900/40 text-neutral-500'
                      }`}
                    >
                      <strong className="block font-mono text-sm">{t(channel.type)}</strong>
                      <span className="text-[10px]">
                        {channel.mode === 'form'
                          ? t('可创建')
                          : channel.mode === 'qr'
                            ? t('扫码接入')
                            : channel.mode === 'both'
                              ? t('扫码 / 手工')
                              : t('暂不支持创建')}
                      </span>
                    </button>
                  ))}
                </div>
                <p className="text-[11px] text-neutral-500">
                  {t('企业微信/飞书经扫码创建；Telegram 支持扫码或手工填写 bot_token；需本机 gateway 在跑，置灰渠道暂无接入通道。')}
                </p>
              </>
            ) : (
              <>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs text-neutral-400">
                    {t('已选渠道：')}
                    <code className="font-mono text-neutral-200">{t(formChannel)}</code>
                  </span>
                  <Btn
                    tone="ghost"
                    onClick={() => {
                      setFormChannel(null)
                      setTelegramMode('qr')
                      setFormError('')
                      setCreatedAccount(null)
                    }}
                  >
                    {t('重选渠道')}
                  </Btn>
                </div>
                {formChannel === 'email' && (
                  createdAccount === null ? (
                    <>
                      <input
                        value={form.account_id}
                        placeholder={t('账号 ID（如 personal-mailbox）')}
                        onChange={(event) => setForm({ ...form, account_id: event.target.value })}
                        className="w-full rounded border border-neutral-700 bg-neutral-950 px-2 py-1 text-xs text-neutral-100"
                      />
                      <input
                        value={form.platform}
                        placeholder={t('IMAP 平台（如 imap.gmail.com）')}
                        onChange={(event) => setForm({ ...form, platform: event.target.value })}
                        className="w-full rounded border border-neutral-700 bg-neutral-950 px-2 py-1 text-xs text-neutral-100"
                      />
                      {formError && <ErrorAlert>{formError}</ErrorAlert>}
                      <Btn
                        tone="primary"
                        disabled={form.account_id.trim() === '' || form.platform.trim() === '' || createMutation.isPending}
                        onClick={() => createMutation.mutate()}
                      >
                        {createMutation.isPending ? t('提交中…') : t('创建并启动')}
                      </Btn>
                      <p className="text-[11px] text-neutral-500">{t('本期仅支持 email 渠道；创建后凭据写 keyring，账号配置热生效，无需重启。')}</p>
                    </>
                  ) : (
                    <>
                      <p className="text-[11px] text-amber-300/90">
                        {t('账号已创建（凭据待写入，health=missing）。补齐登录邮箱与密码后即随重建启动。')}
                      </p>
                      <input
                        value={credential.user}
                        placeholder={t('登录邮箱')}
                        onChange={(event) => setCredential({ ...credential, user: event.target.value })}
                        className="w-full rounded border border-neutral-700 bg-neutral-950 px-2 py-1 text-xs text-neutral-100"
                      />
                      <input
                        type="password"
                        value={credential.password}
                        placeholder={t('凭据密码（存 vault，不落 YAML）')}
                        onChange={(event) => setCredential({ ...credential, password: event.target.value })}
                        className="w-full rounded border border-neutral-700 bg-neutral-950 px-2 py-1 text-xs text-neutral-100"
                      />
                      {formError && <ErrorAlert>{formError}</ErrorAlert>}
                      <Btn
                        tone="primary"
                        disabled={credential.user.trim() === '' || credential.password === '' || rotateBothMutation.isPending}
                        onClick={() => rotateBothMutation.mutate()}
                      >
                        {rotateBothMutation.isPending ? t('提交中…') : t('写入凭据并启动')}
                      </Btn>
                    </>
                  )
                )}
                {formChannel === 'telegram' && (
                  <div className="flex flex-wrap gap-1.5" role="tablist" aria-label={t('Telegram 创建方式')}>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={telegramMode === 'qr'}
                      onClick={() => setTelegramMode('qr')}
                      className={`rounded border px-2 py-1 text-xs transition-colors ${
                        telegramMode === 'qr'
                          ? 'border-emerald-700 bg-emerald-900/40 text-emerald-200'
                          : 'border-neutral-700 bg-neutral-900 text-neutral-300 hover:text-neutral-100'
                      }`}
                    >
                      {t('扫码创建（Managed Bots）')}
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={telegramMode === 'token'}
                      onClick={() => setTelegramMode('token')}
                      className={`rounded border px-2 py-1 text-xs transition-colors ${
                        telegramMode === 'token'
                          ? 'border-emerald-700 bg-emerald-900/40 text-emerald-200'
                          : 'border-neutral-700 bg-neutral-900 text-neutral-300 hover:text-neutral-100'
                      }`}
                    >
                      {t('手工填写 bot token')}
                    </button>
                  </div>
                )}
                {(formChannel === 'wecom' ||
                  formChannel === 'lark' ||
                  (formChannel === 'telegram' && telegramMode === 'qr')) && (
                  <QrOnboardingPanel
                    channel={formChannel}
                    onDone={refreshAccounts}
                  />
                )}
                {formChannel === 'telegram' && telegramMode === 'token' && (
                  <TelegramTokenForm onDone={refreshAccounts} />
                )}
              </>
            )}
          </div>
        )}
        {query.isLoading && <Loading />}
        {query.isError && <ErrorAlert>{errorText(query.error)}</ErrorAlert>}
        {query.data && accounts.length === 0 && <Empty>{t('没有已配置账号')}</Empty>}
        <ul className="space-y-1.5">
          {accounts.map((account, index) => {
            const detailKey = `${String(account.channel)}/${String(account.account_id)}`
            return (
            <li key={`${account.channel}-${account.account_id}-${index}`} className="flex flex-wrap items-center gap-2 rounded border border-neutral-800 bg-neutral-900 px-2.5 py-2">
              <strong className="text-sm text-neutral-100">{String(account.channel)}</strong>
              {typeof account.address === 'string' && account.address !== '' && (
                <code className="text-[11px] text-neutral-300">{account.address}</code>
              )}
              <Badge tone={HEALTH_TONES[String(account.health)] ?? 'muted'}>{t(String(account.health))}</Badge>
              <span className="ml-auto flex items-center gap-1.5">
                <Btn tone="ghost" onClick={() => setOpenDetail((current) => (current === detailKey ? null : detailKey))}>
                  {openDetail === detailKey ? t('收起') : t('详情')}
                </Btn>
                <Btn
                  tone="ghost"
                  disabled={probeMutation.isPending}
                  onClick={() => probeMutation.mutate({ channel: String(account.channel), account_id: String(account.account_id) })}
                >
                  {t('探测')}
                </Btn>
                {/* 停用账号 health 为 "disabled"（accounts_admin 摘注册表+停 fiber），
                    其余状态（online/offline/unbound…）滑块均视为启用侧；落库后经 invalidate 回流。 */}
                <Switch
                  checked={String(account.health) !== 'disabled'}
                  label={t('启用/停用')}
                  disabled={opMutation.isPending}
                  onToggle={(next) =>
                    opMutation.mutate({
                      command: next ? 'enable' : 'disable',
                      channel: String(account.channel),
                      account_id: String(account.account_id),
                    })
                  }
                />
                <Btn
                  tone="ghost"
                  disabled={rotateMutation.isPending}
                  onClick={() => {
                    const name = window.prompt(t('凭据名（如 password / user / aibot_secret / bot_token）') || '')
                    if (name === null || name === '') return
                    const kind = window.prompt(
                      t('凭据来源：file（gateway 本机可读文件）或 env（gateway 进程环境变量）') || '',
                      'file',
                    )
                    if (kind === null) return
                    if (kind !== 'file' && kind !== 'env') {
                      setOpError(t('仅支持 file 或 env 来源；HTTP 不接受明文凭据。'))
                      return
                    }
                    const location = window.prompt(
                      kind === 'file'
                        ? t('文件路径（gateway 本机可读）')
                        : t('环境变量名（gateway 进程中已设置）'),
                    )
                    if (location === null || location.trim() === '') return
                    rotateMutation.mutate({
                      channel: String(account.channel),
                      account_id: String(account.account_id),
                      name,
                      source:
                        kind === 'file'
                          ? { kind: 'file', path: location.trim() }
                          : { kind: 'env', name: location.trim() },
                    })
                  }}
                >
                  {t('轮换凭据')}
                </Btn>
              </span>
              {openDetail === detailKey && (
                <AccountDetailPanel channel={String(account.channel)} accountId={String(account.account_id)} />
              )}
            </li>
            )
          })}
        </ul>
        {opError && <ErrorAlert>{opError}</ErrorAlert>}
        <p className="mt-2 text-[11px] text-neutral-500">
          {t('启用/停用/轮换/探测均需 token；凭据本体不出服务端，凭据轮换只触发 keyring 更新。')}
        </p>
      </Panel>

      {probeResult && (
        <Panel title={t('探测结果')}>
          <pre className="max-h-64 overflow-auto rounded bg-neutral-950 px-2 py-1.5 text-[11px] text-neutral-300">
            {probeResult}
          </pre>
        </Panel>
      )}
    </div>
  )
}
