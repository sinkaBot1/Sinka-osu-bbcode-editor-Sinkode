import { MODES, parseIdentifier, parseSearchPage, parseSearchQuery } from './lib.js'

const TOKEN_URL = 'https://osu.ppy.sh/oauth/token'
const USERS_URL = 'https://osu.ppy.sh/api/v2/users'
const SEARCH_URL = 'https://osu.ppy.sh/api/v2/search'
const USER_AGENT = 'SinkodePlayerPageWorker/0.1 (+https://sinkodeosu.site)'
const CACHE_TTL_MS = 5 * 60 * 1000
const SEARCH_EMPTY_CACHE_TTL_MS = 60 * 1000
const TOKEN_SAFETY_MS = 60 * 1000
const UPSTREAM_TIMEOUT_MS = 10_000
const MAX_CACHE_ENTRIES = 500
const MAX_RATE_BUCKETS = 2_000
const SEARCH_PAGE_SIZE = 20
const SEARCH_MAX_RESULTS = 100
const SEARCH_MAX_PAGE = 5
const USER_CACHE_PATH = '/__cache/osu-user/'
const SEARCH_CACHE_PATH = '/__cache/osu-search/'

const DEFAULT_ALLOWED_ORIGINS = [
  'https://sinkodeosu.site',
  'https://www.sinkodeosu.site',
  'https://osusinkode.top',
  'https://www.osusinkode.top',
  'http://localhost:15173',
  'http://127.0.0.1:15173',
  'http://localhost:4173',
  'http://127.0.0.1:4173',
  'http://localhost:4174',
  'http://127.0.0.1:4174',
]

let tokenCache = null
const responseCache = new Map()
const rateBuckets = new Map()
let globalBucket = { window: 0, count: 0 }

class HttpError extends Error {
  constructor(status, code, retryAfter = null) {
    super(code)
    this.status = status
    this.code = code
    this.retryAfter = retryAfter
  }
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url)
    const origin = request.headers.get('Origin')
    const allowedOrigins = getAllowedOrigins(env)

    if (request.method === 'OPTIONS') {
      if (!origin) return json({ error: 'origin_required' }, 400, null, { Allow: 'GET, OPTIONS' })
      if (!allowedOrigins.includes(origin)) {
        return json({ error: 'origin_not_allowed' }, 403, null)
      }
      return new Response(null, { status: 204, headers: corsHeaders(origin) })
    }

    if (request.method !== 'GET') {
      return json({ error: 'method_not_allowed' }, 405, null, { Allow: 'GET, OPTIONS' })
    }

    if (origin && !allowedOrigins.includes(origin)) {
      return json({ error: 'origin_not_allowed' }, 403, null)
    }

    if (url.pathname === '/health') {
      return json({ ok: true }, 200, origin, { 'Cache-Control': 'no-store' })
    }

    if (url.pathname === '/osu-user/search') {
      return handleSearch(request, url, env, ctx, origin)
    }

    if (url.pathname !== '/osu-user') {
      return json({ error: 'not_found' }, 404, origin)
    }

    const ip = clientIp(request)
    const now = Date.now()
    const limited = checkRateLimit(ip, env, now)
    if (!limited.ok) {
      return json({ error: 'rate_limited' }, 429, origin, {
        'Retry-After': String(limited.retryAfter),
      })
    }

    const rawId = url.searchParams.get('id') ?? url.searchParams.get('user')
    const parsed = parseIdentifier(rawId ?? '')
    if (!parsed.ok) return json({ error: 'invalid_input' }, 422, origin)

    const mode = (url.searchParams.get('mode') ?? 'osu').toLowerCase()
    if (!MODES.has(mode)) return json({ error: 'invalid_input' }, 422, origin)

    const cacheKey = `${mode}:${parsed.identifier.toLowerCase()}`
    const cached = await getCached(cacheKey, now, request.url, USER_CACHE_PATH, isUserBody)
    if (cached) return json({ ...cached, cached: true }, 200, origin)

    let config
    try {
      config = getConfig(env)
    } catch {
      return json({ error: 'server_misconfigured' }, 500, origin)
    }

    try {
      const body = await loadUser(parsed.identifier, mode, config)
      await setCached(cacheKey, body, now, ctx, request.url, USER_CACHE_PATH, CACHE_TTL_MS)
      return json({ ...body, cached: false }, 200, origin)
    } catch (err) {
      return errorResponse(err, origin)
    }
  },
}

