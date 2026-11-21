import { expect, test, type Locator, type Page } from '@playwright/test'
import { DEFAULT_EXAMPLE_CONTENT } from '../../src/templates/defaultExample'
import {
  clearEditor,
  installNetworkIsolation,
  openEditor,
  openEmptyEditor,
  waitForSplashDone,
} from './helpers'

// 默认示例允许临时替换内容，模板用例只验证“载入的是当前默认示例”，
// 不把某段展示文案写死。取首行是为了避开不同编辑器的换行序列化差异。
const defaultExampleProbe = DEFAULT_EXAMPLE_CONTENT.split('\n')[0]

// DOM 矩形在平移期间可能舍入为 43.99998474121094；仅容许 0.001px 数值误差。
const geometryEpsilon = 0.001
// 工作台统一的中性悬停浮层：正文色 9%，见 src/app/theme.css 的 --control-hover-background。
const HOVER_OVERLAY = 'rgba(215, 222, 232, 0.09)'

async function measureDeleteActions(confirm: Locator) {
  return confirm.evaluate((element) => {
    const [cancel, remove] = element.querySelectorAll('button')
    const cancelRect = cancel.getBoundingClientRect()
    const removeRect = remove.getBoundingClientRect()
    return {
      gap: removeRect.left - cancelRect.right,
      topDelta: Math.abs(cancelRect.top - removeRect.top),
      cssGap: getComputedStyle(cancel.parentElement!).columnGap,
    }
  })
}

async function chooseTemplateAction(page: Page, name: string, action: '重命名' | '复制' | '删除') {
  await page.getByRole('button', { name: `更多操作：${name}` }).click()
  await page.getByRole('button', { name: `${action}模板：${name}` }).click()
}

/**
 * 最窄栏宽下的 3 位计数需要上百个模板，逐个点“新建”太慢：直接写 IndexedDB 再刷新。
 * 字段与 `src/templates/storage/types.ts` 的 schema v1 一致。
 */
async function seedTemplates(page: Page, count: number) {
  await installNetworkIsolation(page)
  await page.goto('/')
  await waitForSplashDone(page)
  await page.evaluate(async (total) => {
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('sinka-osu-bbcode-editor', 1)
      request.onupgradeneeded = () => {
        const db = request.result
        if (!db.objectStoreNames.contains('templates')) {
          db.createObjectStore('templates', { keyPath: 'id' })
        }
        if (!db.objectStoreNames.contains('workspace')) {
          db.createObjectStore('workspace', { keyPath: 'key' })
        }
      }
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(['templates', 'workspace'], 'readwrite')
      const store = transaction.objectStore('templates')
      for (let index = 0; index < total; index += 1) {
        store.put({
          id: `seed-${index}`,
          name: `模板 ${index + 1}`,
          content: `内容 ${index + 1}`,
          createdAt: index + 1,
          updatedAt: index + 1,
        })
      }
      transaction.objectStore('workspace').put({
        key: 'workspace',
        schemaVersion: 1,
        activeTemplateId: 'seed-0',
        selectedThemeId: 'darkode',
        themeRevealDuration: 900,
        indicatorEnabled: false,
        indicatorRatio: 0.5,
        lastMobileView: null,
      })
      transaction.oncomplete = () => resolve()
      transaction.onerror = () => reject(transaction.error)
    })
    database.close()
  }, count)
  await page.reload()
  await waitForSplashDone(page)
}

async function resizeTemplateColumn(page: Page, width: number) {
  const readWidth = () =>
    page.evaluate(() =>
      Number.parseFloat(
        getComputedStyle(document.querySelector<HTMLElement>('.workspace')!).getPropertyValue(
          '--template-width',
        ),
      ),
    )
  const handleBox = (await page.getByRole('separator', { name: '调整模板栏宽度' }).boundingBox())!
  const startX = handleBox.x + handleBox.width / 2
  const startY = handleBox.y + Math.min(30, handleBox.height / 2)
  await page.mouse.move(startX, startY)
  await page.mouse.down()
  await page.mouse.move(startX + width - (await readWidth()), startY, { steps: 6 })
  await page.mouse.up()
  await expect.poll(readWidth).toBeCloseTo(width, 0)
}

