import assert from 'node:assert/strict'
import test from 'node:test'

import worker, { __resetStateForTests } from '../src/index.js'

const TOKEN_URL = 'https://osu.ppy.sh/oauth/token'
const USERS_URL = 'https://osu.ppy.sh/api/v2/users'
const SEARCH_URL = 'https://osu.ppy.sh/api/v2/search'

const baseEnv = {
  OSU_CLIENT_ID: '12345',
  OSU_CLIENT_SECRET: 'test-secret',
  ALLOWED_ORIGINS: 'https://sinkodeosu.site',
  RATE_LIMIT_PER_MINUTE: '100',
  GLOBAL_LIMIT_PER_MINUTE: '1000',
}

function request(path, { origin = 'https://sinkodeosu.site', ip = '203.0.113.1' } = {}) {
  const headers = { 'CF-Connecting-IP': ip }
  if (origin) headers.Origin = origin
  return new Request(`https://worker.example${path}`, { headers })
}

function jsonResponse(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  })
}

function mockFetch(handler) {
  const original = globalThis.fetch
  globalThis.fetch = handler
  return () => {
    globalThis.fetch = original
  }
}

test.beforeEach(() => {
  __resetStateForTests()
})

test('fetches page.raw and serves a cache hit', async (t) => {
  const calls = []
  const restore = mockFetch(async (input, init) => {
    const url = String(input)
    calls.push({ url, auth: init?.headers?.Authorization })
    if (url === TOKEN_URL) {
      return jsonResponse({ access_token: 'token-1', expires_in: 3600 })
    }
    if (url === `${USERS_URL}/2/osu?page`) {
      return jsonResponse({
        id: 2,
        username: 'peppy',
        avatar_url: 'https://a.ppy.sh/2',
        page: { raw: '[b]hi[/b]' },
      })
    }
    throw new Error(`unexpected fetch: ${url}`)
  })
  t.after(restore)

  const first = await worker.fetch(request('/osu-user?id=2'), baseEnv)
  assert.equal(first.status, 200)
  assert.deepEqual(await first.json(), {
    id: 2,
    username: 'peppy',
    avatar_url: 'https://a.ppy.sh/2',
    raw: '[b]hi[/b]',
    cached: false,
  })
  assert.equal(first.headers.get('Access-Control-Allow-Origin'), 'https://sinkodeosu.site')
  assert.equal(calls.length, 2)
  assert.equal(calls[1].auth, 'Bearer token-1')

  const second = await worker.fetch(request('/osu-user?id=2'), baseEnv)
  assert.equal(second.status, 200)
  assert.deepEqual(await second.json(), {
    id: 2,
    username: 'peppy',
    avatar_url: 'https://a.ppy.sh/2',
    raw: '[b]hi[/b]',
    cached: true,
  })
  assert.equal(calls.length, 2)
})

test('accepts a profile URL', async (t) => {
  const restore = mockFetch(async (input) => {
    const url = String(input)
    if (url === TOKEN_URL) {
      return jsonResponse({ access_token: 'token-1', expires_in: 3600 })
    }
    if (url === `${USERS_URL}/chocomint/osu?page`) {
      return jsonResponse({
        id: 124493,
        username: 'chocomint',
        avatar_url: 'https://a.ppy.sh/124493',
        page: { raw: 'raw text' },
      })
    }
    throw new Error(`unexpected fetch: ${url}`)
  })
  t.after(restore)

  const profileUrl = 'https://osu.ppy.sh/users/@chocomint/osu?tab=me'
  const res = await worker.fetch(request(`/osu-user?id=${encodeURIComponent(profileUrl)}`), baseEnv)
  assert.equal(res.status, 200)
  assert.equal((await res.json()).raw, 'raw text')
})

test('refreshes the token once after an upstream 401', async (t) => {
  let tokenCalls = 0
  let apiCalls = 0
  const restore = mockFetch(async (input, init) => {
    const url = String(input)
    if (url === TOKEN_URL) {
      tokenCalls += 1
      return jsonResponse({ access_token: `token-${tokenCalls}`, expires_in: 3600 })
    }
    if (url === `${USERS_URL}/2/osu?page`) {
      apiCalls += 1
      if (init.headers.Authorization === 'Bearer token-1') {
        return jsonResponse({ error: 'unauthorized' }, 401)
      }
      return jsonResponse({
        id: 2,
        username: 'peppy',
        avatar_url: null,
        page: { raw: '' },
      })
    }
    throw new Error(`unexpected fetch: ${url}`)
  })
  t.after(restore)

  const res = await worker.fetch(request('/osu-user?id=2', { ip: '203.0.113.2' }), baseEnv)
  assert.equal(res.status, 200)
  assert.equal(tokenCalls, 2)
  assert.equal(apiCalls, 2)
  assert.deepEqual(await res.json(), {
    id: 2,
    username: 'peppy',
    avatar_url: null,
    raw: '',
    cached: false,
  })
})

