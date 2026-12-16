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
    mutationFn: (input: { command: 'disable' | 'enable' | 'rotate-credential'; channel: string; account_id: string }) =>
      accountAction(input.command, { channel: input.channel, account_id: input.account_id }),
    onSuccess: async () => {
      setOpError('')
      await queryClient.invalidateQueries({ queryKey: ['accounts'] })
    },
    onError: (error) => setOpError(errorText(error)),
  })

  const accounts = query.data?.accounts ?? []
  const [openDetail, setOpenDetail] = useState<string | null>(null)

  // 添加账号（accounts.create 写管线，本期仅 email）：凭据经后端进 vault，
  // YAML 只留 keyring 引用；落盘即热启动适配器，无需重启。
  const [showForm, setShowForm] = useState(false)
  const [form, setForm] = useState({ account_id: '', platform: '', user: '', password: '' })
  const [formError, setFormError] = useState('')
  const createMutation = useMutation({
    mutationFn: () =>
      accountsCreate({
        channel: 'email',
        account_id: form.account_id.trim(),
        platform: form.platform.trim(),
        user: form.user.trim(),
        password: form.password,
      }),
    onSuccess: async () => {
      setFormError('')
      setShowForm(false)
      setForm({ account_id: '', platform: '', user: '', password: '' })
      await queryClient.invalidateQueries({ queryKey: ['accounts'] })
    },
    onError: (error) => setFormError(errorText(error)),
  })

  return (
    <div className="space-y-3">
      <Panel
        title={t('渠道账号（{{n}}）', { n: accounts.length })}
        actions={
          <Btn tone="ghost" onClick={() => setShowForm((v) => !v)}>
            {showForm ? t('收起') : t('＋ 添加账号')}
          </Btn>
        }
      >
        {showForm && (
          <div className="mb-2 space-y-1.5 rounded border border-neutral-800 bg-neutral-950/60 p-2">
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
            <input
              value={form.user}
              placeholder={t('登录邮箱')}
              onChange={(event) => setForm({ ...form, user: event.target.value })}
              className="w-full rounded border border-neutral-700 bg-neutral-950 px-2 py-1 text-xs text-neutral-100"
            />
            <input
              type="password"
              value={form.password}
              placeholder={t('凭据密码（存 vault，不落 YAML）')}
              onChange={(event) => setForm({ ...form, password: event.target.value })}
              className="w-full rounded border border-neutral-700 bg-neutral-950 px-2 py-1 text-xs text-neutral-100"
            />
            {formError && <ErrorAlert>{formError}</ErrorAlert>}
            <Btn
              tone="primary"
              disabled={
                form.account_id.trim() === '' ||
                form.platform.trim() === '' ||
                form.user.trim() === '' ||
                form.password === '' ||
                createMutation.isPending
              }
              onClick={() => createMutation.mutate()}
            >
              {createMutation.isPending ? t('提交中…') : t('创建并启动')}
            </Btn>
            <p className="text-[11px] text-neutral-500">{t('本期仅支持 email 渠道；创建后凭据写 keyring，账号配置热生效，无需重启。')}</p>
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
                  disabled={opMutation.isPending}
                  onClick={() => opMutation.mutate({ command: 'rotate-credential', channel: String(account.channel), account_id: String(account.account_id) })}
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
