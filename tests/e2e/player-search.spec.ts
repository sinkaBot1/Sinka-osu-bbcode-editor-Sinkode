import { expect, test, type Page } from '@playwright/test'
import { openEditor, openEmptyEditor } from './helpers'

const raw = '[centre]Hello from chocomint[/centre]'

const candidates = [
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
    username: '香港玩家',
    avatar_url: null,
    country_code: 'HK',
    is_active: false,
    is_deleted: false,
    is_online: false,
    is_supporter: false,
  },
  {
    id: 3,
    username: '澳门玩家',
    avatar_url: null,
    country_code: 'MAC',
    is_active: true,
    is_deleted: true,
    is_online: false,
    is_supporter: false,
  },
  {
    id: 4,
    username: '台湾玩家',
    avatar_url: null,
    country_code: 'TW',
    is_active: true,
    is_deleted: false,
    is_online: false,
    is_supporter: false,
  },
]

async function mockAvatar(page: Page) {
  await page.route('https://a.ppy.sh/**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="#444"/></svg>',
    }),
  )
}

async function openSearch(page: Page) {
  await page.locator('.header-search input').click()
  const dialog = page.getByRole('dialog', { name: '玩家搜索' })
  await expect(dialog).toBeVisible()
  await expect(dialog.locator('.player-search-input-shell input')).toBeFocused()
  return dialog
}