test.describe('模板、保存与复制', () => {
  test('工作台悬停只用中性浮层，不回退到强调色描边或蓝底', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    const editor = await openEmptyEditor(page)

    // 规则：悬停不得用强调色"描边"（rgb(98, 181, 255) = --color-accent），
    // 静止为中性描边的控件在悬停时必须保持中性。
    // 模板行的浅蓝"背景"表示当前行，不算描边；错误诊断行是中性悬停、危险色选中，
    // 这里只守它的描边中性。
    const accentBorder = 'rgb(98, 181, 255)'
    // 中性色来自 rgb(215, 222, 232) 与 --color-border #353c47 这类三通道接近的取值，
    // 通道差不超过 17；强调色蓝 #62b5ff 的差为 157，足以把蓝色描边挡在外面。
    const isNeutral = (color: string) => {
      const [red, green, blue] = color.match(/\d+(\.\d+)?/g)?.map(Number) ?? []
      return Math.max(red, green, blue) - Math.min(red, green, blue) <= 17
    }
    const expectNeutralHover = async (selector: string, label: string) => {
      const control = page.locator(selector).first()
      await expect(control, `${label}（${selector}）应可见`).toBeVisible()
      const className = (await control.getAttribute('class')) ?? ''
      const resting = await control.evaluate((element) => {
        const style = getComputedStyle(element)
        return {
          border: style.borderTopColor,
          // 未渲染描边的控件（宽度 0，如编辑器工具栏按钮）悬停时
          // borderTopColor 只会跟随文字色变化，不构成"框"，不参与描边断言。
          borderVisible: style.borderTopStyle !== 'none' && parseFloat(style.borderTopWidth) > 0,
        }
      })
      await control.hover()
      // 颜色/背景过渡是 120ms；等待必须短于菜单的"滚动即关闭"响应，
      // 否则 Playwright 的自动滚动会把刚打开的模板操作菜单关掉。
      await page.waitForTimeout(150)
      const hover = await control.evaluate((element) => {
        const style = getComputedStyle(element)
        return { background: style.backgroundColor, border: style.borderTopColor }
      })
      expect(hover.border, `${label} 悬停不得出现强调色描边`).not.toBe(accentBorder)
      if (resting.borderVisible && isNeutral(resting.border)) {
        expect(
          isNeutral(hover.border),
          `${label} 静止为中性描边（${resting.border}），悬停不得改成 ${hover.border}`,
        ).toBe(true)
      }
      // 还原被断言改写过的高亮类（错误诊断行的 is-active、模板行的 is-active）
      await control.evaluate((element, name) => void (element.className = name), className)
    }

    // 帮助面板只在打开时渲染列表与复制按钮，先在这里完成它的三项
    await page.getByRole('button', { name: '打开帮助' }).click()
    await expect(page.locator('.help-panel')).toBeVisible()
    await expectNeutralHover('.help-panel-close', '帮助面板关闭')
    // 分类滑块未选中项是透明底，悬停只把文字转正文色，不出现描边。
    await expectNeutralHover('.help-panel-filter:not(.is-active)', '帮助面板未选中分类')
    await expectNeutralHover('.help-panel-entry', '帮助面板条目')
    // 复制按钮只在该条目展开后的详情里渲染
    await page.locator('.help-panel-entry').first().click()
    await expectNeutralHover('.help-panel-copy button', '帮助面板复制示例')
    // 选中态由滑块承托：按钮自身透明，滑块取浮层面，文字升正文色；
    // 轨道取框架面，与搜索框的内嵌面区分。
    const activeFilter = page.locator('.help-panel-filter.is-active')
    await expect(activeFilter).toHaveCSS('border-top-width', '0px')
    await expect(activeFilter).toHaveCSS('font-weight', '600')
    await expect(activeFilter).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
    await expect(activeFilter).toHaveCSS('color', 'rgb(215, 222, 232)')
    await expect(page.locator('.help-panel-filter-thumb')).toHaveCSS(
      'background-color',
      'rgb(39, 44, 52)',
    )
    await expect(page.locator('.help-panel-filters')).toHaveCSS(
      'background-color',
      'rgb(24, 27, 32)',
    )

    await expectNeutralHover('.header-action', '顶栏动作入口')
    await expectNeutralHover('.editor-toolbar-button', '编辑器工具栏按钮')
    await expectNeutralHover('.copy-button', '复制 BBCode')

    // 伪造一条诊断，让诊断行进入可悬停状态
    await editor.click()
    await page.keyboard.insertText('[b]')
    await expect(page.locator('.diagnostic-count')).toContainText('个问题')
    await page.locator('.diagnostic-count').click()
    await expect(page.locator('.diagnostic-row').first()).toBeVisible()
    await expectNeutralHover('.diagnostic-row', '错误诊断行')
    // 本次消除的是"蓝框"而不是行的浅蓝底色：诊断行的描边以前是透明的，
    // 这里锁住它不会被强调色描边取代（行自身的强调色左条由 ::before 绘制）。
    await page.locator('.diagnostic-row').first().hover()
    await expect(page.locator('.diagnostic-row').first()).not.toHaveCSS(
      'border-top-color',
      'rgb(98, 181, 255)',
    )

    await expectNeutralHover('.template-sidebar-toggle', '模板栏开合')
    await expectNeutralHover('.section-heading button[title="新建模板"]', '模板栏新建')
    await expectNeutralHover('.section-heading button[title="批量选择模板"]', '模板栏批量选择')
    await expectNeutralHover('.template-select', '模板行')
    await expectNeutralHover('.template-footer button', '恢复默认示例')

    // 操作菜单与重命名表单互斥，必须按顺序分别展开
    await expectNeutralHover('.template-more', '模板行更多操作')
    await page.locator('.template-more').click()
    // 菜单是 Teleport 到 body 的浮层，"滚动即关闭"，所以先确认它确实打开了
    await expect(page.locator('.template-more')).toHaveAttribute('aria-expanded', 'true')
    await page.getByRole('button', { name: '重命名模板：默认示例' }).click()
    await expect(page.locator('.template-rename')).toBeVisible()
    await expectNeutralHover('.template-rename button', '重命名保存')
    await page.locator('.template-rename button[type="button"]').click()
    await page.getByRole('button', { name: '更多操作：默认示例' }).click()
    await page.getByRole('button', { name: '删除模板：默认示例' }).click()
    await expect(page.locator('.template-delete-confirm')).toBeVisible()
    await expectNeutralHover('.template-delete-confirm-surface button:not(.danger)', '删除确认取消')
  })

  test('模板栏按钮同尺寸并控制曲线展开与收起，新建按钮只在展开时显示', async ({ page }) => {
    await openEditor(page)

    const sidebar = page.locator('.template-sidebar')
    const toggle = page.getByTitle('关闭模板栏')
    await expect(toggle).toBeVisible()
    const createButton = page.getByTitle('新建模板')
    await expect(createButton).toBeVisible()

    // 模板栏的标题行按钮归内容族：24×24、圆角 8、无描边，
    // 悬停只加中性浮层，不引入强调色边框。
    await createButton.hover()
    const hoverColors = await createButton.evaluate((element) => {
      const styles = getComputedStyle(element)
      const tokens = getComputedStyle(document.documentElement)
      const rect = element.getBoundingClientRect()
      return {
        borderWidth: styles.borderTopWidth,
        radius: styles.borderRadius,
        background: styles.backgroundColor,
        accent: tokens.getPropertyValue('--color-accent').trim(),
        size: { width: Math.round(rect.width), height: Math.round(rect.height) },
      }
    })
    expect(hoverColors.accent).toBe('#62b5ff')
    expect(hoverColors.borderWidth).toBe('0px')
    expect(hoverColors.radius).toBe('8px')
    expect(hoverColors.background).toBe(HOVER_OVERLAY)
    expect(hoverColors.size).toEqual({ width: 24, height: 24 })

    const toggleBox = await toggle.boundingBox()
    const createBox = await createButton.boundingBox()
    expect(toggleBox).not.toBeNull()
    expect(createBox).not.toBeNull()
    expect(toggleBox!.x).toBeGreaterThan(createBox!.x)
    expect(toggleBox!.width).toBe(createBox!.width)
    expect(toggleBox!.height).toBe(createBox!.height)
    expect(
      await page.locator('.workspace').evaluate((element) => getComputedStyle(element).transition),
    ).toContain('cubic-bezier')

    await toggle.click()
    expect(
      await page
        .locator('.template-sidebar-panel')
        .evaluate((element) => getComputedStyle(element).transition),
    ).toContain('margin-right')
    await expect(sidebar).toHaveClass(/is-collapsed/)
    await expect(page.getByTitle('新建模板')).toHaveCount(0)
    await expect(page.getByTitle('打开模板栏')).toBeVisible()

    await page.getByTitle('打开模板栏').click()
    await expect(sidebar).not.toHaveClass(/is-collapsed/)
    await expect(page.getByTitle('关闭模板栏')).toBeVisible()
    await expect(page.getByTitle('新建模板')).toBeVisible()
  })

  test('模板操作按钮显示 Lucide 图标并保留中文危险操作', async ({ page }) => {
    await openEditor(page)

    await expect(page.getByTitle('新建模板').locator('svg')).toHaveCount(1)
    await expect(
      page.getByRole('button', { name: '更多操作：默认示例' }).locator('svg'),
    ).toHaveCount(1)
    await page.getByRole('button', { name: '更多操作：默认示例' }).click()
    await expect(page.getByTitle('重命名模板：默认示例').locator('svg')).toHaveCount(1)
    await expect(page.getByTitle('复制模板：默认示例').locator('svg')).toHaveCount(1)
    await expect(page.getByTitle('删除模板：默认示例').locator('svg')).toHaveCount(1)
    await expect(page.getByTitle('删除模板：默认示例')).toContainText('删除')
    await expect(page.getByTitle('恢复默认示例').locator('svg')).toHaveCount(1)
    await expect(page.getByTitle('恢复默认示例')).toContainText('恢复默认示例')
  })

  test('模板卡片、行与浮层按内容族规格渲染', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await openEditor(page)

    // 卡片：浮起的内容面（--color-surface #20242b）+ 12px 圆角 + 1px 结构线，四周留 8px。
    // 右侧只留 2px，因为旁边还有 8px 的分隔条列，合起来是与编辑面之间的 10px 沟。
    const card = await page.evaluate(() => {
      const sidebar = document.querySelector<HTMLElement>('.template-sidebar')!
      const styles = getComputedStyle(sidebar)
      const rect = sidebar.getBoundingClientRect()
      const workspace = document.querySelector<HTMLElement>('.workspace')!.getBoundingClientRect()
      return {
        radius: styles.borderRadius,
        borderWidth: styles.borderTopWidth,
        background: styles.backgroundColor,
        shellBackground: getComputedStyle(document.querySelector<HTMLElement>('.app-shell')!)
          .backgroundColor,
        margin: styles.margin,
        insideWorkspace:
          rect.left >= workspace.left &&
          rect.right <= workspace.right + 1 &&
          rect.top >= workspace.top &&
          rect.bottom <= workspace.bottom + 1,
      }
    })
    expect(card.radius).toBe('12px')
    expect(card.borderWidth).toBe('1px')
    expect(card.background).toBe('rgb(32, 36, 43)')
    expect(card.background).not.toBe(card.shellBackground)
    expect(card.margin).toBe('8px 2px 8px 8px')
    expect(card.insideWorkspace).toBe(true)

    // 行：34 高、8 圆角、13px 文字；行尾的“更多”是 24×24 图标按钮
    const row = await page.evaluate(() => {
      const rowElement = document.querySelector<HTMLElement>('.template-row')!
      const more = document.querySelector<HTMLElement>('.template-more')!
      return {
        height: Math.round(rowElement.getBoundingClientRect().height),
        radius: getComputedStyle(rowElement).borderRadius,
        fontSize: getComputedStyle(document.querySelector<HTMLElement>('.template-select')!)
          .fontSize,
        moreSize: Math.round(more.getBoundingClientRect().width),
      }
    })
    expect(row.height).toBe(34)
    expect(row.radius).toBe('8px')
    expect(row.fontSize).toBe('13px')
    expect(row.moreSize).toBe(24)

    // 操作菜单：内容族浮层——10 圆角 + 投影（仪器族浮层一律没有投影），项高 32
    await page.getByRole('button', { name: '更多操作：默认示例' }).click()
    const menu = page.locator('#template-action-menu')
    await expect(menu).toBeVisible()
    const menuMetrics = await menu.evaluate((element) => {
      const styles = getComputedStyle(element)
      const item = element.querySelector<HTMLElement>('button')!
      return {
        radius: styles.borderRadius,
        shadow: styles.boxShadow,
        // 入场过渡带 scale(0.96)，getBoundingClientRect 会读到缩放后的高度，
        // 所以尺寸用 offsetHeight 读布局盒。
        itemHeight: item.offsetHeight,
        itemRadius: getComputedStyle(item).borderRadius,
        itemFontSize: getComputedStyle(item).fontSize,
      }
    })
    expect(menuMetrics.radius).toBe('10px')
    expect(menuMetrics.shadow).not.toBe('none')
    expect(menuMetrics.itemHeight).toBe(32)
    expect(menuMetrics.itemRadius).toBe('8px')
    expect(menuMetrics.itemFontSize).toBe('12px')

    // 重命名输入框：32 高、8 圆角；描边保持结构线，获得焦点只加 2px 焦点环
    await menu.getByRole('button', { name: '重命名模板：默认示例' }).click()
    const input = page.getByLabel('模板名称')
    await expect(input).toBeFocused()
    const inputMetrics = await input.evaluate((element) => {
      const styles = getComputedStyle(element)
      return {
        height: (element as HTMLInputElement).offsetHeight,
        radius: styles.borderRadius,
        border: styles.borderTopColor,
        outlineWidth: styles.outlineWidth,
        outlineColor: styles.outlineColor,
      }
    })
    expect(inputMetrics.height).toBe(32)
    expect(inputMetrics.radius).toBe('8px')
    expect(inputMetrics.border).toBe('rgb(53, 60, 71)')
    expect(inputMetrics.outlineWidth).toBe('2px')
    expect(inputMetrics.outlineColor).toBe('rgb(98, 181, 255)')
    await page.getByRole('button', { name: '取消', exact: true }).click()

    // 删除确认：危险语义靠 2px 左竖条与危险色文字，不铺红底
    await page.getByRole('button', { name: '更多操作：默认示例' }).click()
    await page.getByRole('button', { name: '删除模板：默认示例' }).click()
    const confirm = page.getByRole('alertdialog')
    await expect(confirm).toBeVisible()
    const confirmMetrics = await confirm.evaluate((element) => {
      const surface = element.querySelector<HTMLElement>('.template-delete-confirm-surface')!
      const styles = getComputedStyle(surface)
      return {
        barWidth: styles.borderLeftWidth,
        barColor: styles.borderLeftColor,
        background: styles.backgroundColor,
        dangerColor: getComputedStyle(element.querySelector<HTMLElement>('button.danger')!).color,
      }
    })
    expect(confirmMetrics.barWidth).toBe('2px')
    expect(confirmMetrics.barColor).toBe('rgb(244, 135, 113)')
    expect(confirmMetrics.background).toBe('rgba(0, 0, 0, 0)')
    expect(confirmMetrics.dangerColor).toBe('rgb(244, 135, 113)')
    await confirm.getByRole('button', { name: '取消' }).click()
    await expect(page.getByRole('alertdialog')).toHaveCount(0)
  })

  test('更多菜单在模板栏各宽度完整显示，支持键盘返回与侧栏收起', async ({ page }) => {
    await openEditor(page)
    const resizeHandle = page.getByRole('separator', { name: '调整模板栏宽度' })
    const more = page.getByRole('button', { name: '更多操作：默认示例' })
    // 模板卡片四周留了边距，卡片可见宽度因此比栅格列宽小 10px。
    // 拖拽手柄控制的是栅格列宽，所以拖动距离与断言都按 --template-width 计算。
    const columnWidth = () =>
      page.evaluate(() =>
        Number.parseFloat(
          getComputedStyle(document.querySelector<HTMLElement>('.workspace')!).getPropertyValue(
            '--template-width',
          ),
        ),
      )

    for (const width of [160, 300, 360]) {
      const currentWidth = await columnWidth()
      const handleBox = (await resizeHandle.boundingBox())!
      const startX = handleBox.x + handleBox.width / 2
      const startY = handleBox.y + Math.min(30, handleBox.height / 2)
      await page.mouse.move(startX, startY)
      await page.mouse.down()
      await page.mouse.move(startX + width - currentWidth, startY, { steps: 6 })
      await page.mouse.up()
      await expect.poll(columnWidth).toBeCloseTo(width, 0)

      await more.click()
      const menu = page.locator('#template-action-menu')
      await expect(menu).toBeVisible()
      await expect(menu.getByRole('button')).toHaveCount(3)
      const row = (await page.locator('.template-row').first().boundingBox())!
      const name = (await page.locator('.template-select').first().boundingBox())!
      const moreBox = (await more.boundingBox())!
      const menuBox = (await menu.boundingBox())!
      expect(name.x + name.width).toBeLessThanOrEqual(moreBox.x + 1)
      expect(row.width).toBeGreaterThanOrEqual(name.width + moreBox.width)
      expect(menuBox.x).toBeGreaterThanOrEqual(8)
      expect(menuBox.x + menuBox.width).toBeLessThanOrEqual(1280)
      await page.keyboard.press('Escape')
      await expect(more).toBeFocused()
      await expect(menu).toHaveCount(0)

      await chooseTemplateAction(page, '默认示例', '删除')
      const confirm = page.getByRole('alertdialog')
      const actions = await measureDeleteActions(confirm)
      expect(actions.cssGap).toBe('8px')
      expect(actions.topDelta).toBeLessThanOrEqual(1)
      expect(actions.gap).toBeGreaterThanOrEqual(8 - geometryEpsilon)
      await confirm.getByRole('button', { name: '取消' }).click()
      await expect(confirm).toHaveCount(0)
    }

    await more.click()
    await page.getByTitle('关闭模板栏').click()
    await expect(page.locator('#template-action-menu')).toHaveCount(0)
  })

  test('新建和恢复的模板行在列表末尾曲线展开', async ({ page }) => {
    await openEditor(page)

    const list = page.locator('.template-list')
    const newTemplateMotion = page.evaluate(async () => {
      const deadline = Date.now() + 1000
      let item: Element | undefined
      while (Date.now() < deadline) {
        const items = document.querySelectorAll('.template-list > .template-item')
        if (items.length >= 2) {
          item = items[items.length - 1]
          break
        }
        await new Promise((resolve) => setTimeout(resolve, 8))
      }
      if (!item) return { samples: [], transition: '' }
      const samples: number[] = []
      for (let index = 0; index < 8; index += 1) {
        samples.push(item.getBoundingClientRect().height)
        await new Promise((resolve) => setTimeout(resolve, 35))
      }
      return { samples, transition: getComputedStyle(item).transition }
    })

    await page.getByTitle('新建模板').click()
    const newTemplate = list.locator('.template-item').last()
    await expect(newTemplate.getByRole('button', { name: '未命名模板', exact: true })).toBeVisible()
    const newMotion = await newTemplateMotion
    expect(newMotion.transition).toContain('cubic-bezier')
    expect(newMotion.samples.at(-1)).toBeGreaterThan(newMotion.samples[0])
    expect(
      await newTemplate.evaluate((element) => element === element.parentElement?.lastElementChild),
    ).toBe(true)

    await page.getByRole('button', { name: '恢复默认示例' }).click()
    const restored = list.locator('.template-item').last()
    await expect(restored.getByRole('button', { name: '默认示例 (2)', exact: true })).toBeVisible()
    expect(await restored.evaluate((element) => getComputedStyle(element).transition)).toContain(
      'cubic-bezier',
    )
  })

  test('确认删除时模板行向上收起', async ({ page }) => {
    await openEditor(page)

    await page.getByTitle('新建模板').click()
    await expect(page.getByRole('button', { name: '未命名模板', exact: true })).toBeVisible()
    await page.waitForTimeout(320)

    const target = page.locator('.template-item').first()
    await chooseTemplateAction(page, '默认示例', '删除')
    const confirm = page.getByRole('alertdialog')
    const targetHandle = await target.elementHandle()
    expect(targetHandle).not.toBeNull()
    await confirm.getByRole('button', { name: '确认删除' }).click()
    await page.waitForTimeout(20)
    const deleteMotion = await targetHandle!.evaluate(async (element) => {
      const transition = getComputedStyle(element).transition
      const frames: { height: number; footerTop: number; itemCount: number }[] = []
      for (let index = 0; index < 24; index += 1) {
        frames.push({
          height: element.getBoundingClientRect().height,
          footerTop: document.querySelector('.template-footer')?.getBoundingClientRect().top ?? 0,
          itemCount: document.querySelectorAll('.template-item').length,
        })
        await new Promise((resolve) => requestAnimationFrame(() => resolve()))
      }
      return { frames, transition }
    })
    expect(deleteMotion.transition).toContain('cubic-bezier')
    expect(deleteMotion.frames[0].height).toBeGreaterThan(deleteMotion.frames.at(-1)!.height)
    const removalFrame = deleteMotion.frames.findIndex(
      (frame, index, frames) => index > 0 && frame.itemCount < frames[index - 1].itemCount,
    )
    expect(removalFrame).toBeGreaterThan(0)
    expect(
      Math.abs(
        deleteMotion.frames[removalFrame].footerTop -
          deleteMotion.frames[removalFrame - 1].footerTop,
      ),
    ).toBeLessThanOrEqual(2)
    await expect(page.locator('.template-select')).toHaveCount(1)
  })

  test('删除警告横幅向下展开并保持确认操作间距', async ({ page }) => {
    await openEditor(page)

    await chooseTemplateAction(page, '默认示例', '删除')
    const confirm = page.getByRole('alertdialog')
    await expect(confirm).toBeVisible()

    const transition = await confirm.evaluate((element) => getComputedStyle(element).transition)
    expect(transition).toContain('grid-template-rows')
    expect(transition).toContain('cubic-bezier')

    const buttons = confirm.getByRole('button')
    await expect(buttons).toHaveCount(2)
    const actions = await measureDeleteActions(confirm)
    expect(actions.cssGap).toBe('8px')
    expect(actions.gap).toBeGreaterThanOrEqual(8 - geometryEpsilon)

    await buttons.nth(0).click()
    await expect(page.getByRole('alertdialog')).toHaveCount(0)

    await chooseTemplateAction(page, '默认示例', '删除')
    await expect(page.getByRole('alertdialog')).toBeVisible()
    await page.waitForTimeout(320)

    await buttons.nth(0).click()
    const heights = await page.evaluate(async () => {
      const item = document.querySelector('.template-item')
      const samples: number[] = []
      for (let index = 0; index < 8; index += 1) {
        samples.push(item?.getBoundingClientRect().height ?? 0)
        await new Promise((resolve) => setTimeout(resolve, 40))
      }
      return samples
    })
    expect(heights.slice(1).every((height, index) => height <= heights[index] + 1)).toBe(true)
    await expect(page.getByRole('alertdialog')).toHaveCount(0)
  })

  test('首次访问创建默认示例，刷新后恢复当前模板', async ({ page }) => {
    const editor = await openEditor(page)
    await expect(page.locator('.template-select')).toHaveText('默认示例')
    await expect(editor).toContainText(defaultExampleProbe)

    await page.getByTitle('新建模板').click()
    await expect(page.locator('.template-item.is-active .template-select')).toHaveText('未命名模板')
    await page.locator('.cm-content').click()
    await page.keyboard.insertText('刷新恢复内容')
    await expect(page.locator('.status-bar .save-status')).toContainText('已保存')

    await page.reload()

    await expect(page.locator('.cm-content')).toContainText('刷新恢复内容')
    await expect(page.locator('.template-item.is-active .template-select')).toHaveText('未命名模板')
    await expect(page.locator('.template-select')).toHaveCount(2)
  })

  test('新建、切换、重命名、复制与确认删除', async ({ page }) => {
    const editor = await openEditor(page)

    await page.getByTitle('新建模板').click()
    await expect(page.locator('.template-item.is-active .template-select')).toHaveText('未命名模板')
    await editor.click()
    await page.keyboard.insertText('[b]我的模板[/b]')
    await expect(page.locator('.status-bar .save-status')).toContainText('已保存')

    await chooseTemplateAction(page, '未命名模板', '重命名')
    await page.getByLabel('模板名称').fill('我的模板')
    await page.getByRole('button', { name: '保存', exact: true }).click()
    await expect(page.locator('.template-item.is-active .template-select')).toHaveText('我的模板')

    await chooseTemplateAction(page, '我的模板', '复制')
    await expect(page.locator('.template-item.is-active .template-select')).toHaveText(
      '我的模板 - 副本',
    )
    await expect(page.locator('.cm-content')).toContainText('[b]我的模板[/b]')

    await chooseTemplateAction(page, '我的模板 - 副本', '删除')
    const confirm = page.getByRole('alertdialog')
    await expect(confirm).toContainText('我的模板 - 副本')
    await confirm.getByRole('button', { name: '取消' }).click()
    await expect(page.getByRole('alertdialog')).toHaveCount(0)
    await expect(page.locator('.template-select')).toHaveCount(3)

    await chooseTemplateAction(page, '我的模板 - 副本', '删除')
    await page.getByRole('button', { name: '确认删除' }).click()
    await expect(page.locator('.template-select')).toHaveCount(2)
    await expect(page.locator('.template-item.is-active .template-select')).toHaveText('默认示例')
    await expect(page.locator('.cm-content')).toContainText(defaultExampleProbe)

    await page.locator('.template-select', { hasText: '我的模板' }).click()
    await expect(page.locator('.cm-content')).toContainText('[b]我的模板[/b]')
  })

  test('删除最后一个模板后补建空白模板', async ({ page }) => {
    await openEditor(page)

    await chooseTemplateAction(page, '默认示例', '删除')
    await page.getByRole('button', { name: '确认删除' }).click()

    await expect(page.getByRole('button', { name: '未命名模板', exact: true })).toBeVisible()
    await expect(page.locator('.template-select')).toHaveCount(1)
    await expect(page.locator('.template-select').first()).toHaveText('未命名模板')
    await expect(page.locator('.cm-content')).toHaveText('')
  })

  test('恢复默认示例只新增，不覆盖或删除现有模板', async ({ page }) => {
    const editor = await openEditor(page)

    await page.getByTitle('新建模板').click()
    await editor.click()
    await page.keyboard.insertText('保留内容')
    await expect(page.locator('.status-bar .save-status')).toContainText('已保存')

    await page.getByRole('button', { name: '恢复默认示例' }).click()

    await expect(page.locator('.template-select')).toHaveCount(3)
    await expect(page.locator('.template-item.is-active .template-select')).toHaveText(
      '默认示例 (2)',
    )
    await expect(page.locator('.cm-content')).toContainText(defaultExampleProbe)
    await expect(page.locator('.template-select', { hasText: '未命名模板' })).toHaveCount(1)

    await page.locator('.template-select', { hasText: '未命名模板' }).click()
    await expect(page.locator('.cm-content')).toContainText('保留内容')
  })

  test('切换模板清空撤销与重做历史', async ({ page }) => {
    const editor = await openEmptyEditor(page)
    await editor.click()
    await page.keyboard.insertText('模板一内容')
    await expect(page.locator('.status-bar .save-status')).toContainText('已保存')

    await page.getByTitle('新建模板').click()
    await expect(page.locator('.cm-content')).toHaveText('')

    await page.locator('.cm-content').click()
    await page.keyboard.press('ControlOrMeta+z')
    await expect(page.locator('.cm-content')).toHaveText('')

    await page.locator('.template-select', { hasText: '默认示例' }).click()
    await expect(page.locator('.cm-content')).toContainText('模板一内容')
    await page.locator('.cm-content').click()
    await page.keyboard.press('ControlOrMeta+z')
    await expect(page.locator('.cm-content')).toContainText('模板一内容')
  })

  test('复制结果与编辑器原文逐字节一致', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    const editor = await openEmptyEditor(page)
    await editor.click()
    await page.keyboard.insertText('第一行😀')
    await page.keyboard.press('Enter')
    await page.keyboard.insertText('[b]第二行[/b]')
    const expected = '第一行😀\n[b]第二行[/b]'

    await page.evaluate(() => {
      const state = window as unknown as { __copiedText?: string }
      const clipboard = navigator.clipboard
      const original = clipboard.writeText.bind(clipboard)
      state.__copiedText = ''
      clipboard.writeText = async (text: string) => {
        state.__copiedText = text
        await original(text)
      }
    })

    await expect(page.locator('.status-bar .render-status')).toContainText('已更新')
    const copyButton = page.getByRole('button', { name: '复制 BBCode' })
    await copyButton.click()
    // 成功反馈落在按钮自身，显示对勾与「已复制」：
    await expect(copyButton).toHaveClass(/is-copied/)
    await expect(page.locator('.copy-toast')).toHaveCount(0)
    const copiedLabel = await copyButton.locator('.copy-button-label').textContent()
    expect(copiedLabel).toBe('复制 BBCode已复制')

    const copied = await page.evaluate(
      () => (window as unknown as { __copiedText?: string }).__copiedText,
    )
    expect(copied).toBe(expected)

    const clipboardText = await page.evaluate(() => navigator.clipboard.readText())
    // Chromium 在 Windows 读取系统剪贴板时会把换行规范化为 CRLF；写入内容本身逐字节一致。
    expect(clipboardText.replace(/\r\n/g, '\n')).toBe(expected)
  })

  test('复制按钮并入工作台悬停语言，成功就地反馈、失败保留浮窗', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await openEditor(page)
    const button = page.getByRole('button', { name: '复制 BBCode' })
    await expect(button).toBeVisible()

    // 静止：不描边、不铺底。它是这个面板头的主行动，文字取 --color-text 而不是次级色：
    // 实心底与面板头底相同（1.00:1）、描边只有 1.40:1，框在视觉上并不成立。
    const resting = await button.evaluate((element) => {
      const style = getComputedStyle(element)
      return {
        borderWidth: style.borderTopWidth,
        background: style.backgroundColor,
        color: style.color,
      }
    })
    expect(resting.borderWidth).toBe('0px')
    expect(resting.background).toBe('rgba(0, 0, 0, 0)')
    expect(resting.color).toBe('rgb(215, 222, 232)')

    // 视觉高度 26px，触控热区用 ::after 负数 inset 外扩到面板头的 40px；
    // 面板头 min-height 同步为 40px，热区才真正落在可点范围内而不是被容器截断
    const touchTarget = await button.evaluate((element) => {
      const box = element.getBoundingClientRect()
      const after = getComputedStyle(element, '::after')
      const x = box.left + box.width / 2
      return {
        height: box.height - parseFloat(after.top) - parseFloat(after.bottom),
        // 行为层证据：按钮视觉边界之外 5px 仍应命中它本身
        above: document.elementFromPoint(x, box.top - 5)?.closest('.copy-button') !== null,
        below: document.elementFromPoint(x, box.bottom + 5)?.closest('.copy-button') !== null,
      }
    })
    expect(touchTarget.height).toBeGreaterThanOrEqual(40 - geometryEpsilon)
    expect(touchTarget.above).toBe(true)
    expect(touchTarget.below).toBe(true)

    // 悬停：只加中性浮层，文字仍是 --color-text，全程不出现强调色
    await button.hover()
    await page.waitForTimeout(150)
    const hover = await button.evaluate((element) => {
      const style = getComputedStyle(element)
      return { background: style.backgroundColor, color: style.color }
    })
    expect(hover.background).toBe(HOVER_OVERLAY)
    expect(hover.color).toBe('rgb(215, 222, 232)')

    // 成功：按钮就地变绿勾「已复制」，不弹浮窗，约 2 秒后自行回到静止态
    await button.click()
    await expect(button).toHaveClass(/is-copied/)
    await expect(page.locator('.copy-toast')).toHaveCount(0)
    // 颜色有 120ms 过渡：用 toHaveCSS 自动重试到终值，避免读到过渡中间色
    await expect(button).toHaveCSS('color', 'rgb(120, 214, 163)')
    // 图标描边是 currentColor，必须跟着一起转绿，不能只有文字变绿
    await expect(button.locator('.copy-icon > svg').last()).toHaveCSS('color', 'rgb(120, 214, 163)')
    // 两条图标与两条文案都常驻 DOM，切换状态不做增删，动画才有稳定对象
    expect(
      await button.evaluate((element) => ({
        icons: element.querySelectorAll('.copy-icon > svg').length,
        labels: element.querySelectorAll('.copy-button-label > span').length,
      })),
    ).toEqual({ icons: 2, labels: 2 })
    const copiedLabel = await button.locator('.copy-button-label').textContent()
    expect(copiedLabel).toBe('复制 BBCode已复制')
    await expect(button).not.toHaveClass(/is-copied/, { timeout: 4000 })

    // 失败：按钮不进"已复制"，浮窗仍在并贴合按钮右缘
    await page.evaluate(() => {
      navigator.clipboard.writeText = () => Promise.reject(new Error('测试用拒绝'))
    })
    await button.click()
    const toast = page.locator('.copy-toast')
    await expect(toast).toContainText('复制失败')
    const failureVisual = await toast.evaluate((element) => {
      const style = getComputedStyle(element)
      const control = element.parentElement!.getBoundingClientRect()
      const box = element.getBoundingClientRect()
      return {
        background: style.backgroundColor,
        radius: style.borderTopLeftRadius,
        rightGap: Math.abs(control.right - box.right),
      }
    })
    expect(failureVisual.background).toBe('rgb(112, 58, 48)')
    // 仪器族浮层取直角
    expect(failureVisual.radius).toBe('0px')
    expect(failureVisual.rightGap).toBeLessThanOrEqual(1)
    await expect(button).not.toHaveClass(/is-copied/)
  })

  test('复制按钮成功时就地反馈，渐出用退出时长', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await openEditor(page)
    const button = page.getByRole('button', { name: '复制 BBCode' })
    const check = button.locator('.copy-icon > svg').last()

    // 静止态：复制图标在位；对勾收起（缩到 60%、逆时针偏 24°）且不可见
    const resting = await button.evaluate((element) => {
      const icons = element.querySelectorAll('.copy-icon > svg')
      const idle = getComputedStyle(icons[0] as Element)
      const done = getComputedStyle(icons[1] as Element)
      return {
        idleOpacity: idle.opacity,
        doneOpacity: done.opacity,
        doneTransform: done.transform,
        doneVisibility: done.visibility,
      }
    })
    expect(resting.idleOpacity).toBe('1')
    expect(resting.doneOpacity).toBe('0')
    expect(resting.doneVisibility).toBe('hidden')
    // 缩放 0.6 + 旋转 -24°：matrix(a, b, c, d, e, f)
    expect(resting.doneTransform.startsWith('matrix(')).toBe(true)
    const restingMatrix = resting.doneTransform
      .replace('matrix(', '')
      .replace(')', '')
      .split(', ')
      .map(Number)
    expect(restingMatrix[0]).toBeCloseTo(0.6 * Math.cos((-24 * Math.PI) / 180), 2)
    expect(restingMatrix[1]).toBeCloseTo(0.6 * Math.sin((-24 * Math.PI) / 180), 2)
    const idleBox = await button.evaluate((element) => {
      const box = element.getBoundingClientRect()
      return { x: box.x, width: box.width }
    })

    // 过渡时长读 CSSOM 规则，而不是读"过渡中"的计算值：
    // 动画一旦结束，computed transition-duration 会回到 0s，读它本身就是不可靠的断言。
    // 这里锁定进入 260ms／退出 180ms 的分工——渐出不会误取进入时长。
    // 取值改成令牌（var()）之后有个 CSSOM 细节：只要声明里出现 var()，整条 transition
    // 就处于 pending-substitution 状态，transitionDuration 长手返回空串。所以这里取回
    // 原样声明，再用根元素上的令牌值回代，等价于读令牌化之前的规则文本。
    const durations = await page.evaluate(() => {
      const rootStyle = getComputedStyle(document.documentElement)
      const resolveTokens = (value: string) =>
        value.replace(/var\(\s*(--[a-z0-9-]+)\s*\)/gi, (_matched, name: string) =>
          rootStyle.getPropertyValue(name).trim(),
        )
      const readDuration = (selector: string) => {
        for (const sheet of document.styleSheets) {
          for (const item of sheet.cssRules) {
            if (item instanceof CSSStyleRule && item.selectorText === selector) {
              const declared = resolveTokens(item.style.getPropertyValue('transition'))
              const measured = declared.match(/\b\d+(?:\.\d+)?m?s\b/g) ?? []
              return measured.join(', ')
            }
          }
        }
        return null
      }
      return {
        checkEnter: readDuration('.copy-button.is-copied .copy-icon > svg:last-child'),
        iconExit: readDuration('.copy-button.is-copied .copy-icon > svg:first-child'),
        idleLabel: readDuration('.copy-button-label .label-idle'),
        copiedLabelEnter: readDuration('.copy-button.is-copied .copy-button-label .label-copied'),
      }
    })
    expect(durations.checkEnter).toBe('260ms, 260ms')
    expect(durations.iconExit).toBe('180ms, 180ms')
    expect(durations.idleLabel).toBe('180ms, 180ms')
    expect(durations.copiedLabelEnter).toBe('260ms, 260ms')

    // 按下回弹：只改 transform，松手回到 none，热区与排版不变
    await button.hover()
    await page.mouse.down()
    await expect
      .poll(() => button.evaluate((element) => getComputedStyle(element).transform))
      .not.toBe('none')
    await page.mouse.up()
    await expect
      .poll(() => button.evaluate((element) => getComputedStyle(element).transform))
      .toBe('none')

    // 位移为零：切换状态前后按钮盒子的位置与宽度完全一致
    const boxOf = () =>
      button.evaluate((element) => {
        const box = element.getBoundingClientRect()
        return { x: box.x, width: box.width }
      })
    await button.click()
    await expect(button).toHaveClass(/is-copied/)
    await expect(check).toHaveCSS('opacity', '1')
    // 终态落在 scale(1) rotate(0)，即单位矩阵
    await expect
      .poll(() => check.evaluate((element) => getComputedStyle(element).transform))
      .toBe('matrix(1, 0, 0, 1, 0, 0)')
    await expect(page.locator('.copy-button-label .label-copied')).toHaveCSS('transform', 'none')
    // 等 260ms／180ms 的过渡走完再量盒子：过渡期间量宽度会读到中间态
    await page.waitForTimeout(400)
    const copiedBox = await boxOf()
    expect(copiedBox.x).toBeCloseTo(idleBox.x, 2)
    expect(copiedBox.width).toBeCloseTo(idleBox.width, 2)

    // 低动态效果：反馈照常出现，只是不再运动。低动态块写在文件末尾，
    // 选择器特异性相同（都是 0,2,1）时后者胜出，所以这里读计算值是可靠的。
    // transition-duration 归一为单值，与源规则里的两个时长写法不同，属正常。
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await expect(check).toHaveCSS('transition-duration', '1e-05s')
    await expect(page.locator('.copy-button-label .label-copied')).toHaveCSS(
      'transition-duration',
      '1e-05s',
    )
    await page.mouse.down()
    await expect
      .poll(() => button.evaluate((element) => getComputedStyle(element).transform))
      .toBe('none')
    await page.mouse.up()
  })

  test('停止输入约 500ms 后显示保存时间', async ({ page }) => {
    const editor = await openEmptyEditor(page)
    await editor.click()
    await page.keyboard.type('保存状态测试', { delay: 30 })

    await expect(page.locator('.status-bar .save-status')).toContainText('保存中')
    await expect(page.locator('.status-bar .save-status')).toContainText('已保存', {
      timeout: 3000,
    })
    await expect(page.locator('.status-bar .save-status')).toHaveText(/已保存 \d{2}:\d{2}（.*）/)
  })

  test('编辑、保存、复制与模板操作不上传内容', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    const externalRequests: { url: string; method: string; postData: string | null }[] = []
    page.on('request', (request) => {
      const host = new URL(request.url()).hostname
      if (host !== '127.0.0.1' && host !== 'localhost') {
        externalRequests.push({
          url: request.url(),
          method: request.method(),
          postData: request.postData(),
        })
      }
    })

    const editor = await openEditor(page)
    await clearEditor(page, editor)
    const sentinel = 'UPLOAD-SENTINEL-9f2c'
    await editor.click()
    await page.keyboard.insertText(sentinel)
    await expect(page.locator('.status-bar .save-status')).toContainText('已保存')

    await page.getByTitle('新建模板').click()
    await page.getByRole('button', { name: '恢复默认示例' }).click()
    const copyButton = page.getByRole('button', { name: '复制 BBCode' })
    await copyButton.click()
    await expect(copyButton).toHaveClass(/is-copied/)
    await page.waitForTimeout(300)

    for (const request of externalRequests) {
      expect(request.method).toBe('GET')
      expect(request.postData).toBeNull()
      expect(request.url).not.toContain(sentinel)
    }
    expect(
      externalRequests.some(
        (request) =>
          request.postData?.includes(sentinel) === true || request.url.includes(sentinel),
      ),
    ).toBe(false)
    const clipboardText = await page.evaluate(() => navigator.clipboard.readText())
    expect(clipboardText).toContain(defaultExampleProbe)
  })

  test('批量选择：不连续勾选、确认顺序、Esc 分层与成功删除', async ({ page }) => {
    await openEditor(page)
    await page.getByTitle('新建模板').click()
    await page.getByTitle('新建模板').click()
    await expect(page.locator('.template-select')).toHaveCount(3)

    const batchTrigger = page.getByRole('button', { name: '批量选择模板' })
    await batchTrigger.click()
    await expect(page.locator('.template-sidebar h2')).toHaveText('已选 0 项')
    await expect(page.getByRole('button', { name: '取消批量选择' })).toBeVisible()
    await expect(page.getByRole('checkbox')).toHaveCount(3)
    await expect(page.getByRole('checkbox').first()).toBeFocused()

    // 键盘勾选：焦点已在第一行，Space 切换 aria-checked
    await page.keyboard.press('Space')
    await expect(page.locator('.template-sidebar h2')).toHaveText('已选 1 项')
    await expect(page.getByRole('checkbox').first()).toHaveAttribute('aria-checked', 'true')
    await page.keyboard.press('Space')
    await expect(page.locator('.template-sidebar h2')).toHaveText('已选 0 项')

    // 不连续勾选：默认示例与最后一个模板
    await page.getByRole('checkbox', { name: '模板：默认示例，未选' }).click()
    await page.getByRole('checkbox', { name: '模板：未命名模板 (2)，未选' }).click()
    await expect(page.locator('.template-sidebar h2')).toHaveText('已选 2 项')
    await expect(page.getByRole('button', { name: '删除 2 个模板' })).toBeVisible()

    // 确认：只列所选、按原顺序、行变静态、焦点在返回按钮
    await page.getByRole('button', { name: '删除 2 个模板' }).click()
    await expect(page.locator('.template-sidebar h2')).toHaveText('确认删除')
    await expect(page.locator('.template-check-name')).toHaveText(['默认示例', '未命名模板 (2)'])
    await expect(page.getByRole('checkbox')).toHaveCount(0)
    await expect(page.locator('.template-confirm-warning')).toHaveText('此操作不可撤销。')
    await expect(page.getByRole('button', { name: '返回选择列表' })).toBeFocused()

    // Esc 分层：确认 → 选择 → 普通
    await page.keyboard.press('Escape')
    await expect(page.locator('.template-sidebar h2')).toHaveText('已选 2 项')
    await expect(page.getByRole('button', { name: '删除 2 个模板' })).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(page.locator('.template-select')).toHaveCount(3)
    await expect(batchTrigger).toBeFocused()

    // 再来一次并真正删除
    await batchTrigger.click()
    await page.getByRole('checkbox', { name: '模板：默认示例，未选' }).click()
    await page.getByRole('checkbox', { name: '模板：未命名模板 (2)，未选' }).click()
    await page.getByRole('button', { name: '删除 2 个模板' }).click()
    await page.getByRole('button', { name: '删除 2 个模板' }).click()

    await expect(page.locator('.template-select')).toHaveCount(1)
    await expect(page.getByRole('button', { name: '未命名模板', exact: true })).toBeVisible()
    await expect(page.locator('.template-sidebar [role="status"]')).toHaveText('已删除 2 个模板')
    await expect(batchTrigger).toBeFocused()
    await expect(page.locator('.template-sidebar h2')).toHaveText('模板1')
  })

  test('三态切换保持行文字字号，并让标题、列表与页脚整块进入', async ({ page }) => {
    await openEditor(page)
    await page.getByTitle('新建模板').click()
    await expect(page.locator('.template-item')).toHaveCount(2)

    const rowFontSize = (selector: string) =>
      page.evaluate(
        (target) => getComputedStyle(document.querySelector<HTMLElement>(target)!).fontSize,
        selector,
      )
    const browseRowFontSize = await rowFontSize('.template-select')
    expect(browseRowFontSize).toBe('13px')

    // 点按与采样放在同一次 evaluate 里：先挂 animationstart 监听再点，
    // 不靠固定等待抢时间窗；resolve 的值就是进入动画的第一帧。
    const playStepSwitch = (trigger: string) =>
      page.evaluate(
        (selector) =>
          new Promise<{ animation: string; duration: string; opacity: number; transform: string }>(
            (resolve, reject) => {
              const timer = setTimeout(
                () => reject(new Error(`点击 ${selector} 后没有播放三态切换动画`)),
                2000,
              )
              document.addEventListener(
                'animationstart',
                (event) => {
                  if (event.animationName !== 'template-step-enter') return
                  clearTimeout(timer)
                  const target = event.target as HTMLElement
                  const styles = getComputedStyle(target)
                  resolve({
                    animation: event.animationName,
                    duration: styles.animationDuration,
                    opacity: Number(styles.opacity),
                    transform: styles.transform,
                  })
                },
                true,
              )
              document.querySelector<HTMLElement>(selector)!.click()
            },
          ),
        trigger,
      )
    const stepOpacity = () =>
      page.evaluate(() =>
        Number(getComputedStyle(document.querySelector<HTMLElement>('.template-step')!).opacity),
      )

    const enterSelect = await playStepSwitch('button[title="批量选择模板"]')
    expect(enterSelect.animation).toBe('template-step-enter')
    expect(enterSelect.duration).toBe('0.2s')
    // 动画已跑起来：透明度未满、仍带 6px 下移，不是弹一下就到终态。
    expect(enterSelect.opacity).toBeLessThan(1)
    expect(enterSelect.transform).not.toBe('none')
    expect(await rowFontSize('.template-check-row')).toBe(browseRowFontSize)
    await expect.poll(stepOpacity).toBe(1)

    // 选择 → 确认：确认态静态行没有按钮承载字号，这里锁死与浏览态一致，
    // 不能退回页面正文的 16px。
    await page.getByRole('checkbox').first().click()
    const enterConfirm = await playStepSwitch('button[aria-label="删除 1 个模板"]')
    expect(enterConfirm.animation).toBe('template-step-enter')
    await expect(page.locator('.template-sidebar h2')).toHaveText('确认删除')
    expect(await rowFontSize('.template-check-name')).toBe(browseRowFontSize)

    // 确认 → 选择 → 普通：每一步都播放，回到普通态字号也不跳。
    const backToSelect = await playStepSwitch('button[aria-label="返回选择列表"]')
    expect(backToSelect.animation).toBe('template-step-enter')
    expect(await rowFontSize('.template-check-name')).toBe(browseRowFontSize)
    const backToBrowse = await playStepSwitch('button[aria-label="取消批量选择"]')
    expect(backToBrowse.animation).toBe('template-step-enter')
    expect(await rowFontSize('.template-select')).toBe(browseRowFontSize)
  })

  test('批量删除当前模板后编辑器切到剩余最早的模板', async ({ page }) => {
    const editor = await openEditor(page)
    await page.getByTitle('新建模板').click()
    await page.getByTitle('新建模板').click()
    await page.getByRole('button', { name: '未命名模板 (2)', exact: true }).click()
    await editor.locator('.cm-line').first().click()
    await page.keyboard.insertText('将被删除的内容')
    await expect(page.locator('.status-bar .save-status')).toContainText('已保存')

    await page.getByRole('button', { name: '批量选择模板' }).click()
    await page.getByRole('checkbox', { name: '模板：未命名模板，未选' }).click()
    await page.getByRole('checkbox', { name: '模板：未命名模板 (2)，未选' }).click()
    await page.getByRole('button', { name: '删除 2 个模板' }).click()
    await page.getByRole('button', { name: '删除 2 个模板' }).click()

    await expect(page.locator('.template-select')).toHaveCount(1)
    await expect(page.locator('.template-item.is-active .template-select')).toHaveText('默认示例')
    await expect(editor).toContainText(defaultExampleProbe)
  })

  test('批量删除失败时不出现删了一半，可原地重试', async ({ page }) => {
    await openEditor(page)
    await page.getByTitle('新建模板').click()
    await expect(page.locator('.template-select')).toHaveCount(2)
    await page.getByRole('button', { name: '批量选择模板' }).click()
    await page.getByRole('checkbox', { name: '模板：默认示例，未选' }).click()
    await page.getByRole('button', { name: '删除 1 个模板' }).click()

    // 注入失败：事务里的 delete 直接抛错，验证显式回滚（要么全删要么全不删）
    await page.evaluate(() => {
      const prototype = IDBObjectStore.prototype
      const original = prototype.delete
      ;(window as unknown as { __restoreDelete: () => void }).__restoreDelete = () => {
        prototype.delete = original
      }
      prototype.delete = function patchedDelete() {
        throw new Error('模拟删除失败')
      }
    })

    await page.getByRole('button', { name: '删除 1 个模板' }).click()
    const failure = page.locator('.template-confirm-error')
    await expect(failure).toHaveText('删除失败，请重试')
    await expect(failure).toHaveAttribute('role', 'alert')

    // 回到选择列表：两个模板都还在，说明没有删掉一半
    await page.keyboard.press('Escape')
    await expect(page.getByRole('checkbox')).toHaveCount(2)
    await page.keyboard.press('Escape')
    await expect(page.locator('.template-select')).toHaveCount(2)

    await page.evaluate(() => {
      ;(window as unknown as { __restoreDelete: () => void }).__restoreDelete()
    })

    await page.getByRole('button', { name: '批量选择模板' }).click()
    await page.getByRole('checkbox', { name: '模板：默认示例，未选' }).click()
    await page.getByRole('button', { name: '删除 1 个模板' }).click()
    await page.getByRole('button', { name: '删除 1 个模板' }).click()
    await expect(page.locator('.template-select')).toHaveCount(1)
    await expect(page.locator('.template-confirm-error')).toHaveCount(0)
  })

  test('窄屏抽屉的批量选择保持 44px 命中区，Esc 只回退步骤', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await openEditor(page)
    await page.getByRole('button', { name: '打开模板抽屉' }).click()
    const drawer = page.getByRole('dialog', { name: '模板' })
    await expect(drawer).toBeVisible()
    await drawer.getByTitle('新建模板').click()

    const trigger = drawer.getByRole('button', { name: '批量选择模板' })
    const triggerBox = (await trigger.boundingBox())!
    expect(triggerBox.width).toBeGreaterThanOrEqual(44 - geometryEpsilon)
    expect(triggerBox.height).toBeGreaterThanOrEqual(44 - geometryEpsilon)

    await trigger.click()
    const targets = await page.evaluate(() =>
      [
        '.template-drawer-sidebar .template-check-row',
        '.template-drawer-sidebar .template-footer button',
      ]
        .map((selector) => {
          const element = document.querySelector<HTMLElement>(selector)!
          return element.getBoundingClientRect().height
        })
        .concat(
          document
            .querySelector<HTMLElement>('.template-drawer-sidebar [aria-label="取消批量选择"]')!
            .getBoundingClientRect().height,
        ),
    )
    for (const height of targets) {
      expect(height).toBeGreaterThanOrEqual(44 - geometryEpsilon)
    }
    // 抽屉里标题承载“已选 N 项”，不能像普通态那样隐藏
    await expect(page.locator('.template-drawer-sidebar .section-heading h2')).toHaveText(
      '已选 0 项',
    )

    await drawer.getByRole('checkbox').first().click()
    await drawer.getByRole('button', { name: '删除 1 个模板' }).click()
    await expect(drawer.getByRole('button', { name: '返回选择列表' })).toBeFocused()

    await page.keyboard.press('Escape')
    await expect(drawer.getByRole('button', { name: '删除 1 个模板' })).toBeVisible()
    await expect(drawer).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(drawer.getByRole('button', { name: '批量选择模板' })).toBeVisible()
    await expect(drawer).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(drawer).toBeHidden()
  })

  test('160px 模板栏下三态不裁切，窄栏页脚与标题改用紧凑排版', async ({ page }) => {
    await seedTemplates(page, 100)
    await page.setViewportSize({ width: 1440, height: 900 })
    await resizeTemplateColumn(page, 160)

    await expect(page.locator('.template-sidebar h2')).toHaveText('模板101')
    await page.getByRole('button', { name: '批量选择模板' }).click()
    await page.locator('.template-batch-all').click()
    await expect(page.locator('.template-sidebar h2')).toHaveText('已选 101 项')

    const compact = await page.evaluate(() => {
      const panel = document.querySelector<HTMLElement>('.template-sidebar-panel')!
      const title = panel.querySelector<HTMLElement>('.section-heading h2')!
      const footer = panel.querySelector<HTMLElement>('.template-footer')!
      const footerRect = footer.getBoundingClientRect()
      return {
        titleFontSize: getComputedStyle(title).fontSize,
        titleClipped: title.scrollWidth > title.clientWidth + 1,
        titleWrap: getComputedStyle(title).whiteSpace,
        footerDirection: getComputedStyle(footer).flexDirection,
        footerOverflow: footer.scrollWidth > footer.clientWidth + 1,
        buttons: Array.from(footer.querySelectorAll<HTMLButtonElement>('button')).map((button) => {
          const rect = button.getBoundingClientRect()
          return {
            text: button.textContent?.replace(/\s+/g, ' ').trim(),
            width: rect.width,
            clipped: button.scrollWidth > button.clientWidth + 1,
            insidePanel: rect.right <= footerRect.right + 1,
          }
        }),
      }
    })
    expect(compact.titleFontSize).toBe('11px')
    expect(compact.titleClipped).toBe(false)
    expect(compact.titleWrap).toBe('nowrap')
    expect(compact.footerDirection).toBe('column')
    expect(compact.footerOverflow).toBe(false)
    expect(compact.buttons.map((button) => button.text)).toEqual(['取消全选', '删除 101 项'])
    for (const button of compact.buttons) {
      expect(button.clipped).toBe(false)
      expect(button.insidePanel).toBe(true)
    }

    // 确认页脚：警示行 + 满宽删除按钮
    await page.getByRole('button', { name: '删除 101 个模板' }).click()
    await expect(page.locator('.template-sidebar h2')).toHaveText('确认删除')
    const confirm = await page.evaluate(() => {
      const footer = document.querySelector<HTMLElement>('.template-sidebar .template-footer')!
      const button = footer.querySelector<HTMLButtonElement>('button')!
      const warning = footer.querySelector<HTMLElement>('.template-confirm-warning')!
      return {
        overflow: footer.scrollWidth > footer.clientWidth + 1,
        footerWidth: footer.getBoundingClientRect().width,
        buttonWidth: button.getBoundingClientRect().width,
        buttonClipped: button.scrollWidth > button.clientWidth + 1,
        warningText: warning.textContent?.trim(),
        warningHeight: warning.getBoundingClientRect().height,
      }
    })
    expect(confirm.overflow).toBe(false)
    expect(confirm.buttonWidth).toBeCloseTo(confirm.footerWidth, 0)
    expect(confirm.buttonClipped).toBe(false)
    expect(confirm.warningText).toBe('此操作不可撤销。')
    expect(confirm.warningHeight).toBeGreaterThan(0)

    // 栏宽回到默认 210px：页脚恢复单行
    await page.keyboard.press('Escape')
    await resizeTemplateColumn(page, 210)
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            getComputedStyle(document.querySelector<HTMLElement>('.template-footer--select')!)
              .flexDirection,
        ),
      )
      .toBe('row')
  })
})

