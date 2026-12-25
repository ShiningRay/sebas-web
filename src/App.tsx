// 应用基座：顶栏（品牌 / 连接态 / 审批角标）+ 分组侧边导航（对齐原型信息架构）
// + HashRouter 路由（同源嵌入后服务器只有静态白名单，hash 路由免服务端回退）。
// SSE 连接随 App 挂载启动；每批事件到达后失效 react-query 缓存（SSE 只作提示，
// 权威状态走查询）。

import { useEffect, useState, useSyncExternalStore } from 'react'
import type { ReactNode } from 'react'
import { HashRouter, NavLink, Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom'
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { currentLocale, setLocale } from './i18n'
import { eventFeed } from './lib/sse'
import { agentActivityFeed } from './lib/agentActivityFeed'
import { hasToken, setToken, subscribeToken } from './lib/api'
import { approvalsPending } from './api/commands'
import { AgentsPage } from './pages/AgentsPage'
import { AgentDetailPage } from './pages/AgentDetailPage'
import { SessionsPage } from './pages/SessionsPage'
import { ApprovalsPage } from './pages/ApprovalsPage'
import { TodayPage } from './pages/TodayPage'
import { CommitmentsPage } from './pages/CommitmentsPage'
import { CalendarPage } from './pages/CalendarPage'
import { WorkflowsPage } from './pages/WorkflowsPage'
import { RunsPage } from './pages/RunsPage'
import { ForksPage } from './pages/ForksPage'
import { MemoryPage } from './pages/MemoryPage'
import { ToolsPage } from './pages/ToolsPage'
import { SkillsPage } from './pages/SkillsPage'
import { PluginsPage } from './pages/PluginsPage'
import { ModelsPage } from './pages/ModelsPage'
import { MetricsPage } from './pages/MetricsPage'
import { EventsPage } from './pages/EventsPage'
import { AccountsPage } from './pages/AccountsPage'
import { BindingsPage } from './pages/BindingsPage'
import { SettingsPage } from './pages/SettingsPage'
import { CoveragePage, NotWiredPage } from './pages/CoveragePage'
import { Badge, Btn, ErrorAlert } from './components/ui'

const NAV_GROUPS: { label: string; items: { to: string; label: string; icon: string }[] }[] = [
  {
    label: '主轴',
    items: [
      { to: '/bindings', label: '概览', icon: '◫' },
      { to: '/agents', label: '智能体', icon: '◈' },
      { to: '/today', label: '今天', icon: '☀' },
      { to: '/commitments', label: '承诺', icon: '◷' },
      { to: '/calendar', label: '日历', icon: '📅' },
    ],
  },
  {
    label: '编排',
    items: [
      { to: '/workflows', label: '工作流', icon: '⧉' },
      { to: '/runs', label: '运行', icon: '▶' },
    ],
  },
  {
    label: '接入',
    items: [{ to: '/accounts', label: '账号', icon: '📮' }],
  },
  {
    label: '能力',
    items: [
      { to: '/tools', label: '工具', icon: '🔧' },
      { to: '/skills', label: '技能', icon: '📚' },
      { to: '/plugins', label: '插件', icon: '🧩' },
      { to: '/mcp', label: 'MCP', icon: '🔌' },
    ],
  },
  {
    label: '平台',
    items: [
      { to: '/metrics', label: '指标', icon: '📈' },
      { to: '/models', label: '模型', icon: '🧠' },
      { to: '/security', label: '安全', icon: '🛡️' },
      { to: '/events', label: '事件', icon: '📡' },
      { to: '/settings', label: '设置', icon: '⚙️' },
    ],
  },
  {
    label: '原型',
    items: [{ to: '/coverage', label: '覆盖矩阵', icon: '▦' }],
  },
]

function useTokenFlag(): boolean {
  return useSyncExternalStore(subscribeToken, hasToken, hasToken)
}

function ApprovalBadge() {
  const query = useQuery({
    queryKey: ['approvals'],
    queryFn: approvalsPending,
    refetchInterval: 20_000,
    retry: false,
  })
  const count = query.data?.pending.length ?? 0
  if (count === 0) return null
  return (
    <NavLink to="/approvals" className="flex items-center gap-1">
      <Badge tone="warn">⚑ {count}</Badge>
    </NavLink>
  )
}

function FeedStatusBadge() {
  const { t } = useTranslation()
  const snapshot = useSyncExternalStore(eventFeed.subscribe, eventFeed.getSnapshot.bind(eventFeed))
  const status = snapshot.status
  const tone =
    status === 'live' ? 'ok' : status === 'connecting' || status === 'retry' ? 'warn' : status === 'needs-token' ? 'error' : 'muted'
  const label =
    status === 'live'
      ? t('实时')
      : status === 'connecting'
        ? t('连接中')
        : status === 'retry'
          ? t('重连中')
          : status === 'needs-token'
            ? t('事件流需 token')
            : status === 'stopped'
              ? t('已停止')
              : t('未连接')
  return <Badge tone={tone}>{label}</Badge>
}

// 语言切换：zh/en 二态，持久化见 i18n/index.ts；useTranslation 订阅语言事件触发整树重渲染。
function LocaleSwitch() {
  const { t } = useTranslation()
  return (
    <button
      type="button"
      title={t('切换语言 / Switch language')}
      onClick={() => setLocale(currentLocale() === 'zh' ? 'en' : 'zh')}
      className="rounded border border-neutral-700 bg-transparent px-1.5 py-0.5 text-[11px] text-neutral-300 transition-colors hover:bg-neutral-800"
    >
      {currentLocale() === 'zh' ? 'EN' : '中'}
    </button>
  )
}

function Layout() {
  const { t } = useTranslation()
  const tokenSet = useTokenFlag()
  // 绑定画布是工作台面：全宽不限列，其余页面维持 max-w-6xl 阅读列宽
  const canvasFullBleed = useLocation().pathname.startsWith('/bindings')

  useEffect(() => {
    eventFeed.start()
    return () => eventFeed.stop()
  }, [])

  // token 变化后重启事件流（401 → needs-token 后填入 token 即恢复）。
  useEffect(() => {
    if (tokenSet) eventFeed.start()
  }, [tokenSet])

  return (
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-10 flex items-center gap-3 border-b border-neutral-800 bg-neutral-900/95 px-3 py-2 backdrop-blur">
        <span className="flex h-7 w-7 items-center justify-center rounded bg-emerald-700 text-xs font-bold text-white">S</span>
        <strong className="text-sm text-neutral-100">{t('Sebas Web 控制台')}</strong>
        <span className="hidden text-[11px] text-neutral-500 sm:inline">{t('权威状态走持久快照 · 事件流是旁路提示')}</span>
        <span className="ml-auto flex items-center gap-2">
          <LocaleSwitch />
          <ApprovalBadge />
          <FeedStatusBadge />
          <Badge tone={tokenSet ? 'ok' : 'muted'}>{tokenSet ? t('token 已录入') : t('匿名')}</Badge>
        </span>
      </header>
      <div className="flex min-h-0 flex-1">
        <nav aria-label={t('主导航')} className="w-48 shrink-0 space-y-3 overflow-y-auto border-r border-neutral-800 bg-neutral-900/40 px-2 py-3 max-lg:hidden">
          {NAV_GROUPS.map((group) => (
            <div key={group.label}>
              <h2 className="px-2 pb-1 text-[11px] text-neutral-600">{t(group.label)}</h2>
              <ul className="space-y-0.5">
                {group.items.map((item) => (
                  <li key={item.to}>
                    <NavLink
                      to={item.to}
                      className={({ isActive }) =>
                        `flex items-center gap-2 rounded px-2 py-1.5 text-xs transition-colors ${
                          isActive ? 'bg-emerald-900/40 text-emerald-200' : 'text-neutral-300 hover:bg-neutral-800'
                        }`
                      }
                    >
                      <span aria-hidden className="w-4 text-center">{item.icon}</span>
                      {t(item.label)}
                    </NavLink>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>
        {/* 窄屏：导航折叠为顶部横向滚动条 */}
        <nav aria-label={t('主导航（窄屏）')} className="min-w-0 flex-1 overflow-y-auto">
          <div className="flex gap-1 overflow-x-auto border-b border-neutral-800 bg-neutral-900/60 px-2 py-2 lg:hidden">
            {NAV_GROUPS.flatMap((group) => group.items).map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) =>
                  `shrink-0 rounded px-2 py-1 text-xs whitespace-nowrap ${
                    isActive ? 'bg-emerald-900/40 text-emerald-200' : 'text-neutral-300 hover:bg-neutral-800'
                  }`
                }
              >
                {t(item.label)}
              </NavLink>
            ))}
          </div>
          <main className={canvasFullBleed ? 'w-full p-3' : 'mx-auto w-full max-w-6xl p-3'}>
            <Outlet />
          </main>
        </nav>
      </div>
    </div>
  )
}

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 5_000, refetchOnWindowFocus: false },
  },
})