test('玩家搜索页完整呈现子集数据、分页、国旗、复制与插入', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  const editor = await openEmptyEditor(page)
  await editor.click()
  await page.keyboard.insertText('草稿：')

  const workerRequests: string[] = []
  page.on('request', (request) => {
    if (request.url().includes('/osu-user')) workerRequests.push(request.url())
  })

  await mockAvatar(page)
  await page.route(/\/osu-user\/search\?/, async (route) => {
    const url = new URL(route.request().url())
    const searchPage = Number(url.searchParams.get('page') ?? '1')
    const users =
      searchPage === 1
        ? candidates
        : [
            {
              ...candidates[0],
              id: 5,
              username: 'chocomin-page-2',
            },
          ]
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        query: url.searchParams.get('q'),
        page: searchPage,
        total: 308,
        truncated: true,
        has_more: true,
        users,
        cached: searchPage === 2,
      }),
    })
  })
  await page.route(/\/osu-user\?id=/, async (route) => {
    const id = new URL(route.request().url()).searchParams.get('id')
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        id: id === '@chocomint' ? 124493 : Number(id),
        username: 'chocomint',
        avatar_url: 'https://a.ppy.sh/124493',
        raw,
        cached: false,
      }),
    })
  })

  const dialog = await openSearch(page)
  await expect(page.locator('.workspace')).toHaveAttribute('inert', '')
  await expect(page.locator('.workspace')).toHaveAttribute('aria-hidden', 'true')
  await dialog.locator('.player-search-input-shell input').fill('chocomin')
  await expect(dialog.locator('.player-result')).toHaveCount(4)

  const first = dialog.locator('.player-result').nth(0)
  await expect(first).toContainText('chocomint')
  await expect(first).toContainText('#124493')
  await expect(first).toContainText('美国')
  await expect(first).toContainText('US')
  await expect(first).toContainText('活跃')
  await expect(first).toContainText('在线')
  await expect(first).toContainText('有效账号')
  await expect(first).toContainText('Supporter')
  await expect(first.locator('.player-avatar img')).toHaveAttribute(
    'src',
    'https://a.ppy.sh/124493',
  )

  const countryCases = [
    { index: 1, code: 'hk', name: '中国香港', normalized: 'HK' },
    { index: 2, code: 'mo', name: '中国澳门', normalized: 'MO' },
    { index: 3, code: 'tw', name: '中国台湾', normalized: 'TW' },
  ]
  for (const item of countryCases) {
    const row = dialog.locator('.player-result').nth(item.index)
    const flag = row.locator(`.player-flag.fi-${item.code}`)
    await expect(flag).toBeVisible()
    await expect(flag).toHaveAttribute('aria-label', `${item.name}旗帜`)
    await expect(row).toContainText(item.name)
    await expect(row).toContainText(item.normalized)
    const geometry = await flag.evaluate((element) => {
      const rect = element.getBoundingClientRect()
      const style = getComputedStyle(element)
      return {
        width: rect.width,
        height: rect.height,
        filter: style.filter,
        transform: style.transform,
        opacity: style.opacity,
        radius: style.borderTopLeftRadius,
        clipPath: style.clipPath,
        backgroundSize: style.backgroundSize,
        backgroundImage: style.backgroundImage,
      }
    })
    expect(geometry.width).toBeCloseTo(24, 0)
    expect(geometry.height).toBeCloseTo(18, 0)
    // 国旗只改尺寸：不应用滤镜、裁切、旋转、透明或圆角。
    expect(geometry.filter).toBe('none')
    expect(geometry.transform).toBe('none')
    expect(geometry.opacity).toBe('1')
    expect(geometry.radius).toBe('0px')
    expect(geometry.clipPath).toBe('none')
    expect(geometry.backgroundSize).toBe('contain')
    expect(geometry.backgroundImage).toMatch(
      new RegExp(`(?:flag-icons-${item.code}|/${item.code}(?:-[A-Za-z0-9_-]+)?\\.svg)`),
    )
  }

  await expect(dialog.locator('.player-result').nth(1)).toContainText('不活跃')
  await expect(dialog.locator('.player-result').nth(1)).toContainText('离线')
  await expect(dialog.locator('.player-result').nth(2)).toContainText('已删除')
  await expect(dialog.locator('.player-result').nth(1)).toContainText('普通用户')

  const summary = dialog.locator('.player-search-summary')
  await expect(summary).toContainText('chocomin')
  await expect(summary).toContainText('第 1 页')
  await expect(summary).toContainText('共 308 条')
  await expect(summary).toContainText('仅显示前 100 条')
  await expect(summary).toContainText('实时')
  await expect(summary).toContainText('已显示 4 / 100')

  await dialog.getByRole('button', { name: '加载第 2 页' }).click()
  await expect(dialog.locator('.player-result')).toHaveCount(5)
  await expect(dialog.locator('.player-result').last()).toContainText('chocomin-page-2')
  await expect(dialog.locator('.player-search-summary')).toContainText('第 2 页')
  await expect(dialog.locator('.player-search-summary')).toContainText('缓存')

  await first.click()
  const profile = dialog.locator('#player-profile-panel')
  await expect(profile).toBeVisible()
  await expect(profile.locator('.player-profile-heading h2')).toHaveText('chocomint')
  await expect(profile.locator('.player-profile-id')).toHaveText('#124493')
  await expect(profile.locator('.player-raw')).toHaveText(raw)
  await expect(profile.locator('.player-profile-stats')).toContainText('字符数 37')
  await expect(profile.locator('.player-profile-stats')).toContainText('行数 1')
  await expect(profile.locator('.player-profile-stats')).toContainText('本次从 osu! 读取')

  await profile.getByRole('button', { name: '复制原文' }).click()
  await expect(profile.getByRole('button', { name: '已复制' })).toBeVisible()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(raw)

  await profile.getByRole('button', { name: '插入到光标处' }).click()
  await expect(profile.getByText('已插入到光标处，草稿其余内容未改变。')).toBeVisible()

  await dialog.getByRole('button', { name: '关闭玩家搜索' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.locator('.workspace')).not.toHaveAttribute('inert', '')
  await expect(page.locator('.header-search input')).toBeFocused()
  await expect(editor).toContainText('草稿：')
  await expect(editor).toContainText(raw)

  expect(workerRequests.length).toBeGreaterThan(0)
  for (const requestUrl of workerRequests) {
    const url = new URL(requestUrl)
    expect(url.hostname).toBe('127.0.0.1')
    expect(url.pathname).toMatch(/^\/osu-user(\/search)?$/)
  }
  expect(workerRequests.some((requestUrl) => requestUrl.includes(encodeURIComponent('草稿')))).toBe(
    false,
  )
})