for (const viewport of [
  { width: 320, height: 568 },
  { width: 390, height: 844 },
  { width: 800, height: 600 },
]) {
  test(`窄屏 ${viewport.width}px 提供模板抽屉并沿用工作台曲线`, async ({ page }) => {
    await page.setViewportSize(viewport)
    await openEditor(page)

    const trigger = page.getByRole('button', { name: '打开模板抽屉' })
    await expect(trigger).toBeVisible()
    await trigger.click()

    const drawer = page.getByRole('dialog', { name: '模板' })
    await expect(drawer).toBeVisible()
    await expect(page.locator('.template-drawer-sidebar .template-select')).toHaveCount(1)
    await expect.poll(() => page.evaluate(() => document.body.style.overflow)).toBe('hidden')

    const layout = await page.evaluate(() => {
      const drawer = document.querySelector<HTMLElement>('.template-drawer')!
      const header = document.querySelector<HTMLElement>('.template-drawer-header')!
      const close = document.querySelector<HTMLElement>('.template-drawer-close')!
      const drawerStyle = getComputedStyle(drawer)
      const closeRect = close.getBoundingClientRect()
      // 关闭按钮的视觉方块由 ::before 画在 44×44 命中区的中心
      const visual = getComputedStyle(close, '::before')
      return {
        width: drawer.getBoundingClientRect().width,
        fits: document.documentElement.scrollWidth <= window.innerWidth,
        transition: drawerStyle.transition,
        radius: drawerStyle.borderTopRightRadius,
        borderRight: drawerStyle.borderRightWidth,
        shadow: drawerStyle.boxShadow,
        headerHeight: header.getBoundingClientRect().height,
        headerBackground: getComputedStyle(header).backgroundColor,
        closeWidth: closeRect.width,
        visualWidth: visual.width,
        visualHeight: visual.height,
        touchTargets: [
          '.template-drawer-close',
          '.template-drawer-sidebar .section-heading-actions > button',
          '.template-drawer-sidebar .template-select',
        ].map((selector) => {
          const rect = document.querySelector<HTMLElement>(selector)!.getBoundingClientRect()
          return { width: rect.width, height: rect.height }
        }),
      }
    })
    expect(layout.width).toBeLessThanOrEqual(viewport.width)
    expect(layout.fits).toBe(true)
    expect(layout.transition).toContain('cubic-bezier')
    // 抽屉是内容族卡片——右侧 12 圆角、不画右描边、保留侧向投影，
    // 头部 56 且不铺色带，关闭按钮视觉 24、命中区仍是 44。
    expect(layout.radius).toBe('12px')
    expect(layout.borderRight).toBe('0px')
    expect(layout.shadow).not.toBe('none')
    expect(layout.headerHeight).toBeCloseTo(56, 0)
    expect(layout.headerBackground).toBe('rgba(0, 0, 0, 0)')
    expect(layout.closeWidth).toBeGreaterThanOrEqual(44 - geometryEpsilon)
    expect(layout.visualWidth).toBe('24px')
    expect(layout.visualHeight).toBe('24px')
    for (const target of layout.touchTargets) {
      expect(target.width).toBeGreaterThanOrEqual(44 - geometryEpsilon)
      expect(target.height).toBeGreaterThanOrEqual(44 - geometryEpsilon)
    }

    const more = drawer.getByRole('button', { name: '更多操作：默认示例' })
    await more.click()
    const actionMenu = page.locator('#template-action-menu')
    await expect(actionMenu).toBeVisible()
    await expect(actionMenu.getByRole('button', { name: '复制模板：默认示例' })).toBeVisible()
    await actionMenu.getByRole('button', { name: '复制模板：默认示例' }).click()
    await expect(actionMenu).toHaveCount(0)

    await page.keyboard.press('Tab')
    expect(
      await page.evaluate(() => document.activeElement?.closest('.template-drawer') !== null),
    ).toBe(true)

    await page.keyboard.press('Escape')
    await expect(drawer).toBeHidden()
    await expect.poll(() => page.evaluate(() => document.body.style.overflow)).toBe('')
    await expect(trigger).toBeFocused()
  })
}

test('窄屏选择模板后关闭抽屉，桌面不显示窄屏入口', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await openEditor(page)
  await page.getByRole('button', { name: '打开模板抽屉' }).click()
  await page.getByRole('button', { name: '新建模板' }).click()
  await expect(page.getByRole('dialog', { name: '模板' })).toBeVisible()
  await page.getByRole('button', { name: '未命名模板', exact: true }).click()
  await expect(page.getByRole('dialog', { name: '模板' })).toBeHidden()
  await expect(page.locator('.template-item.is-active .template-select')).toHaveText('未命名模板')

  await page.setViewportSize({ width: 820, height: 700 })
  await expect(page.getByRole('button', { name: '打开模板抽屉' })).toBeHidden()
  await expect(page.locator('.workspace > .template-sidebar')).toBeVisible()
})
