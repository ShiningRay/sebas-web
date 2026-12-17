// 账号视图：accounts.list（未装配控制面时仍是注册表只读投影）+
// channels.probe / enable / disable / rotate-credential（token）。

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { accountAction, accountsCreate, accountsGet, accountsList, channelsProbe } from '../api/commands'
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
// mode 对齐接入现状：form=accounts.create 已接线（Q4 不接凭据）；qr-preview=扫码
// onboarding 预览——内核与飞书/企微适配器已落地主仓 M8.7，但 admin HTTP 面未接线
// （channel-qr-onboarding.md §非目标把 Web 入口列为后续）；disabled=无接入通道。
const ADDABLE_CHANNELS: Array<{ type: string; mode: 'form' | 'qr-preview' | 'disabled' }> = [
  { type: 'email', mode: 'form' },
  { type: 'wecom', mode: 'qr-preview' },
  { type: 'lark', mode: 'qr-preview' },
  { type: 'telegram', mode: 'disabled' },
  { type: 'slack', mode: 'disabled' },
]

// 扫码接入预览面板（wecom/lark）：流程与凭据形态对齐 channel-qr-onboarding.md
// §3.1–§3.3（begin→qr_ready→polling→authorized→credential_store→config_commit→
// probe→done）。按不伪造数据原则：二维码区是占位，不渲染假码、不模拟轮询状态；
// 后端接线后替换占位块。
function QrOnboardingPanel({ channel }: { channel: 'wecom' | 'lark' }) {
  const { t } = useTranslation()
  const steps = [t('扫码授权'), t('自动获取凭据'), t('写入 vault 与账号配置'), t('探测连接')]
  return (
    <div className="space-y-2">
      <p className="rounded border border-amber-900/60 bg-amber-950/40 px-2 py-1.5 text-[11px] text-amber-300/90">
        {t('提案预览：Web 扫码入口待后端接线；CLI 已可用——sebas setup 渠道步骤选「扫码创建」。')}
      </p>
      <div className="flex flex-wrap items-start gap-3">
        <div
          aria-hidden
          className="flex size-24 shrink-0 items-center justify-center rounded border border-dashed border-neutral-700 bg-neutral-950 p-2 text-center text-[10px] leading-tight text-neutral-600"
        >
          {t('二维码待服务端下发')}
        </div>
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
              : t('设备授权扫码新建飞书应用（仅允许新建），取得 App ID 与 App Secret，账号以 ws-longconn 模式接入。')}
          </p>
        </div>
      </div>
    </div>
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
  const rows: Array<[string, string]> = [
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
      <p className="text-[10px] text-neutral-600">{t('凭据值存 vault，不回显。')}</p>
    </div>
  )
}

export function AccountsPage() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const query = useQuery({ queryKey: ['accounts'], queryFn: accountsList, retry: false })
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

  // 轮换凭据（列表行）：rotate 需 name+secret（WP3 起改 source-only）。
  const rotateMutation = useMutation({
    mutationFn: (input: { channel: string; account_id: string; name: string; secret: string }) =>
      accountAction('rotate-credential', {
        channel: input.channel,
        account_id: input.account_id,
        name: input.name,
        secret: input.secret,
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
  // wecom/lark 为扫码接入预览（后端内核已落地，admin HTTP 面待接线）。
  const [showForm, setShowForm] = useState(false)
  const [formChannel, setFormChannel] = useState<string | null>(null)
  const [form, setForm] = useState({ account_id: '', platform: '' })
  const [credential, setCredential] = useState({ user: '', password: '' })
  const [createdAccount, setCreatedAccount] = useState<string | null>(null)
  const [formError, setFormError] = useState('')
  const closeForm = () => {
    setShowForm(false)
    setFormChannel(null)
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
                          : channel.mode === 'qr-preview'
                            ? t('扫码接入 · 预览')
                            : t('暂不支持创建')}
                      </span>
                    </button>
                  ))}
                </div>
                <p className="text-[11px] text-neutral-500">
                  {t('企业微信/飞书为扫码预览，待后端接线后可实际创建；置灰渠道暂无接入通道。')}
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
                {(formChannel === 'wecom' || formChannel === 'lark') && <QrOnboardingPanel channel={formChannel} />}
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
                    const name = window.prompt(t('凭据名（如 password / user / aibot_secret）') || '')
                    if (name === null || name === '') return
                    const secret = window.prompt(t('轮换凭据：输入新值（存 vault，不回显）') || '')
                    if (secret === null || secret === '') return
                    rotateMutation.mutate({
                      channel: String(account.channel),
                      account_id: String(account.account_id),
                      name,
                      secret,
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
