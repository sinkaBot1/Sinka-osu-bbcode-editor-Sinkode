import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchPlayerProfile, searchPlayers } from '../../src/players/api'
import PlayerSearchPage from '../../src/players/PlayerSearchPage.vue'
import type { PlayerSearchResponse } from '../../src/players/api'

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
  ],
}

const profileBody = {
  id: 124493,
  username: 'chocomint',
  avatar_url: 'https://a.ppy.sh/124493',
  raw: '[b]hello[/b]',
  cached: false,
}

describe('玩家搜索页面', () => {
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
    const wrapper = mount(PlayerSearchPage, {
      props: { initialQuery: 'chocomin', insertAvailable: true },
    })

    expect(searchPlayers).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(400)
    await flushPromises()

    expect(searchPlayers).toHaveBeenCalledWith('chocomin', 1, expect.any(AbortSignal))
    expect(fetchPlayerProfile).not.toHaveBeenCalled()
    expect(wrapper.findAll('.player-result')).toHaveLength(2)

    const first = wrapper.findAll('.player-result')[0]
    expect(first.text()).toContain('chocomint')
    expect(first.text()).toContain('#124493')
    expect(first.text()).toContain('美国')
    expect(first.text()).toContain('US')
    expect(first.text()).toContain('活跃')
    expect(first.text()).toContain('在线')
    expect(first.text()).toContain('有效账号')
    expect(first.text()).toContain('Supporter')
    expect(first.find('.player-flag.fi-us').attributes('aria-label')).toBe('美国旗帜')

    const second = wrapper.findAll('.player-result')[1]
    expect(second.text()).toContain('中国香港')
    expect(second.find('.player-flag.fi-hk').exists()).toBe(true)
    expect(second.text()).toContain('不活跃')
    expect(second.text()).toContain('离线')
    expect(second.text()).toContain('已删除')
    expect(second.text()).toContain('普通用户')

    expect(wrapper.find('.player-search-summary').text()).toContain('chocomin')
    expect(wrapper.find('.player-search-summary').text()).toContain('308')
    expect(wrapper.find('.player-search-summary').text()).toContain('仅显示前 100 条')
    expect(wrapper.find('.player-search-summary').text()).toContain('缓存')
    expect(wrapper.get('.player-search-more-button').text()).toBe('加载第 2 页')
  })

  it('点选候选取数字 ID 精确读取，并显示原文、字符数和插入动作', async () => {
    const wrapper = mount(PlayerSearchPage, {
      props: { initialQuery: 'chocomin', insertAvailable: true },
    })
    await vi.advanceTimersByTimeAsync(400)
    await flushPromises()

    await wrapper.findAll('.player-result')[0].trigger('click')
    await flushPromises()

    expect(fetchPlayerProfile).toHaveBeenCalledWith('124493', expect.any(AbortSignal))
    expect(wrapper.get('.player-profile-heading h2').text()).toBe('chocomint')
    expect(wrapper.get('.player-profile-id').text()).toBe('#124493')
    expect(wrapper.get('.player-raw').text()).toBe('[b]hello[/b]')
    expect(wrapper.get('.player-profile-stats').text()).toContain('字符数 12')
    expect(wrapper.get('.player-profile-stats').text()).toContain('行数 1')
    expect(wrapper.get('.player-profile-stats').text()).toContain('本次从 osu! 读取')

    await wrapper.get('.player-profile-action.is-primary').trigger('click')
    expect(wrapper.emitted('insert')).toEqual([['[b]hello[/b]']])
  })

  it('切换模式清空旧结果并保留输入', async () => {
    const wrapper = mount(PlayerSearchPage, {
      props: { initialQuery: 'chocomin' },
    })
    await vi.advanceTimersByTimeAsync(400)
    await flushPromises()
    expect(wrapper.findAll('.player-result')).toHaveLength(2)

    await wrapper.findAll('.player-search-mode')[1].trigger('click')
    await flushPromises()

    expect(wrapper.findAll('.player-result')).toHaveLength(0)
    expect(
      (wrapper.get('.player-search-input-shell input').element as HTMLInputElement).value,
    ).toBe('chocomin')
  })
})
