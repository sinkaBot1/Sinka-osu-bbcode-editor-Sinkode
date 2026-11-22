import { expect, test, type Locator, type Page } from '@playwright/test'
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

function fillerUser(remotePage: number, index: number) {
  return {
    ...candidates[0],
    id: 1000 + remotePage * 100 + index,
    username: `候选玩家 ${remotePage}-${index + 1}`,
    avatar_url: null,
    country_code: 'US',
    is_deleted: false,
    is_online: false,
    is_supporter: false,
  }
}

async function openSearch(page: Page) {
  const input = page.locator('.header-search input')
  await input.click()
  const dialog = page.getByRole('dialog', { name: '玩家搜索' })
  await expect(dialog).toBeVisible()
  await expect(input).toBeFocused()
  // 入场期间面板仍带 4px 位移和透明度过渡，几何断言要等它真正落位
  // （低动态下过渡只有 0.01ms，类名移除与样式生效可能隔一帧）。
  await expect
    .poll(() =>
      dialog.evaluate((element) => {
        const style = getComputedStyle(element)
        return style.opacity === '1' && style.transform === 'none'
      }),
    )
    .toBe(true)
  return dialog
}

type PanelHeightMotion = { duration: number | string | undefined; easing: string | undefined }

// 从调用时刻开始逐帧采样，抓住面板高度补间开始的那一帧（过渡只有 260ms）。
function watchPanelHeightTransition(page: Page): Promise<PanelHeightMotion | null> {
  return page.evaluate(
    () =>
      new Promise<PanelHeightMotion | null>((resolve) => {
        const panel = document.querySelector<HTMLElement>('#player-search-panel')!
        const started = performance.now()
        const sample = () => {
          const animation = panel
            .getAnimations()
            .find(
              (item): item is CSSTransition =>
                item instanceof CSSTransition && item.transitionProperty === 'height',
            )
          if (animation) {
            const timing = animation.effect?.getTiming()
            resolve({ duration: timing?.duration, easing: timing?.easing })
            return
          }
          if (performance.now() - started > 3000) {
            resolve(null)
            return
          }
          requestAnimationFrame(sample)
        }
        requestAnimationFrame(sample)
      }),
  )
}

// 等高度补间落位后再量几何，避免读到中间帧。
async function waitForPanelHeightSettle(dialog: Locator) {
  await expect
    .poll(() =>
      dialog.evaluate((element) =>
        element
          .getAnimations()
          .some((item) => item instanceof CSSTransition && item.transitionProperty === 'height'),
      ),
    )
    .toBe(false)
}

test('玩家搜索面板的左右边缘与宽度跟随顶栏搜索框', async ({ page }) => {
  await openEditor(page)
  const dialog = await openSearch(page)
  const edgeGap = () =>
    dialog.evaluate((element) => {
      const panel = element.getBoundingClientRect()
      const input = document.querySelector('.header-search input')!.getBoundingClientRect()
      return Math.max(
        Math.abs(panel.left - input.left),
        Math.abs(panel.right - input.right),
        Math.abs(panel.width - input.width),
      )
    })

  // 面板不再以视口中心定位，左右边缘与输入框对齐且同宽。
  expect(await edgeGap()).toBeLessThanOrEqual(1)

  await page.setViewportSize({ width: 1024, height: 720 })
  await expect.poll(edgeGap).toBeLessThanOrEqual(1)

  // 最低支持宽度：面板仍与输入框同宽，且不溢出视口。
  const narrowPanelBox = await dialog.boundingBox()
  expect(narrowPanelBox).not.toBeNull()
  expect(narrowPanelBox!.x).toBeGreaterThanOrEqual(0)
  expect(narrowPanelBox!.x + narrowPanelBox!.width).toBeLessThanOrEqual(1024)

  await page.setViewportSize({ width: 2560, height: 720 })
  await expect.poll(edgeGap).toBeLessThanOrEqual(1)
  const widePanelBox = await dialog.boundingBox()
  expect(widePanelBox).not.toBeNull()
  expect(widePanelBox!.x).toBeGreaterThanOrEqual(0)
  expect(widePanelBox!.x + widePanelBox!.width).toBeLessThanOrEqual(2560)
})