test('maps upstream 404 to not_found', async (t) => {
  const restore = mockFetch(async (input) => {
    const url = String(input)
    if (url === TOKEN_URL) {
      return jsonResponse({ access_token: 'token-1', expires_in: 3600 })
    }
    if (url === `${USERS_URL}/999/osu?page`) {
      return jsonResponse({ error: 'not found' }, 404)
    }
    throw new Error(`unexpected fetch: ${url}`)
  })
  t.after(restore)

  const res = await worker.fetch(request('/osu-user?id=999', { ip: '203.0.113.3' }), baseEnv)
  assert.equal(res.status, 404)
  assert.deepEqual(await res.json(), { error: 'not_found' })
})

test('rejects invalid identifiers before calling osu', async (t) => {
  const restore = mockFetch(async () => {
    throw new Error('should not fetch')
  })
  t.after(restore)

  for (const id of ['..', 'https://evil.example/users/2', 'a/b']) {
    const res = await worker.fetch(
      request(`/osu-user?id=${encodeURIComponent(id)}`, { ip: '203.0.113.4' }),
      baseEnv,
    )
    assert.equal(res.status, 422)
    assert.deepEqual(await res.json(), { error: 'invalid_input' })
  }
})

test('rejects a disallowed origin', async (t) => {
  const restore = mockFetch(async () => {
    throw new Error('should not fetch')
  })
  t.after(restore)

  const res = await worker.fetch(
    request('/osu-user?id=2', { origin: 'https://evil.example', ip: '203.0.113.5' }),
    baseEnv,
  )
  assert.equal(res.status, 403)
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), null)
})

test('answers preflight for an allowed origin', async () => {
  const req = new Request('https://worker.example/osu-user', {
    method: 'OPTIONS',
    headers: {
      Origin: 'https://sinkodeosu.site',
      'Access-Control-Request-Method': 'GET',
    },
  })
  const res = await worker.fetch(req, baseEnv)
  assert.equal(res.status, 204)
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), 'https://sinkodeosu.site')
  assert.equal(res.headers.get('Access-Control-Allow-Methods'), 'GET, OPTIONS')
})

test('reports a server misconfiguration without leaking details', async (t) => {
  const restore = mockFetch(async () => {
    throw new Error('should not fetch')
  })
  t.after(restore)

  const res = await worker.fetch(request('/osu-user?id=2', { ip: '203.0.113.6' }), {
    ...baseEnv,
    OSU_CLIENT_SECRET: '',
  })
  assert.equal(res.status, 500)
  assert.deepEqual(await res.json(), { error: 'server_misconfigured' })
})

test('enforces a per-IP rate limit', async (t) => {
  const restore = mockFetch(async (input) => {
    const url = String(input)
    if (url === TOKEN_URL) {
      return jsonResponse({ access_token: 'token-1', expires_in: 3600 })
    }
    if (url === `${USERS_URL}/2/osu?page`) {
      return jsonResponse({ id: 2, username: 'peppy', avatar_url: null, page: { raw: '' } })
    }
    if (url === `${USERS_URL}/3/osu?page`) {
      return jsonResponse({ id: 3, username: 'other', avatar_url: null, page: { raw: '' } })
    }
    throw new Error(`unexpected fetch: ${url}`)
  })
  t.after(restore)

  const limitedEnv = {
    ...baseEnv,
    RATE_LIMIT_PER_MINUTE: '1',
    GLOBAL_LIMIT_PER_MINUTE: '100',
  }

  const first = await worker.fetch(request('/osu-user?id=2', { ip: '203.0.113.7' }), limitedEnv)
  assert.equal(first.status, 200)

  const second = await worker.fetch(request('/osu-user?id=3', { ip: '203.0.113.7' }), limitedEnv)
  assert.equal(second.status, 429)
  assert.deepEqual(await second.json(), { error: 'rate_limited' })
  assert.ok(second.headers.get('Retry-After'))
})

test('returns an empty raw when the profile has no page', async (t) => {
  const restore = mockFetch(async (input) => {
    const url = String(input)
    if (url === TOKEN_URL) {
      return jsonResponse({ access_token: 'token-1', expires_in: 3600 })
    }
    if (url === `${USERS_URL}/2/osu?page`) {
      return jsonResponse({ id: 2, username: 'peppy', avatar_url: null, page: null })
    }
    throw new Error(`unexpected fetch: ${url}`)
  })
  t.after(restore)

  const res = await worker.fetch(request('/osu-user?id=2', { ip: '203.0.113.8' }), baseEnv)
  assert.equal(res.status, 200)
  assert.equal((await res.json()).raw, '')
})