async function handleSearch(request, url, env, ctx, origin) {
  const ip = clientIp(request)
  const now = Date.now()
  const limited = checkRateLimit(ip, env, now)
  if (!limited.ok) {
    return json({ error: 'rate_limited' }, 429, origin, {
      'Retry-After': String(limited.retryAfter),
    })
  }

  const queryResult = parseSearchQuery(url.searchParams.get('q') ?? '')
  if (!queryResult.ok) return json({ error: 'invalid_input' }, 422, origin)

  const pageResult = parseSearchPage(url.searchParams.get('page'))
  if (!pageResult.ok) return json({ error: 'invalid_input' }, 422, origin)

  const { query } = queryResult
  const { page } = pageResult
  const cacheKey = `search:${page}:${query.toLowerCase()}`
  const cached = await getCached(
    cacheKey,
    now,
    request.url,
    SEARCH_CACHE_PATH,
    isSearchBody,
    CACHE_TTL_MS,
  )
  if (cached) {
    setMemoryCached(
      cacheKey,
      cached,
      now,
      cached.users.length ? CACHE_TTL_MS : SEARCH_EMPTY_CACHE_TTL_MS,
    )
    return json({ ...cached, cached: true }, 200, origin, {
      'Cache-Control': 'private, max-age=60',
    })
  }

  let config
  try {
    config = getConfig(env)
  } catch {
    return json({ error: 'server_misconfigured' }, 500, origin)
  }

  try {
    const body = await loadSearch(query, page, config)
    const ttl = body.users.length ? CACHE_TTL_MS : SEARCH_EMPTY_CACHE_TTL_MS
    await setCached(cacheKey, body, now, ctx, request.url, SEARCH_CACHE_PATH, ttl)
    return json({ ...body, cached: false }, 200, origin, {
      'Cache-Control': 'private, max-age=60',
    })
  } catch (err) {
    return errorResponse(err, origin)
  }
}

async function loadSearch(query, page, config) {
  let token = await getAccessToken(config, false)
  let res = await requestSearch(query, page, token)

  if (res.status === 401) {
    token = await getAccessToken(config, true)
    res = await requestSearch(query, page, token)
  }

  if (res.status === 400 || res.status === 422) throw new HttpError(422, 'invalid_input')
  if (res.status === 429) {
    throw new HttpError(429, 'rate_limited', res.headers.get('Retry-After'))
  }
  if (!res.ok) {
    console.error('osu search returned', res.status)
    throw new HttpError(502, 'upstream_unavailable')
  }

  let data
  try {
    data = await res.json()
  } catch {
    throw new HttpError(502, 'upstream_unavailable')
  }

  return normalizeSearch(data, query, page)
}

async function requestSearch(query, page, token) {
  const target = new URL(SEARCH_URL)
  target.searchParams.set('mode', 'user')
  target.searchParams.set('query', query)
  target.searchParams.set('page', String(page))

  try {
    return await fetchWithTimeout(target.toString(), {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
        'User-Agent': USER_AGENT,
      },
    })
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new HttpError(504, 'upstream_timeout')
    }
    throw new HttpError(502, 'upstream_unavailable')
  }
}

function normalizeSearch(data, query, page) {
  const section = data && typeof data === 'object' ? data.user : null
  if (!section || !Array.isArray(section.data)) {
    throw new HttpError(502, 'upstream_unavailable')
  }

  const total =
    Number.isSafeInteger(section.total) && section.total >= 0 ? section.total : section.data.length

  const ranked = section.data
    .map((user, index) => toSearchUser(user, index))
    .filter(Boolean)
    .sort(
      (a, b) => matchRank(a.username, query) - matchRank(b.username, query) || a.index - b.index,
    )

  const users = ranked.map(({ index, ...user }) => user)
  const accessibleTotal = Math.min(total, SEARCH_MAX_RESULTS)

  return {
    query,
    page,
    total,
    truncated: total > SEARCH_MAX_RESULTS,
    has_more: page < SEARCH_MAX_PAGE && page * SEARCH_PAGE_SIZE < accessibleTotal,
    users,
  }
}

function toSearchUser(user, index) {
  if (!user || typeof user.id !== 'number' || typeof user.username !== 'string') return null

  return {
    index,
    id: user.id,
    username: user.username,
    avatar_url: typeof user.avatar_url === 'string' ? user.avatar_url : null,
    country_code: typeof user.country_code === 'string' ? user.country_code : null,
    is_active: Boolean(user.is_active),
    is_deleted: Boolean(user.is_deleted),
    is_online: Boolean(user.is_online),
    is_supporter: Boolean(user.is_supporter),
  }
}

function matchRank(username, query) {
  const name = username.toLowerCase()
  const needle = query.toLowerCase()
  if (name === needle) return 0
  if (name.startsWith(needle)) return 1
  if (name.includes(needle)) return 2
  return 3
}