test('玩家搜索面板从搜索框下缘淡入并向下滑出 4px', async ({ page }) => {
  await openEditor(page)

  const motion = await page.evaluate(async () => {
    const input = document.querySelector<HTMLInputElement>('.header-search input')!
    input.click()
    await Promise.resolve()
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    )
    const panel = document.querySelector<HTMLElement>('#player-search-panel')!
    const transitions = panel
      .getAnimations()
      .filter((item): item is CSSTransition => item instanceof CSSTransition)
    if (transitions.length < 2) throw new Error('玩家搜索面板进入过渡未启动')
    for (const animation of transitions) animation.currentTime = 0
    return {
      durations: transitions.map((animation) => animation.effect?.getTiming().duration),
      easings: transitions.map((animation) => animation.effect?.getTiming().easing),
      properties: transitions.map((animation) => animation.transitionProperty),
      startOpacity: getComputedStyle(panel).opacity,
      startTransform: getComputedStyle(panel).transform,
      inputBottom: input.getBoundingClientRect().bottom,
      startTop: panel.getBoundingClientRect().top,
    }
  })

  // 进入取浮层统一的 260ms 与 --ease；位移镜像退出时的 4px。
  expect(motion.durations).toEqual(expect.arrayContaining([260]))
  expect(motion.easings).toEqual(expect.arrayContaining(['cubic-bezier(0.22, 1, 0.36, 1)']))
  expect(motion.properties).toEqual(expect.arrayContaining(['opacity', 'transform']))
  expect(motion.startOpacity).toBe('0')
  expect(motion.startTransform).not.toBe('none')
  expect(motion.inputBottom - motion.startTop).toBeCloseTo(4, 0)
})

test('搜索结果出现时面板高度沿统一缓动曲线补间', async ({ page }) => {
  await openEditor(page)
  await mockAvatar(page)
  await page.route(/\/osu-user\/search\?/, async (route) => {
    const url = new URL(route.request().url())
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        query: url.searchParams.get('q'),
        page: 1,
        total: candidates.length,
        truncated: false,
        has_more: false,
        users: candidates,
        cached: false,
      }),
    })
  })

  const dialog = await openSearch(page)
  const before = (await dialog.boundingBox())!.height

  // 从填词前开始逐帧采样：结果替换加载态时，面板应出现 height 过渡而不是瞬间跳高。
  const motionPromise = watchPanelHeightTransition(page)
  await page.locator('.header-search input').fill('chocomin')
  const motion = await motionPromise
  await expect(dialog.locator('.player-result')).toHaveCount(candidates.length)
  await waitForPanelHeightSettle(dialog)
  const after = (await dialog.boundingBox())!.height

  expect(motion).not.toBeNull()
  expect(motion!.duration).toBe(260)
  expect(motion!.easing).toBe('cubic-bezier(0.22, 1, 0.36, 1)')
  expect(after).toBeGreaterThan(before)
  // 落位高度就是内容自然高度：候选区不需要内部滚动。
  expect(
    await dialog.evaluate((element) => {
      const scroll = element.querySelector<HTMLElement>('.player-search-scroll')!
      return scroll.scrollHeight - scroll.clientHeight
    }),
  ).toBeLessThanOrEqual(1)

  // 切换模式清空候选后面板同样沿曲线收回，而不是瞬间变矮。
  const shrinkMotionPromise = watchPanelHeightTransition(page)
  await dialog.getByRole('tab', { name: '玩家 ID' }).click()
  const shrinkMotion = await shrinkMotionPromise
  await waitForPanelHeightSettle(dialog)
  const shrunk = (await dialog.boundingBox())!.height

  expect(shrinkMotion).not.toBeNull()
  expect(shrinkMotion!.duration).toBe(260)
  expect(shrinkMotion!.easing).toBe('cubic-bezier(0.22, 1, 0.36, 1)')
  expect(shrunk).toBeLessThan(after)
})