function ShellRoutes() {
  const { t } = useTranslation()
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route path="/" element={<AgentsPage />} />
        <Route path="/agents" element={<AgentsPage />} />
        <Route path="/agents/:agentId" element={<AgentDetailPage />} />
        <Route path="/today" element={<TodayPage />} />
        <Route path="/commitments" element={<CommitmentsPage />} />
        <Route path="/calendar" element={<CalendarPage />} />
        <Route path="/sessions" element={<SessionsPage />} />
        <Route path="/forks" element={<ForksPage />} />
        <Route path="/approvals" element={<ApprovalsPage />} />
        <Route path="/memory" element={<MemoryPage />} />
        <Route path="/workflows" element={<WorkflowsPage />} />
        <Route path="/runs" element={<RunsPage />} />
        {/* 旧 /triggers 触发器视图已并入工作流页，重定向保旧链接可用 */}
        <Route path="/triggers" element={<Navigate to="/workflows" replace />} />
        <Route path="/accounts" element={<AccountsPage />} />
        <Route path="/bindings" element={<BindingsPage />} />
        <Route path="/tools" element={<ToolsPage />} />
        <Route path="/skills" element={<SkillsPage />} />
        <Route path="/plugins" element={<PluginsPage />} />
        <Route
          path="/mcp"
          element={
            <NotWiredPage
              view={t('MCP')}
              note={t('MCP 服务端独立挂载在 /mcp（streamable-http，契约 §9.1），不属于管理命令面；插件域里的 mcp 能力走插件视图。')}
            />
          }
        />
        <Route path="/metrics" element={<MetricsPage />} />
        <Route path="/models" element={<ModelsPage />} />
        {/* 旧 /config 已并入设置页，重定向保旧链接可用 */}
        <Route path="/config" element={<Navigate to="/settings" replace />} />
        <Route
          path="/security"
          element={
            <NotWiredPage
              view={t('安全')}
              note={t('无专门安全命令：CSP/安全头由网关强制（§5.4），token 闸 fail-closed，密钥只存服务端与 OS keyring。')}
            />
          }
        />
        <Route path="/events" element={<EventsPage />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="/coverage" element={<CoveragePage />} />
        <Route path="*" element={<AgentsPage />} />
      </Route>
    </Routes>
  )
}

