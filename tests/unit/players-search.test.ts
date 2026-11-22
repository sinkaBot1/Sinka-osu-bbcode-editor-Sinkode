import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchPlayerProfile, searchPlayers } from '../../src/players/api'
import PlayerSearchPanel from '../../src/players/PlayerSearchPanel.vue'
import type { PlayerSearchResponse, PlayerSearchUser } from '../../src/players/api'

vi.mock('../../src/players/api', () => {
  class PlayerWorkerError extends Error {
    readonly code: string
    readonly status: number
    readonly retryAfter: number | null

    constructor(code: string, status = 0, retryAfter: number | null = null) {
      super(code)
      this.name = 'PlayerWorkerError'
      this.code = code
      this.status = status
      this.retryAfter = retryAfter
    }
  }

  return {
    PlayerWorkerError,
    searchPlayers: vi.fn(),
    fetchPlayerProfile: vi.fn(),
  }
})

function makeUser(
  id: number,
  username: string,
  countryCode: string | null = 'US',
): PlayerSearchUser {
  return {
    id,
    username,
    avatar_url: null,
    country_code: countryCode,
    is_active: true,
    is_deleted: false,
    is_online: false,
    is_supporter: false,
  }
}

const searchResult: PlayerSearchResponse = {
  query: 'chocomin',
  page: 1,
  total: 308,
  truncated: true,
  has_more: true,
  cached: true,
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
    {
      id: 2,
      username: 'chocomin_hk',
      avatar_url: null,
      country_code: 'HK',
      is_active: false,
      is_deleted: true,
      is_online: false,
      is_supporter: false,
    },
    ...Array.from({ length: 18 }, (_, index) => makeUser(300 + index, `候选玩家 ${index + 1}`)),
  ],
}

const profileBody = {
  id: 124493,
  username: 'chocomint',
  avatar_url: 'https://a.ppy.sh/124493',
  raw: '[b]hello[/b]',
  cached: false,
}

