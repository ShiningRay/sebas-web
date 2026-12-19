// API 客户端（契约 web-agent-console.md §5.2）：
// - token 存模块内存并持久化到 localStorage（key: sebas.token），刷新自动回填；
//   不进 URL、不落日志。本机单用户管理台，存储风险面 = 本机浏览器配置文件。
// - 写命令一律 Authorization: Bearer；读命令匿名可调。
// - 错误回显服务端原文（error / message 字段优先），不吞错、不编造文案。

const TOKEN_STORAGE_KEY = 'sebas.token'

function readStoredToken(): string {
  try {
    return localStorage.getItem(TOKEN_STORAGE_KEY) ?? ''
  } catch {
    return '' // 隐私模式等存储不可用场景：退回内存态
  }
}

let token = readStoredToken()
const tokenListeners = new Set<() => void>()

export function getToken(): string {
  return token
}

export function hasToken(): boolean {
  return token !== ''
}

export function setToken(next: string): void {
  token = next.trim()
  try {
    if (token === '') localStorage.removeItem(TOKEN_STORAGE_KEY)
    else localStorage.setItem(TOKEN_STORAGE_KEY, token)
  } catch {
    // 存储不可用时仅本会话生效
  }
  tokenListeners.forEach((listener) => listener())
}

export function subscribeToken(listener: () => void): () => void {
  tokenListeners.add(listener)
  return () => tokenListeners.delete(listener)
}

export function serverErrorText(status: number, payload: unknown): string {
  const record = payload as { error?: unknown; message?: unknown } | null
  const text = record?.error ?? record?.message
  if (typeof text === 'string' && text.trim() !== '') return text
  return `HTTP ${status}`
}

export class ApiError extends Error {
  readonly status: number
  readonly payload: unknown

  constructor(status: number, payload: unknown) {
    super(serverErrorText(status, payload))
    this.name = 'ApiError'
    this.status = status
    this.payload = payload
  }
}

// 统一把任意错误转成可读文本（ApiError 服务端原文优先）。
export function errorText(error: unknown): string {
  if (error instanceof ApiError) return serverErrorText(error.status, error.payload)
  if (error instanceof Error && error.message) return error.message
  return String(error)
}

interface ApiOptions {
  method?: 'GET' | 'POST'
  params?: Record<string, string | number | boolean>
  body?: unknown
}

export async function api<T = unknown>(path: string, options: ApiOptions = {}): Promise<T> {
  const url = new URL(path, window.location.origin)
  if (options.params) {
    for (const [key, value] of Object.entries(options.params)) {
      url.searchParams.set(key, String(value))
    }
  }
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (token) headers.Authorization = `Bearer ${token}`
  if (options.body !== undefined) headers['Content-Type'] = 'application/json'
  let response: Response
  try {
    response = await fetch(url, {
      method: options.method ?? 'GET',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : null,
      // 30s 上限：后端停止/代理挂起时 fetch 永不落地，react-query 会永远停在
      // isLoading（挂起的 promise 不触发 retry，refetchOnWindowFocus 又是关的）。
      // SSE 事件流走 lib/sse 自己的 fetch，不经此处。
      signal: AbortSignal.timeout(30_000),
    })
  } catch (error) {
    // fetch 层异常归一：30s 无响应（网关停机/假死/代理挂起）的浏览器原文是
    // TimeoutError "signal timed out"，对用户无信息量；连接层拒绝是 TypeError。
    // 都转成可读文案（errorText 走 payload.error），原文不回显。
    if (error instanceof DOMException && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
      throw new ApiError(504, { error: '请求超时（30 秒无响应）：网关可能未运行、正在重启或已假死，确认 gateway 后重试' })
    }
    if (error instanceof TypeError) {
      throw new ApiError(502, { error: '网络错误：无法连接网关（可能未运行），请确认 gateway 后重试' })
    }
    throw error
  }
  const text = await response.text()
  let payload: unknown = null
  try {
    payload = text === '' ? null : JSON.parse(text)
  } catch {
    payload = { raw: text }
  }
  if (!response.ok) throw new ApiError(response.status, payload)
  return payload as T
}

// 写命令前置闸：无 token 直接拒绝，不发请求（与后端 401 语义一致但省一次往返）。
export async function apiWrite<T = unknown>(
  path: string,
  body: unknown,
  options: { method?: 'POST' } = {},
): Promise<T> {
  if (!hasToken()) {
    throw new ApiError(401, { error: '需要 token：请在「设置」页填入管理 token' })
  }
  return api<T>(path, { method: options.method ?? 'POST', body })
}

// POST + query 参数形态的写命令（sessions.archive / dormant / gc 等生命周期命令）。
export async function apiWriteQuery<T = unknown>(
  path: string,
  params: Record<string, string | number | boolean>,
): Promise<T> {
  if (!hasToken()) {
    throw new ApiError(401, { error: '需要 token：请在「设置」页填入管理 token' })
  }
  return api<T>(path, { method: 'POST', params })
}

// token 闸后的命令（route_api / scheduling / commitment / projection 组）：
// 服务端要求 Bearer，无 token 时前端先给出可读错误。
export async function apiAuth<T = unknown>(
  path: string,
  options: ApiOptions = {},
): Promise<T> {
  if (!hasToken()) {
    throw new ApiError(401, { error: '需要 token：请在「设置」页填入管理 token' })
  }
  return api<T>(path, options)
}