test('玩家 ID 与主页链接模式直接精确读取，非法输入不发请求', async ({ page }) => {
  await openEditor(page)
  await mockAvatar(page)

  const exactIds: string[] = []
  let searchCalls = 0
  await page.route(/\/osu-user\/search\?/, async (route) => {
    searchCalls += 1
    await route.fulfill({ status: 500, body: '{}' })
  })
  await page.route(/\/osu-user\?id=/, async (route) => {
    const id = new URL(route.request().url()).searchParams.get('id') ?? ''
    exactIds.push(id)
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        id: id === '@chocomint' ? 124493 : Number(id),
        username: id === '@chocomint' ? 'chocomint' : `player-${id}`,
        avatar_url: null,
        raw: `[b]${id}[/b]`,
        cached: true,
      }),
    })
  })

  const dialog = await openSearch(page)
  await dialog.getByRole('tab', { name: '玩家 ID' }).click()
  const input = dialog.locator('.player-search-input-shell input')

  await input.fill('000123')
  await dialog.getByRole('button', { name: '读取' }).click()
  await expect(dialog.getByRole('alert')).toContainText('不能以 0 开头')
  expect(exactIds).toEqual([])

  await input.fill('124493')
  await dialog.getByRole('button', { name: '读取' }).click()
  await expect(dialog.locator('.player-profile-id')).toHaveText('#124493')
  await expect(dialog.locator('.player-raw')).toHaveText('[b]124493[/b]')
  await expect(dialog.locator('.player-profile-stats')).toContainText('来自 Worker 缓存')
  expect(exactIds).toEqual(['124493'])

  await dialog.getByRole('tab', { name: '主页链接' }).click()
  await input.fill('http://osu.ppy.sh/users/124493')
  await dialog.getByRole('button', { name: '读取' }).click()
  await expect(dialog.getByRole('alert')).toContainText('只接受 https://osu.ppy.sh/users/')
  expect(exactIds).toEqual(['124493'])

  await input.fill('https://osu.ppy.sh/users/@chocomint/osu?tab=user')
  await dialog.getByRole('button', { name: '读取' }).click()
  await expect(dialog.locator('.player-profile-heading h2')).toHaveText('chocomint')
  await expect(dialog.locator('.player-raw')).toHaveText('[b]@chocomint[/b]')
  expect(exactIds).toEqual(['124493', '@chocomint'])
  expect(searchCalls).toBe(0)
})

test('搜索限流、空结果、精确读取 404 与空简介都有明确状态', async ({ page }) => {
  await openEditor(page)
  await mockAvatar(page)

  let searchCalls = 0
  await page.route(/\/osu-user\/search\?/, async (route) => {
    searchCalls += 1
    const query = new URL(route.request().url()).searchParams.get('q')
    if (searchCalls === 1) {
      await route.fulfill({
        status: 429,
        contentType: 'application/json',
        headers: { 'Retry-After': '9' },
        body: JSON.stringify({ error: 'rate_limited' }),
      })
      return
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        query,
        page: 1,
        total: 0,
        truncated: false,
        has_more: false,
        users: [],
        cached: false,
      }),
    })
  })
  await page.route(/\/osu-user\?id=/, async (route) => {
    const id = new URL(route.request().url()).searchParams.get('id')
    if (id === '999') {
      await route.fulfill({
        status: 404,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'not_found' }),
      })
      return
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        id: 124493,
        username: 'chocomint',
        avatar_url: null,
        raw: '',
        cached: false,
      }),
    })
  })

  const dialog = await openSearch(page)
  const input = dialog.locator('.player-search-input-shell input')

  await input.fill('chocomin')
  await expect(dialog.getByRole('alert')).toContainText('请求太频繁，请在 9 秒后重试')

  await input.fill('zzzznotaplayer')
  await expect(
    dialog.locator('.player-search-state[role="status"]').filter({ hasText: '未找到匹配的玩家' }),
  ).toBeVisible()

  await dialog.getByRole('tab', { name: '玩家 ID' }).click()
  await input.fill('999')
  await dialog.getByRole('button', { name: '读取' }).click()
  await expect(dialog.getByRole('alert')).toContainText('未找到该 ID')

  await input.fill('124493')
  await dialog.getByRole('button', { name: '读取' }).click()
  await expect(dialog.locator('.player-profile-empty')).toContainText('该玩家简介为空')
  await expect(dialog.getByRole('button', { name: '复制原文' })).toHaveCount(0)
  await expect(dialog.getByRole('button', { name: '插入到光标处' })).toHaveCount(0)
})