test('低动态效果下玩家搜索面板直接落位', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await openEditor(page)
  // 低动态效果把入场时长令牌压到 0.01ms，面板只引用令牌即可即时落位。
  expect(
    await page.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue('--dur-3').trim(),
    ),
  ).toBe('0.01ms')
  const dialog = await openSearch(page)

  const state = await dialog.evaluate((element) => {
    const rect = element.getBoundingClientRect()
    const input = document.querySelector('.header-search input')!.getBoundingClientRect()
    const style = getComputedStyle(element)
    return {
      opacity: style.opacity,
      transform: style.transform,
      topGap: Math.abs(rect.top - input.bottom),
    }
  })
  expect(state.opacity).toBe('1')
  expect(state.transform).toBe('none')
  expect(state.topGap).toBeLessThanOrEqual(1)
})

test('搜索模式共用一个滑块，滑块位置与选中项对齐', async ({ page }) => {
  await openEditor(page)
  const dialog = await openSearch(page)

  const readModeGeometry = () =>
    dialog.evaluate((element) => {
      const track = element.querySelector<HTMLElement>('.player-search-modes')!
      const thumb = element.querySelector<HTMLElement>('.player-search-mode-thumb')!
      const active = element.querySelector<HTMLElement>('.player-search-mode.is-active')!
      const inactive = element.querySelector<HTMLElement>('.player-search-mode:not(.is-active)')!
      const input = document.querySelector<HTMLElement>('.header-search input')!
      const trackRect = track.getBoundingClientRect()
      const thumbRect = thumb.getBoundingClientRect()
      const activeRect = active.getBoundingClientRect()

      return {
        trackBackground: getComputedStyle(track).backgroundColor,
        inputBackground: getComputedStyle(input).backgroundColor,
        thumbOpacity: getComputedStyle(thumb).opacity,
        thumbOffset: thumbRect.left - trackRect.left,
        thumbWidth: thumbRect.width,
        activeOffset: activeRect.left - trackRect.left,
        activeWidth: activeRect.width,
        activeColor: getComputedStyle(active).color,
        inactiveColor: getComputedStyle(inactive).color,
      }
    })

  await expect.poll(async () => (await readModeGeometry()).thumbOpacity).toBe('1')
  const initial = await readModeGeometry()
  expect(initial.trackBackground).not.toBe(initial.inputBackground)
  expect(initial.activeColor).not.toBe(initial.inactiveColor)
  expect(Math.abs(initial.thumbOffset - initial.activeOffset)).toBeLessThanOrEqual(1)
  expect(Math.abs(initial.thumbWidth - initial.activeWidth)).toBeLessThanOrEqual(1)

  for (const name of ['玩家 ID', '主页链接', '玩家名']) {
    await dialog.getByRole('tab', { name }).click()
    await expect
      .poll(async () => {
        const geometry = await readModeGeometry()
        return Math.max(
          Math.abs(geometry.thumbOffset - geometry.activeOffset),
          Math.abs(geometry.thumbWidth - geometry.activeWidth),
        )
      })
      .toBeLessThanOrEqual(1)
  }
})