test('searches users, ranks candidates, and caches the page', async (t) => {
  const calls = []
  const restore = mockFetch(async (input, init) => {
    const url = new URL(String(input))
    calls.push({ url: url.toString(), auth: init?.headers?.Authorization })

    if (url.toString() === TOKEN_URL) {
      return jsonResponse({ access_token: 'token-1', expires_in: 3600 })
    }
    if (url.origin + url.pathname === SEARCH_URL) {
      assert.equal(url.searchParams.get('mode'), 'user')
      assert.equal(url.searchParams.get('query'), 'chocomin')
      assert.equal(url.searchParams.get('page'), '1')
      assert.equal(init.headers.Authorization, 'Bearer token-1')
      return jsonResponse({
        user: {
          total: 2,
          data: [
            {
              id: 2,
              username: 'xchocominx',
              avatar_url: null,
              country_code: 'US',
              is_active: true,
              is_deleted: false,
              is_online: false,
              is_supporter: false,
            },
            {
              id: 1,
              username: 'chocomint',
              avatar_url: 'https://a.ppy.sh/1',
              country_code: 'US',
              is_active: true,
              is_deleted: false,
              is_online: true,
              is_supporter: true,
            },
          ],
        },
        wiki_page: null,
      })
    }
    throw new Error(`unexpected fetch: ${url}`)
  })
  t.after(restore)

  const first = await worker.fetch(request('/osu-user/search?q=chocomin&page=1'), baseEnv)
  assert.equal(first.status, 200)
  const firstBody = await first.json()
  assert.equal(firstBody.query, 'chocomin')
  assert.equal(firstBody.page, 1)
  assert.equal(firstBody.total, 2)
  assert.equal(firstBody.truncated, false)
  assert.equal(firstBody.has_more, false)
  assert.equal(firstBody.cached, false)
  assert.deepEqual(
    firstBody.users.map((user) => user.username),
    ['chocomint', 'xchocominx'],
  )
  assert.equal(firstBody.users[0].avatar_url, 'https://a.ppy.sh/1')
  assert.equal(first.headers.get('Access-Control-Allow-Origin'), 'https://sinkodeosu.site')
  assert.equal(calls.length, 2)

  const second = await worker.fetch(request('/osu-user/search?q=chocomin&page=1'), baseEnv)
  assert.equal(second.status, 200)
  assert.equal((await second.json()).cached, true)
  assert.equal(calls.length, 2)
})

test('marks truncated search results and asks for the next page', async (t) => {
  const data = Array.from({ length: 20 }, (_, index) => ({
    id: index + 1,
    username: `chocomin-${index + 1}`,
    avatar_url: null,
    country_code: 'US',
    is_active: true,
    is_deleted: false,
    is_online: false,
    is_supporter: false,
  }))

  const restore = mockFetch(async (input) => {
    const url = new URL(String(input))
    if (url.toString() === TOKEN_URL) {
      return jsonResponse({ access_token: 'token-1', expires_in: 3600 })
    }
    if (url.origin + url.pathname === SEARCH_URL) {
      assert.equal(url.searchParams.get('page'), '2')
      return jsonResponse({ user: { total: 308, data }, wiki_page: null })
    }
    throw new Error(`unexpected fetch: ${url}`)
  })
  t.after(restore)

  const res = await worker.fetch(
    request('/osu-user/search?q=chocomin&page=2', { ip: '203.0.113.9' }),
    baseEnv,
  )
  assert.equal(res.status, 200)
  const body = await res.json()
  assert.equal(body.page, 2)
  assert.equal(body.total, 308)
  assert.equal(body.truncated, true)
  assert.equal(body.has_more, true)
})

test('rejects invalid search input before calling osu', async (t) => {
  const restore = mockFetch(async () => {
    throw new Error('should not fetch')
  })
  t.after(restore)

  for (const path of [
    '/osu-user/search',
    '/osu-user/search?q=',
    '/osu-user/search?q=https%3A%2F%2Fosu.ppy.sh%2Fusers%2F2',
    '/osu-user/search?q=chocomin&page=0',
    '/osu-user/search?q=chocomin&page=6',
    '/osu-user/search?q=chocomin&page=abc',
  ]) {
    const res = await worker.fetch(request(path, { ip: '203.0.113.10' }), baseEnv)
    assert.equal(res.status, 422, path)
    assert.deepEqual(await res.json(), { error: 'invalid_input' })
  }
})