function errorResponse(err, origin) {
  if (err instanceof HttpError) {
    const headers = {}
    if (err.retryAfter) headers['Retry-After'] = err.retryAfter
    return json({ error: err.code }, err.status, origin, headers)
  }

  console.error('unexpected worker error', err instanceof Error ? err.message : String(err))
  return json({ error: 'upstream_unavailable' }, 502, origin)
}

async function loadUser(identifier, mode, config) {
  let token = await getAccessToken(config, false)
  let res = await requestUser(identifier, mode, token)

  if (res.status === 401) {
    token = await getAccessToken(config, true)
    res = await requestUser(identifier, mode, token)
  }

  if (res.status === 404 || res.status === 403) throw new HttpError(404, 'not_found')
  if (res.status === 429) {
    throw new HttpError(429, 'rate_limited', res.headers.get('Retry-After'))
  }
  if (!res.ok) {
    console.error('osu api returned', res.status)
    throw new HttpError(502, 'upstream_unavailable')
  }

  let data
  try {
    data = await res.json()
  } catch {
    throw new HttpError(502, 'upstream_unavailable')
  }

  if (
    !data ||
    typeof data !== 'object' ||
    typeof data.id !== 'number' ||
    typeof data.username !== 'string'
  ) {
    throw new HttpError(502, 'upstream_unavailable')
  }

  return {
    id: data.id,
    username: data.username,
    avatar_url: typeof data.avatar_url === 'string' ? data.avatar_url : null,
    raw: typeof data.page?.raw === 'string' ? data.page.raw : '',
  }
}

async function getAccessToken(config, force) {
  const now = Date.now()
  if (!force && tokenCache && tokenCache.expiresAt > now) return tokenCache.value

  let res
  try {
    res = await fetchWithTimeout(TOKEN_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
        'User-Agent': USER_AGENT,
      },
      body: new URLSearchParams({
        client_id: config.clientId,
        client_secret: config.clientSecret,
        grant_type: 'client_credentials',
        scope: 'public',
      }).toString(),
    })
  } catch {
    throw new HttpError(502, 'upstream_unavailable')
  }

  if (!res.ok) {
    console.error('osu token endpoint returned', res.status)
    throw new HttpError(502, 'upstream_unavailable')
  }

  let data
  try {
    data = await res.json()
  } catch {
    throw new HttpError(502, 'upstream_unavailable')
  }

  if (
    !data ||
    typeof data.access_token !== 'string' ||
    typeof data.expires_in !== 'number' ||
    data.expires_in <= 0
  ) {
    throw new HttpError(502, 'upstream_unavailable')
  }

  tokenCache = {
    value: data.access_token,
    expiresAt: now + data.expires_in * 1000 - TOKEN_SAFETY_MS,
  }
  return tokenCache.value
}

async function requestUser(identifier, mode, token) {
  const target = `${USERS_URL}/${encodeURIComponent(identifier)}/${mode}?page`
  try {
    return await fetchWithTimeout(target, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
        'User-Agent': USER_AGENT,
      },
    })
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new HttpError(504, 'upstream_timeout')
    }
    throw new HttpError(502, 'upstream_unavailable')
  }
}

async function fetchWithTimeout(url, init) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS)
  try {
    return await fetch(url, { ...init, signal: controller.signal })
  } finally {
    clearTimeout(timer)
  }
}

function getConfig(env) {
  const clientId = String(env.OSU_CLIENT_ID ?? '').trim()
  const clientSecret = String(env.OSU_CLIENT_SECRET ?? '').trim()
  if (!/^\d+$/.test(clientId) || !clientSecret) throw new Error('missing osu credentials')
  return { clientId, clientSecret }
}

function getAllowedOrigins(env) {
  const configured = String(env.ALLOWED_ORIGINS ?? '').trim()
  if (!configured) return DEFAULT_ALLOWED_ORIGINS
  return configured
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean)
}

function clientIp(request) {
  return (
    request.headers.get('CF-Connecting-IP') ||
    request.headers.get('X-Forwarded-For')?.split(',')[0]?.trim() ||
    'unknown'
  )
}

function checkRateLimit(ip, env, now) {
  const perIp = positiveInt(env.RATE_LIMIT_PER_MINUTE, 20)
  const globalLimit = positiveInt(env.GLOBAL_LIMIT_PER_MINUTE, 50)
  const window = Math.floor(now / 60_000)

  if (globalBucket.window !== window) globalBucket = { window, count: 0 }
  if (globalBucket.count >= globalLimit) {
    return { ok: false, retryAfter: secondsUntilNextWindow(now) }
  }

  let bucket = rateBuckets.get(ip)
  if (!bucket || bucket.window !== window) {
    bucket = { window, count: 0 }
    rateBuckets.set(ip, bucket)
  }
  if (bucket.count >= perIp) {
    return { ok: false, retryAfter: secondsUntilNextWindow(now) }
  }

  bucket.count += 1
  globalBucket.count += 1
  pruneRateBuckets(window)
  return { ok: true }
}

