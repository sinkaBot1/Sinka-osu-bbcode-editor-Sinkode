export const PRODUCTION_WORKER_ORIGIN = 'https://sinkode-osu-bbcode.2690153757.workers.dev'

const SEARCH_PATH = '/osu-user/search'
const PROFILE_PATH = '/osu-user'
const REQUEST_TIMEOUT_MS = 15_000
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

export type PlayerWorkerErrorCode =
  | 'invalid_input'
  | 'not_found'
  | 'rate_limited'
  | 'upstream_unavailable'
  | 'upstream_timeout'
  | 'network_error'
  | 'invalid_response'
  | 'invalid_config'
  | 'origin_not_allowed'
  | 'server_misconfigured'
  | 'unknown'

export class PlayerWorkerError extends Error {
  readonly code: PlayerWorkerErrorCode
  readonly status: number
  readonly retryAfter: number | null

  constructor(code: PlayerWorkerErrorCode, status = 0, retryAfter: number | null = null) {
    super(code)
    this.name = 'PlayerWorkerError'
    this.code = code
    this.status = status
    this.retryAfter = retryAfter
  }
}

export interface PlayerSearchUser {
  id: number
  username: string
  avatar_url: string | null
  country_code: string | null
  is_active: boolean
  is_deleted: boolean
  is_online: boolean
  is_supporter: boolean
}

export interface PlayerSearchResponse {
  query: string
  page: number
  total: number
  truncated: boolean
  has_more: boolean
  users: PlayerSearchUser[]
  cached: boolean
}

export interface PlayerProfileResponse {
  id: number
  username: string
  avatar_url: string | null
  raw: string
  cached: boolean
}

/**
 * 解析 Worker 地址。
 *
 * 默认使用已登记的生产 Worker；自动化测试和需要本地 Worker 时，通过
 * `VITE_PLAYER_WORKER_ORIGIN` 指向本机地址。配置值只接受 HTTPS 主机，
 * 或本机 HTTP 地址，避免把用户输入变成任意请求目标。
 */
export function resolveWorkerOrigin(): string {
  const configured = import.meta.env.VITE_PLAYER_WORKER_ORIGIN?.trim()
  if (configured) {
    const origin = normalizeWorkerOrigin(configured)
    if (!origin) throw new PlayerWorkerError('invalid_config')
    return origin
  }

  return PRODUCTION_WORKER_ORIGIN
}

export async function searchPlayers(
  query: string,
  page: number,
  signal?: AbortSignal,
): Promise<PlayerSearchResponse> {
  const url = new URL(SEARCH_PATH, resolveWorkerOrigin())
  url.searchParams.set('q', query)
  url.searchParams.set('page', String(page))

  const body = await requestJson(url, signal)
  if (!isSearchResponse(body)) throw new PlayerWorkerError('invalid_response', 502)
  return body
}

export async function fetchPlayerProfile(
  identifier: string,
  signal?: AbortSignal,
): Promise<PlayerProfileResponse> {
  const url = new URL(PROFILE_PATH, resolveWorkerOrigin())
  url.searchParams.set('id', identifier)

  const body = await requestJson(url, signal)
  if (!isProfileResponse(body)) throw new PlayerWorkerError('invalid_response', 502)
  return body
}

async function requestJson(url: URL, signal?: AbortSignal): Promise<unknown> {
  const controller = new AbortController()
  let timedOut = false
  const abortFromCaller = () => controller.abort()
  signal?.addEventListener('abort', abortFromCaller, { once: true })

  const timeout = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, REQUEST_TIMEOUT_MS)

  try {
    const response = await fetch(url.toString(), {
      method: 'GET',
      headers: { Accept: 'application/json' },
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      cache: 'no-store',
      signal: controller.signal,
    })

    const text = await response.text()
    let body: unknown = null
    if (text) {
      try {
        body = JSON.parse(text) as unknown
      } catch {
        body = null
      }
    }

    if (!response.ok) throw errorFromResponse(response, body)
    if (body === null) throw new PlayerWorkerError('invalid_response', 502)
    return body
  } catch (error) {
    if (error instanceof PlayerWorkerError) throw error
    if (signal?.aborted) throw error
    if (timedOut) throw new PlayerWorkerError('upstream_timeout', 504)
    throw new PlayerWorkerError('network_error')
  } finally {
    clearTimeout(timeout)
    signal?.removeEventListener('abort', abortFromCaller)
  }
}

