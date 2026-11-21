import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  fetchPlayerProfile,
  PlayerWorkerError,
  PRODUCTION_WORKER_ORIGIN,
  resolveWorkerOrigin,
  searchPlayers,
  type PlayerSearchResponse,
} from '../../src/players'

const searchBody: PlayerSearchResponse = {
  query: 'chocomin',
  page: 1,
  total: 2,
  truncated: false,
  has_more: false,
  users: [
    {
      id: 124493,
      username: 'chocomint',
      avatar_url: 'https://a.ppy.sh/124493',
      country_code: 'US',
      is_active: true,
      is_deleted: false,
      is_online: true,
      is_supporter: true,
    },
  ],
  cached: false,
}

function response(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers(headers),
    text: async () => (body === undefined ? '' : JSON.stringify(body)),
  } as Response
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('Worker 客户端', () => {
  it('默认指向已登记的生产 Worker', () => {
    expect(resolveWorkerOrigin()).toBe(PRODUCTION_WORKER_ORIGIN)
  })

  it('搜索只请求固定路径并带上关键词与页码', async () => {
    const fetchMock = vi.fn().mockResolvedValue(response(searchBody))
    vi.stubGlobal('fetch', fetchMock)

    await expect(searchPlayers('chocomin', 2)).resolves.toEqual(searchBody)

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const url = new URL(String(fetchMock.mock.calls[0][0]))
    expect(url.pathname).toBe('/osu-user/search')
    expect(url.searchParams.get('q')).toBe('chocomin')
    expect(url.searchParams.get('page')).toBe('2')
    const init = fetchMock.mock.calls[0][1] as RequestInit
    expect(init.credentials).toBe('omit')
    expect(init.referrerPolicy).toBe('no-referrer')
  })

  it('精确读取只请求 /osu-user 并原样解析 raw', async () => {
    const body = {
      id: 124493,
      username: 'chocomint',
      avatar_url: null,
      raw: '[centre]hello[/centre]',
      cached: true,
    }
    const fetchMock = vi.fn().mockResolvedValue(response(body))
    vi.stubGlobal('fetch', fetchMock)

    await expect(fetchPlayerProfile('@chocomint')).resolves.toEqual(body)
    const url = new URL(String(fetchMock.mock.calls[0][0]))
    expect(url.pathname).toBe('/osu-user')
    expect(url.searchParams.get('id')).toBe('@chocomint')
  })

  it('把 Worker 错误码映射为可区分的异常', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(response({ error: 'rate_limited' }, 429, { 'Retry-After': '7' })),
    )
    const limited = await searchPlayers('chocomin', 1).catch((error: unknown) => error)
    expect(limited).toBeInstanceOf(PlayerWorkerError)
    expect(limited).toMatchObject({ code: 'rate_limited', retryAfter: 7 })

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({ error: 'not_found' }, 404)))
    const missing = await fetchPlayerProfile('999').catch((error: unknown) => error)
    expect(missing).toMatchObject({ code: 'not_found', status: 404 })
  })

  it('网络失败与异常响应不会伪装成成功', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')))
    await expect(searchPlayers('chocomin', 1)).rejects.toMatchObject({
      code: 'network_error',
    })

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({ users: [] })))
    await expect(searchPlayers('chocomin', 1)).rejects.toMatchObject({
      code: 'invalid_response',
    })
  })

  it('拒绝缺少子集字段的搜索响应', async () => {
    const incomplete = {
      ...searchBody,
      users: [{ id: 1, username: 'x' }],
    }
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response(incomplete)))
    await expect(searchPlayers('x', 1)).rejects.toMatchObject({
      code: 'invalid_response',
    })
  })
})