describe('玩家搜索面板', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.mocked(searchPlayers).mockResolvedValue(searchResult)
    vi.mocked(fetchPlayerProfile).mockResolvedValue(profileBody)
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.clearAllMocks()
  })

  it('延迟搜索后完整显示候选子集，且不自动读取第一个候选', async () => {
    const wrapper = mount(PlayerSearchPanel, {
      props: { query: 'chocomin', insertAvailable: true },
    })

    expect(searchPlayers).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(400)
    await flushPromises()

    expect(searchPlayers).toHaveBeenCalledWith('chocomin', 1, expect.any(AbortSignal))
    expect(fetchPlayerProfile).not.toHaveBeenCalled()
    expect(wrapper.findAll('.player-result')).toHaveLength(8)

    const first = wrapper.findAll('.player-result')[0]
    expect(first.text()).toContain('chocomint')
    expect(first.text()).toContain('#124493')
    expect(first.find('.player-result-country').text()).toBe('美国')
    expect(first.text()).not.toContain('US')
    expect(first.text()).not.toContain('活跃')
    expect(first.text()).not.toContain('Supporter')
    expect(first.find('.player-flag.fi-us').attributes('aria-label')).toBe('美国旗帜')

    const second = wrapper.findAll('.player-result')[1]
    expect(second.find('.player-result-country').text()).toBe('中国香港')
    expect(second.find('.player-flag.fi-cn').attributes('aria-label')).toBe('中国国旗')
    expect(second.text()).not.toContain('HK')
    expect(second.text()).not.toContain('不活跃')

    expect(wrapper.find('.player-search-summary').text()).toMatch(/第\s*1\s*\/\s*13\s*页/)
    expect(wrapper.find('.player-search-summary').text()).toContain('308')
    expect(wrapper.find('.player-search-summary').text()).toContain('仅显示前 100 条')
    expect(wrapper.find('.player-search-summary').text()).toContain('缓存')
    expect(wrapper.find('.player-search-page-number.is-active').text()).toBe('1')
    expect(wrapper.find('.player-search-page-number.is-active').attributes('aria-current')).toBe(
      'page',
    )
    expect(wrapper.findAll('.player-search-page-ellipsis')).toHaveLength(1)
    expect(wrapper.get('.player-search-page-ellipsis').element.tagName).toBe('SPAN')
    expect(wrapper.findAll('button').some((button) => button.text() === '…')).toBe(false)
    expect(wrapper.find('.player-search-more-button').exists()).toBe(false)
  })

  it('每页最多显示 8 位候选，翻页时按需加载后续 Worker 页', async () => {
    vi.mocked(searchPlayers).mockImplementation(async (_query, page) => ({
      query: 'chocomin',
      page,
      total: 308,
      truncated: true,
      has_more: page < 5,
      cached: page > 1,
      users: Array.from({ length: 20 }, (_, index) =>
        makeUser(page * 1000 + index, `玩家 ${page}-${index + 1}`),
      ),
    }))

    const wrapper = mount(PlayerSearchPanel, { props: { query: 'chocomin' } })
    await vi.advanceTimersByTimeAsync(400)
    await flushPromises()

    expect(wrapper.findAll('.player-result')).toHaveLength(8)
    expect(wrapper.findAll('.player-result')[0].text()).toContain('玩家 1-1')
    expect(searchPlayers).toHaveBeenCalledTimes(1)

    await wrapper.get('button[aria-label="第 2 页"]').trigger('click')
    await flushPromises()

    expect(searchPlayers).toHaveBeenCalledTimes(1)
    expect(wrapper.findAll('.player-result')).toHaveLength(8)
    expect(wrapper.findAll('.player-result')[0].text()).toContain('玩家 1-9')
    expect(wrapper.find('.player-search-page-number.is-active').text()).toBe('2')

    await wrapper.get('button[aria-label="第 3 页"]').trigger('click')
    await flushPromises()

    expect(searchPlayers).toHaveBeenCalledTimes(2)
    expect(searchPlayers).toHaveBeenLastCalledWith('chocomin', 2, expect.any(AbortSignal))
    expect(wrapper.findAll('.player-result')).toHaveLength(8)
    expect(wrapper.findAll('.player-result')[0].text()).toContain('玩家 1-17')
    expect(wrapper.findAll('.player-result')[4].text()).toContain('玩家 2-1')
    expect(wrapper.find('.player-search-page-number.is-active').text()).toBe('3')
    expect(wrapper.find('.player-search-summary').text()).toMatch(/第\s*3\s*\/\s*13\s*页/)
  })

  it('点选候选取数字 ID 精确读取，并显示原文、字符数和插入动作', async () => {
    const wrapper = mount(PlayerSearchPanel, {
      props: { query: 'chocomin', insertAvailable: true },
    })
    await vi.advanceTimersByTimeAsync(400)
    await flushPromises()

    await wrapper.findAll('.player-result')[0].trigger('click')
    await flushPromises()

    expect(fetchPlayerProfile).toHaveBeenCalledWith('124493', expect.any(AbortSignal))
    expect(wrapper.get('.player-profile-heading h2').text()).toBe('chocomint')
    expect(wrapper.get('.player-profile-id').text()).toBe('#124493')
    expect(wrapper.get('.player-profile-source .cm-content').text()).toContain('[b]hello[/b]')
    expect(wrapper.get('.player-profile-source .cm-content').attributes('contenteditable')).toBe(
      'false',
    )
    expect(wrapper.find('.player-profile-source .cm-lineNumbers').exists()).toBe(true)
    expect(wrapper.get('.player-profile-stats').text()).toContain('字符数 12')
    expect(wrapper.get('.player-profile-stats').text()).toContain('行数 1')
    expect(wrapper.get('.player-profile-stats').text()).toContain('本次从 osu! 读取')
    expect(wrapper.get('.player-profile-preview-scroll .preview-content strong').text()).toBe(
      'hello',
    )
    expect(wrapper.find('.preview-indicator').exists()).toBe(false)

    await wrapper.get('.player-profile-action.is-primary').trigger('click')
    expect(wrapper.emitted('insert')).toEqual([['[b]hello[/b]']])
  })

  it('切换模式清空旧结果并请求把焦点交还搜索框', async () => {
    const wrapper = mount(PlayerSearchPanel, {
      props: { query: 'chocomin' },
    })
    await vi.advanceTimersByTimeAsync(400)
    await flushPromises()
    expect(wrapper.findAll('.player-result')).toHaveLength(8)

    await wrapper.findAll('.player-search-mode')[1].trigger('click')
    await flushPromises()

    expect(wrapper.findAll('.player-result')).toHaveLength(0)
    expect(wrapper.findAll('.player-search-mode')[1].attributes('aria-selected')).toBe('true')
    expect(wrapper.emitted('focusQuery')).toHaveLength(1)
  })
})