function errorFromResponse(response: Response, body: unknown): PlayerWorkerError {
  const code = readErrorCode(body)
  const retryAfter = parseRetryAfter(response.headers.get('Retry-After'))

  if (response.status === 404 || code === 'not_found') {
    return new PlayerWorkerError('not_found', response.status)
  }
  if (response.status === 422 || code === 'invalid_input') {
    return new PlayerWorkerError('invalid_input', response.status)
  }
  if (response.status === 429 || code === 'rate_limited') {
    return new PlayerWorkerError('rate_limited', response.status, retryAfter)
  }
  if (response.status === 504 || code === 'upstream_timeout') {
    return new PlayerWorkerError('upstream_timeout', response.status)
  }
  if (code === 'origin_not_allowed') {
    return new PlayerWorkerError('origin_not_allowed', response.status)
  }
  if (code === 'server_misconfigured') {
    return new PlayerWorkerError('server_misconfigured', response.status)
  }
  if (response.status >= 500) {
    return new PlayerWorkerError('upstream_unavailable', response.status)
  }
  return new PlayerWorkerError('unknown', response.status)
}

function readErrorCode(body: unknown): string | null {
  return isRecord(body) && typeof body.error === 'string' ? body.error : null
}

function parseRetryAfter(value: string | null): number | null {
  if (!value) return null
  if (/^\d+$/.test(value.trim())) return Math.max(1, Number(value))
  const date = Date.parse(value)
  if (Number.isNaN(date)) return null
  return Math.max(1, Math.ceil((date - Date.now()) / 1000))
}

function isSearchResponse(value: unknown): value is PlayerSearchResponse {
  return (
    isRecord(value) &&
    typeof value.query === 'string' &&
    typeof value.page === 'number' &&
    Number.isSafeInteger(value.page) &&
    value.page >= 1 &&
    value.page <= 5 &&
    typeof value.total === 'number' &&
    Number.isSafeInteger(value.total) &&
    value.total >= 0 &&
    typeof value.truncated === 'boolean' &&
    typeof value.has_more === 'boolean' &&
    Array.isArray(value.users) &&
    value.users.every(isSearchUser) &&
    typeof value.cached === 'boolean'
  )
}

function isSearchUser(value: unknown): value is PlayerSearchUser {
  return (
    isRecord(value) &&
    typeof value.id === 'number' &&
    Number.isSafeInteger(value.id) &&
    typeof value.username === 'string' &&
    (value.avatar_url === null || typeof value.avatar_url === 'string') &&
    (value.country_code === null || typeof value.country_code === 'string') &&
    typeof value.is_active === 'boolean' &&
    typeof value.is_deleted === 'boolean' &&
    typeof value.is_online === 'boolean' &&
    typeof value.is_supporter === 'boolean'
  )
}

function isProfileResponse(value: unknown): value is PlayerProfileResponse {
  return (
    isRecord(value) &&
    typeof value.id === 'number' &&
    Number.isSafeInteger(value.id) &&
    typeof value.username === 'string' &&
    (value.avatar_url === null || typeof value.avatar_url === 'string') &&
    typeof value.raw === 'string' &&
    typeof value.cached === 'boolean'
  )
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function normalizeWorkerOrigin(value: string): string | null {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return null
  }

  if (url.username || url.password || url.pathname !== '/' || url.search || url.hash) return null
  if (url.protocol === 'https:') return url.origin
  if (url.protocol === 'http:' && LOCAL_HOSTS.has(url.hostname)) return url.origin
  return null
}