test('caches empty search results', async (t) => {
  let searchCalls = 0
  const restore = mockFetch(async (input) => {
    const url = new URL(String(input))
    if (url.toString() === TOKEN_URL) {
      return jsonResponse({ access_token: 'token-1', expires_in: 3600 })
    }
    if (url.origin + url.pathname === SEARCH_URL) {
      searchCalls += 1
      return jsonResponse({ user: { total: 0, data: [] }, wiki_page: null })
    }
    throw new Error(`unexpected fetch: ${url}`)
  })
  t.after(restore)

  const path = '/osu-user/search?q=zzzznotaplayer'
  const first = await worker.fetch(request(path, { ip: '203.0.113.11' }), baseEnv)
  assert.equal(first.status, 200)
  assert.deepEqual(await first.json(), {
    query: 'zzzznotaplayer',
    page: 1,
    total: 0,
    truncated: false,
    has_more: false,
    users: [],
    cached: false,
  })

  const second = await worker.fetch(request(path, { ip: '203.0.113.11' }), baseEnv)
  assert.equal(second.status, 200)
  assert.equal((await second.json()).cached, true)
  assert.equal(searchCalls, 1)
})

test('maps upstream search 429 to rate_limited', async (t) => {
  const restore = mockFetch(async (input) => {
    const url = new URL(String(input))
    if (url.toString() === TOKEN_URL) {
      return jsonResponse({ access_token: 'token-1', expires_in: 3600 })
    }
    if (url.origin + url.pathname === SEARCH_URL) {
      return jsonResponse({ error: 'rate limited' }, 429, { 'Retry-After': '7' })
    }
    throw new Error(`unexpected fetch: ${url}`)
  })
  t.after(restore)

  const res = await worker.fetch(
    request('/osu-user/search?q=chocomin', { ip: '203.0.113.12' }),
    baseEnv,
  )
  assert.equal(res.status, 429)
  assert.deepEqual(await res.json(), { error: 'rate_limited' })
  assert.equal(res.headers.get('Retry-After'), '7')
})

test('refreshes the token once after a search 401', async (t) => {
  let tokenCalls = 0
  let searchCalls = 0
  const restore = mockFetch(async (input, init) => {
    const url = new URL(String(input))
    if (url.toString() === TOKEN_URL) {
      tokenCalls += 1
      return jsonResponse({ access_token: `token-${tokenCalls}`, expires_in: 3600 })
    }
    if (url.origin + url.pathname === SEARCH_URL) {
      searchCalls += 1
      if (init.headers.Authorization === 'Bearer token-1') {
        return jsonResponse({ error: 'unauthorized' }, 401)
      }
      return jsonResponse({
        user: {
          total: 1,
          data: [{ id: 1, username: 'chocomint', avatar_url: null }],
        },
        wiki_page: null,
      })
    }
    throw new Error(`unexpected fetch: ${url}`)
  })
  t.after(restore)

  const res = await worker.fetch(
    request('/osu-user/search?q=chocomin', { ip: '203.0.113.13' }),
    baseEnv,
  )
  assert.equal(res.status, 200)
  assert.equal(tokenCalls, 2)
  assert.equal(searchCalls, 2)
  assert.equal((await res.json()).users[0].username, 'chocomint')
})

test('maps a search timeout to 504', async (t) => {
  const restore = mockFetch(async (input) => {
    const url = new URL(String(input))
    if (url.toString() === TOKEN_URL) {
      return jsonResponse({ access_token: 'token-1', expires_in: 3600 })
    }
    if (url.origin + url.pathname === SEARCH_URL) {
      const error = new Error('aborted')
      error.name = 'AbortError'
      throw error
    }
    throw new Error(`unexpected fetch: ${url}`)
  })
  t.after(restore)

  const res = await worker.fetch(
    request('/osu-user/search?q=chocomin', { ip: '203.0.113.14' }),
    baseEnv,
  )
  assert.equal(res.status, 504)
  assert.deepEqual(await res.json(), { error: 'upstream_timeout' })
})

test('enforces the per-IP rate limit on search', async (t) => {
  const restore = mockFetch(async (input) => {
    const url = new URL(String(input))
    if (url.toString() === TOKEN_URL) {
      return jsonResponse({ access_token: 'token-1', expires_in: 3600 })
    }
    if (url.origin + url.pathname === SEARCH_URL) {
      return jsonResponse({
        user: {
          total: 1,
          data: [{ id: 1, username: 'chocomint', avatar_url: null }],
        },
        wiki_page: null,
      })
    }
    throw new Error(`unexpected fetch: ${url}`)
  })
  t.after(restore)

  const limitedEnv = {
    ...baseEnv,
    RATE_LIMIT_PER_MINUTE: '1',
    GLOBAL_LIMIT_PER_MINUTE: '100',
  }

  const first = await worker.fetch(
    request('/osu-user/search?q=chocomin', { ip: '203.0.113.15' }),
    limitedEnv,
  )
  assert.equal(first.status, 200)

  const second = await worker.fetch(
    request('/osu-user/search?q=chocomint', { ip: '203.0.113.15' }),
    limitedEnv,
  )
  assert.equal(second.status, 429)
  assert.deepEqual(await second.json(), { error: 'rate_limited' })
  assert.ok(second.headers.get('Retry-After'))
})