test('指针切换模式后搜索框不显示键盘焦点环，键盘回到搜索框时恢复', async ({ page }) => {
  await openEditor(page)
  const dialog = await openSearch(page)
  const input = page.locator('.header-search input')

  const outline = () =>
    input.evaluate((element) => {
      const style = getComputedStyle(element)
      return {
        style: style.outlineStyle,
        width: style.outlineWidth,
        color: style.outlineColor,
        border: style.borderTopColor,
      }
    })

  // 点击模式页签是指针操作，焦点交还搜索框后只保留描边，不应出现 2px 焦点环。
  await dialog.getByRole('tab', { name: '玩家 ID' }).click()
  await expect(input).toBeFocused()
  const pointerOutline = await outline()
  expect(pointerOutline.style).not.toBe('solid')

  // 键盘离开再回到搜索框时，焦点环必须出现；描边回到结构线，避免叠成双层框。
  await page.keyboard.press('Shift+Tab')
  await page.keyboard.press('Tab')
  await expect(input).toBeFocused()
  // 描边颜色有 --dur-1 过渡：先等键盘焦点规则生效，再等描边离开强调色，
  // 否则会读到过渡第一帧的强调色，看起来像描边和焦点环叠成了双层。
  await expect
    .poll(() =>
      input.evaluate((element) => {
        const style = getComputedStyle(element)
        return style.outlineStyle === 'solid' && style.borderTopColor !== style.outlineColor
      }),
    )
    .toBe(true)
  const keyboardOutline = await outline()
  expect(keyboardOutline.style).toBe('solid')
  expect(keyboardOutline.width).toBe('2px')
  expect(keyboardOutline.border).not.toBe(keyboardOutline.color)
})