// 登录门槛：无 token 时不渲染主界面，只给 token 录入屏。
// 录入时先经数据面读命令（agents.list 已收紧为需 token）校验，401 不放行，
// 避免把无效 token 静默持久化；校验通过才 setToken（触发订阅重渲染进主界面）。
function TokenGate() {
  const { t } = useTranslation()
  const [value, setValue] = useState('')
  const [error, setError] = useState('')
  const [checking, setChecking] = useState(false)

  async function submit() {
    const next = value.trim()
    if (next === '' || checking) return
    setChecking(true)
    setError('')
    try {
      const resp = await fetch('/api/v1/agents.list', { headers: { Authorization: `Bearer ${next}` } })
      if (resp.status === 401) {
        setError(t('token 无效：与服务端 SEBAS_HTTP_TOKEN 不一致。'))
        setChecking(false)
        return
      }
      if (!resp.ok) {
        setError(`${t('校验请求失败：')}HTTP ${resp.status}`)
        setChecking(false)
        return
      }
      setToken(next)
    } catch {
      setError(t('网关不可达：请确认 gateway 已启动。'))
      setChecking(false)
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center p-4">
      <div className="w-full max-w-sm space-y-3 rounded-lg border border-neutral-800 bg-neutral-900/60 p-4">
        <div className="flex items-center gap-2">
          <span className="flex h-7 w-7 items-center justify-center rounded bg-emerald-700 text-xs font-bold text-white">S</span>
          <strong className="text-sm text-neutral-100">{t('Sebas Web 控制台')}</strong>
        </div>
        <p className="text-xs text-neutral-400">
          {t('需要管理 token 登录。token 保存在浏览器 localStorage（仅本机本浏览器），刷新自动回填；服务端来源：')}
          <code className="text-neutral-300">SEBAS_HTTP_TOKEN</code>{t('环境变量（gateway 启动时读取）。')}
        </p>
        <input
          type="password"
          value={value}
          placeholder={t('粘贴管理 token')}
          onChange={(event) => setValue(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') void submit()
          }}
          className="w-full rounded border border-neutral-700 bg-neutral-950 px-2 py-1.5 text-xs text-neutral-100"
        />
        {error && <ErrorAlert>{error}</ErrorAlert>}
        <Btn tone="primary" disabled={value.trim() === '' || checking} onClick={() => void submit()}>
          {checking ? t('校验中…') : t('登录')}
        </Btn>
      </div>
    </div>
  )
}

export function AppShell() {
  // Agent 在途状态跟踪（内部复用共享 eventFeed，随 AppShell 生命周期启停）
  useEffect(() => agentActivityFeed.start(), [])

  // SSE 批次 → 失效相关查询（审批/会话/智能体/运行），保持与零构建面板同口径。
  useEffect(() => {
    const unsubscribe = eventFeed.addBatchListener((events) => {
      if (events.length === 0) {
        void queryClient.invalidateQueries()
        return
      }
      const types = new Set(events.map((event) => event.type))
      if ([...types].some((type) => type.startsWith('event.approval'))) {
        void queryClient.invalidateQueries({ queryKey: ['approvals'] })
      }
      if ([...types].some((type) => type.startsWith('event.agent'))) {
        void queryClient.invalidateQueries({ queryKey: ['agents'] })
      }
      if ([...types].some((type) => type.startsWith('event.run') || type.startsWith('event.fork'))) {
        void queryClient.invalidateQueries({ queryKey: ['runs'] })
      }
      void queryClient.invalidateQueries({ queryKey: ['sessions'] })
    })
    return unsubscribe
  }, [])

  return (
    <QueryClientProvider client={queryClient}>
      <TokenGateWhenNeeded>
        <HashRouter>
          <ShellRoutes />
        </HashRouter>
      </TokenGateWhenNeeded>
    </QueryClientProvider>
  )
}

// 无 token → 登录屏；token 在（含持久化回填）→ 主界面。订阅 token 变化即时切换。
function TokenGateWhenNeeded({ children }: { children: ReactNode }) {
  const tokenSet = useTokenFlag()
  if (!tokenSet) return <TokenGate />
  return <>{children}</>
}