function positiveInt(value, fallback) {
  const parsed = Number.parseInt(String(value ?? ''), 10)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
}

function secondsUntilNextWindow(now) {
  return Math.max(1, 60 - Math.floor((now % 60_000) / 1000))
}

function pruneRateBuckets(currentWindow) {
  if (rateBuckets.size <= MAX_RATE_BUCKETS) return
  for (const [key, bucket] of rateBuckets) {
    if (bucket.window !== currentWindow) rateBuckets.delete(key)
  }
}

async function getCached(key, now, requestUrl, cachePath, validate, memoryTtlMs = CACHE_TTL_MS) {
  const memory = getMemoryCached(key, now)
  if (memory) return memory

  if (typeof caches === 'undefined' || !caches.default) return null

  try {
    const response = await caches.default.match(cacheRequestFor(requestUrl, key, cachePath))
    if (!response) return null
    const body = await response.json()
    if (!validate(body)) return null
    setMemoryCached(key, body, now, memoryTtlMs)
    return body
  } catch (err) {
    console.error('cache match failed', err instanceof Error ? err.message : String(err))
    return null
  }
}

async function setCached(key, body, now, ctx, requestUrl, cachePath, ttlMs = CACHE_TTL_MS) {
  setMemoryCached(key, body, now, ttlMs)

  if (typeof caches === 'undefined' || !caches.default) return

  const response = new Response(JSON.stringify(body), {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': `public, max-age=${Math.floor(ttlMs / 1000)}`,
    },
  })

  try {
    const put = caches.default.put(cacheRequestFor(requestUrl, key, cachePath), response)
    if (ctx && typeof ctx.waitUntil === 'function') {
      ctx.waitUntil(
        put.catch((err) => {
          console.error('cache put failed', err instanceof Error ? err.message : String(err))
        }),
      )
    } else {
      await put
    }
  } catch (err) {
    console.error('cache put failed', err instanceof Error ? err.message : String(err))
  }
}

function cacheRequestFor(requestUrl, key, cachePath) {
  const url = new URL(requestUrl)
  url.pathname = `${cachePath}${encodeURIComponent(key)}`
  url.search = ''
  url.hash = ''
  return new Request(url.toString())
}

function getMemoryCached(key, now) {
  const entry = responseCache.get(key)
  if (!entry) return null
  if (entry.expiresAt <= now) {
    responseCache.delete(key)
    return null
  }
  return entry.body
}

function setMemoryCached(key, body, now, ttlMs = CACHE_TTL_MS) {
  if (responseCache.size >= MAX_CACHE_ENTRIES) {
    for (const [cacheKey, entry] of responseCache) {
      if (entry.expiresAt <= now) responseCache.delete(cacheKey)
    }
    if (responseCache.size >= MAX_CACHE_ENTRIES) {
      const oldest = responseCache.keys().next().value
      if (oldest !== undefined) responseCache.delete(oldest)
    }
  }
  responseCache.set(key, { expiresAt: now + ttlMs, body })
}

function isUserBody(value) {
  return Boolean(
    value &&
    typeof value === 'object' &&
    typeof value.id === 'number' &&
    typeof value.username === 'string' &&
    typeof value.raw === 'string',
  )
}

function isSearchBody(value) {
  return Boolean(
    value &&
    typeof value === 'object' &&
    typeof value.query === 'string' &&
    Number.isSafeInteger(value.page) &&
    typeof value.total === 'number' &&
    typeof value.truncated === 'boolean' &&
    typeof value.has_more === 'boolean' &&
    Array.isArray(value.users),
  )
}

function corsHeaders(origin) {
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  }
}

function json(body, status, origin, extraHeaders = {}) {
  const headers = new Headers({
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control':
      status === 200 ? `public, max-age=${Math.floor(CACHE_TTL_MS / 1000)}` : 'no-store',
    'X-Content-Type-Options': 'nosniff',
  })

  if (origin) {
    for (const [key, value] of Object.entries(corsHeaders(origin))) headers.set(key, value)
  }
  for (const [key, value] of Object.entries(extraHeaders)) headers.set(key, value)

  return new Response(JSON.stringify(body), { status, headers })
}

export function __resetStateForTests() {
  tokenCache = null
  responseCache.clear()
  rateBuckets.clear()
  globalBucket = { window: 0, count: 0 }
}