test('玩家搜索面板完整呈现子集数据、分页、国旗、复制与插入', async ({ page, context }) => {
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
        ? [...candidates, ...Array.from({ length: 16 }, (_, index) => fillerUser(1, index))]
        : Array.from({ length: 20 }, (_, index) => fillerUser(searchPage, index))
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        query: url.searchParams.get('q'),
        page: searchPage,
        total: 308,
        truncated: true,
        has_more: searchPage < 5,
        users,
        cached: searchPage > 1,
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
  await expect(page.locator('.workspace')).not.toHaveAttribute('inert', '')
  await expect(page.locator('.workspace')).not.toHaveAttribute('aria-hidden', 'true')
  const panelStyle = await dialog.evaluate((element) => {
    const style = getComputedStyle(element)
    const rect = element.getBoundingClientRect()
    const input = document.querySelector('.header-search input')!.getBoundingClientRect()
    return {
      radius: style.borderTopLeftRadius,
      shadow: style.boxShadow,
      borderWidth: style.borderTopWidth,
      top: rect.top,
      inputBottom: input.bottom,
      width: rect.width,
      inputWidth: input.width,
      opacity: style.opacity,
    }
  })
  // 内容族下拉浮层（与主题选择器同族）：12px 圆角、有投影、1px 轮廓，紧贴搜索框下缘。
  expect(panelStyle.radius).toBe('12px')
  expect(panelStyle.shadow).not.toBe('none')
  expect(panelStyle.borderWidth).toBe('1px')
  expect(Math.abs(panelStyle.top - panelStyle.inputBottom)).toBeLessThanOrEqual(1)
  expect(Math.abs(panelStyle.width - panelStyle.inputWidth)).toBeLessThanOrEqual(1)
  // 入场动画已结束：面板完全落位且不透明。
  expect(panelStyle.opacity).toBe('1')
  await page.locator('.header-search input').fill('chocomin')
  await expect(dialog.locator('.player-result')).toHaveCount(8)

  const first = dialog.locator('.player-result').nth(0)
  await expect(first).toContainText('chocomint')
  await expect(first).toContainText('#124493')
  await expect(first.locator('.player-result-country')).toHaveText('美国')
  await expect(first.locator('.player-country-code')).toHaveCount(0)
  await expect(first).not.toContainText('US')
  await expect(first).not.toContainText('活跃')
  await expect(first).not.toContainText('Supporter')
  await expect(first.locator('.player-avatar img')).toHaveAttribute(
    'src',
    'https://a.ppy.sh/124493',
  )

  // 玩家横幅：头像在左，右侧第一行是玩家名与数字 ID，第二行是旗帜与国家名称。
  const banner = await first.evaluate((element) => {
    const avatar = element.querySelector('.player-avatar')!.getBoundingClientRect()
    const name = element.querySelector('.player-result-name')!.getBoundingClientRect()
    const id = element.querySelector('.player-result-id')!.getBoundingClientRect()
    const country = element.querySelector('.player-result-country')!.getBoundingClientRect()
    const row = element.getBoundingClientRect()
    return {
      avatarLeft: avatar.left,
      avatarCenterY: (avatar.top + avatar.bottom) / 2,
      rowCenterY: (row.top + row.bottom) / 2,
      nameLeft: name.left,
      nameTop: name.top,
      idCenterY: (id.top + id.bottom) / 2,
      nameCenterY: (name.top + name.bottom) / 2,
      countryLeft: country.left,
      countryTop: country.top,
    }
  })
  expect(banner.avatarLeft).toBeLessThan(banner.nameLeft)
  expect(Math.abs(banner.avatarCenterY - banner.rowCenterY)).toBeLessThanOrEqual(2)
  expect(Math.abs(banner.nameCenterY - banner.idCenterY)).toBeLessThanOrEqual(2)
  expect(banner.nameTop).toBeLessThan(banner.countryTop)
  expect(Math.abs(banner.countryLeft - banner.nameLeft)).toBeLessThanOrEqual(1)

  const countryCases = [
    { index: 1, code: 'cn', name: '中国香港' },
    { index: 2, code: 'cn', name: '中国澳门' },
    { index: 3, code: 'cn', name: '中国台湾' },
  ]
  for (const item of countryCases) {
    const row = dialog.locator('.player-result').nth(item.index)
    const flag = row.locator(`.player-flag.fi-${item.code}`)
    await expect(flag).toBeVisible()
    await expect(flag).toHaveAttribute('aria-label', '中国国旗')
    await expect(row.locator('.player-result-country')).toHaveText(item.name)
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

  await expect(dialog.locator('.player-result').nth(1)).not.toContainText('不活跃')
  await expect(dialog.locator('.player-result').nth(1)).not.toContainText('离线')
  await expect(dialog.locator('.player-result').nth(2)).not.toContainText('已删除')
  await expect(dialog.locator('.player-result').nth(1)).not.toContainText('普通用户')

  const summary = dialog.locator('.player-search-summary')
  await expect(summary).toContainText('chocomin')
  await expect(summary).toContainText('第 1 / 13 页')
  await expect(summary).toContainText('共 308 条')
  await expect(summary).toContainText('仅显示前 100 条')
  await expect(summary).toContainText('实时')
  await expect(summary).toContainText('已显示 20 / 100')

  const pager = dialog.locator('.player-search-pagination')
  await expect(pager).toBeVisible()
  await expect(pager).toHaveAttribute('aria-label', '搜索结果分页')
  await expect(dialog.locator('.player-search-page-number')).toHaveText(['1', '2', '3', '13'])
  await expect(dialog.locator('.player-search-page-number.is-active')).toHaveText('1')
  await expect(dialog.locator('.player-search-page-number.is-active')).toHaveAttribute(
    'aria-current',
    'page',
  )
  await expect(dialog.getByRole('button', { name: '上一页' })).toBeDisabled()
  await expect(dialog.getByRole('button', { name: '下一页' })).toBeEnabled()

  // 省略号是纯文本，不是可点击按钮。
  const ellipsis = dialog.locator('.player-search-page-ellipsis')
  await expect(ellipsis).toHaveCount(1)
  expect(await ellipsis.evaluate((element) => element.tagName)).toBe('SPAN')
  await expect(ellipsis).toHaveAttribute('aria-hidden', 'true')
  await expect(dialog.getByRole('button', { name: '…' })).toHaveCount(0)

  // 第 2 页已在首批 20 条候选内，切换不产生新请求。
  await dialog.getByRole('button', { name: '第 2 页' }).click()
  await expect(dialog.locator('.player-search-page-number.is-active')).toHaveText('2')
  await expect(dialog.locator('.player-result')).toHaveCount(8)
  await expect(dialog.locator('.player-result').first()).toContainText('候选玩家 1-5')
  await expect(summary).toContainText('第 2 / 13 页')
  expect(workerRequests.filter((requestUrl) => requestUrl.includes('page=2'))).toHaveLength(0)

  // 第 3 页跨过首批 20 条，按需请求 Worker 第 2 页后切换。
  await dialog.getByRole('button', { name: '下一页' }).click()
  await expect(dialog.locator('.player-search-page-number.is-active')).toHaveText('3')
  await expect(dialog.locator('.player-result')).toHaveCount(8)
  await expect(dialog.locator('.player-result').nth(4)).toContainText('候选玩家 2-1')
  await expect(summary).toContainText('第 3 / 13 页')
  await expect(summary).toContainText('已显示 40 / 100')
  expect(workerRequests.some((requestUrl) => requestUrl.includes('page=2'))).toBe(true)

  await dialog.getByRole('button', { name: '第 1 页' }).click()
  await expect(dialog.locator('.player-search-page-number.is-active')).toHaveText('1')

  await first.click()
  const profile = dialog.locator('#player-profile-panel')
  await expect(profile).toBeVisible()
  await expect(profile.locator('.player-profile-heading h2')).toHaveText('chocomint')
  await expect(profile.locator('.player-profile-id')).toHaveText('#124493')
  const profileSource = profile.locator('.player-profile-source')
  await expect(profileSource.locator('.cm-content')).toHaveText(raw)
  await expect(profileSource.locator('.cm-content')).toHaveAttribute('contenteditable', 'false')
  await expect(profileSource.locator('.cm-lineNumbers')).toBeVisible()
  await expect(profileSource.locator('.cm-line')).toHaveCount(1)
  await expect(profile.locator('.player-profile-preview-scroll .bbcode-centre')).toHaveText(
    'Hello from chocomint',
  )
  await expect(profile.locator('.preview-indicator')).toHaveCount(0)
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

  // 顶栏输入框按 Enter 重新展开并立即搜索；Esc 与点击面板外都关闭，Esc 后焦点回到搜索框。
  await page.locator('.header-search input').press('Enter')
  await expect(dialog).toBeVisible()
  await expect(dialog.locator('.player-result')).toHaveCount(8)
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(page.locator('.header-search input')).toBeFocused()

  await page.locator('.header-search input').click()
  await expect(dialog).toBeVisible()
  await page.mouse.click(5, 300)
  await expect(dialog).toHaveCount(0)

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

test('参考卡片的源码与预览只读，源码有行号并自动折行', async ({ page }) => {
  await openEditor(page)
  const longLine = `[b]${'很长的源码内容'.repeat(80)}[/b]`
  const raw = `[b]第一行[/b]\n${longLine}\n第三行`
  await page.route(/\/osu-user\?id=/, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        id: 124493,
        username: 'chocomint',
        avatar_url: null,
        raw,
        cached: false,
      }),
    })
  })

  const dialog = await openSearch(page)
  await dialog.getByRole('tab', { name: '玩家 ID' }).click()
  const input = page.locator('.header-search input')
  await input.fill('124493')
  await input.press('Enter')

  const profile = dialog.locator('#player-profile-panel')
  const source = profile.locator('.player-profile-source')
  await expect(profile).toBeVisible()
  await expect(source.locator('.cm-content')).toHaveAttribute('contenteditable', 'false')
  await expect(source.locator('.cm-content')).toHaveAttribute('aria-readonly', 'true')
  await expect(source.locator('.cm-lineNumbers')).toBeVisible()
  await expect(source.locator('.cm-line')).toHaveCount(3)
  await expect(source.locator('.cm-line').nth(0)).toHaveText('[b]第一行[/b]')
  await expect(source.locator('.cm-line').nth(2)).toHaveText('第三行')

  // 长行折到下一行而不是产生横向滚动，续行带缩进。
  const wrapped = await source.locator('.cm-scroller').evaluate((element) => {
    const longLineElement = element.querySelectorAll<HTMLElement>('.cm-line')[1]
    const singleLineElement = element.querySelectorAll<HTMLElement>('.cm-line')[2]
    const style = getComputedStyle(longLineElement)
    return {
      overflow: element.scrollWidth - element.clientWidth,
      longHeight: longLineElement.getBoundingClientRect().height,
      singleHeight: singleLineElement.getBoundingClientRect().height,
      paddingLeft: parseFloat(style.paddingLeft),
      textIndent: parseFloat(style.textIndent),
    }
  })
  expect(wrapped.overflow).toBeLessThanOrEqual(1)
  expect(wrapped.longHeight).toBeGreaterThan(wrapped.singleHeight * 1.5)
  expect(wrapped.paddingLeft).toBeGreaterThan(0)
  expect(wrapped.textIndent).toBeLessThan(0)

  // 预览与源码都不可编辑；预览不渲染源码行指示线。
  await expect(profile.locator('.player-profile-preview-scroll .bbcode-centre')).toHaveCount(0)
  await expect(profile.locator('.player-profile-preview-scroll strong').first()).toHaveText(
    '第一行',
  )
  await expect(
    profile.locator('.player-profile-preview-scroll [contenteditable="true"]'),
  ).toHaveCount(0)
  await expect(profile.locator('.preview-indicator')).toHaveCount(0)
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
  const input = page.locator('.header-search input')

  await input.fill('000123')
  await input.press('Enter')
  await expect(dialog.getByRole('alert')).toContainText('不能以 0 开头')
  expect(exactIds).toEqual([])

  await input.fill('124493')
  await input.press('Enter')
  await expect(dialog.locator('.player-profile-id')).toHaveText('#124493')
  await expect(dialog.locator('.player-profile-source .cm-content')).toHaveText('[b]124493[/b]')
  await expect(dialog.locator('.player-profile-stats')).toContainText('来自 Worker 缓存')
  expect(exactIds).toEqual(['124493'])

  await dialog.getByRole('tab', { name: '主页链接' }).click()
  await input.fill('http://osu.ppy.sh/users/124493')
  await input.press('Enter')
  await expect(dialog.getByRole('alert')).toContainText('只接受 https://osu.ppy.sh/users/')
  expect(exactIds).toEqual(['124493'])

  await input.fill('https://osu.ppy.sh/users/@chocomint/osu?tab=user')
  await input.press('Enter')
  await expect(dialog.locator('.player-profile-heading h2')).toHaveText('chocomint')
  await expect(dialog.locator('.player-profile-source .cm-content')).toHaveText('[b]@chocomint[/b]')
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
  const input = page.locator('.header-search input')

  await input.fill('chocomin')
  await expect(dialog.getByRole('alert')).toContainText('请求太频繁，请在 9 秒后重试')

  await input.fill('zzzznotaplayer')
  await expect(
    dialog.locator('.player-search-state[role="status"]').filter({ hasText: '未找到匹配的玩家' }),
  ).toBeVisible()

  await dialog.getByRole('tab', { name: '玩家 ID' }).click()
  await input.fill('999')
  await input.press('Enter')
  await expect(dialog.getByRole('alert')).toContainText('未找到该 ID')

  await input.fill('124493')
  await input.press('Enter')
  await expect(dialog.locator('.player-profile-empty')).toContainText('该玩家简介为空')
  await expect(dialog.getByRole('button', { name: '复制原文' })).toHaveCount(0)
  await expect(dialog.getByRole('button', { name: '插入到光标处' })).toHaveCount(0)
})
