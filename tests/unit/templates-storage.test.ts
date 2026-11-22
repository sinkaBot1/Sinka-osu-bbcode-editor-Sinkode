import { afterEach, describe, expect, it } from 'vitest'
import {
  DATABASE_VERSION,
  DEFAULT_EXAMPLE_CONTENT,
  DEFAULT_EXAMPLE_NAME,
  DEFAULT_INDICATOR_ENABLED,
  DEFAULT_INDICATOR_RATIO,
  DEFAULT_THEME_REVEAL_DURATION,
  MAX_INDICATOR_RATIO,
  MAX_THEME_REVEAL_DURATION,
  MIN_INDICATOR_RATIO,
  MIN_THEME_REVEAL_DURATION,
  createWorkspaceRepository,
  normalizeIndicatorEnabled,
  normalizeIndicatorRatio,
  normalizeThemeRevealDuration,
  type TemplateRecord,
  type WorkspaceRepository,
  type WorkspaceRepositoryOptions,
} from '../../src/templates'

const repositories: WorkspaceRepository[] = []
let databaseCounter = 0

function makeRepository(options: WorkspaceRepositoryOptions = {}) {
  databaseCounter += 1
  const databaseName = `storage-test-${Date.now()}-${databaseCounter}`
  const repository = createWorkspaceRepository({ databaseName, ...options })
  repositories.push(repository)
  return { repository, databaseName }
}

function makeRecord(overrides: Partial<TemplateRecord> = {}): TemplateRecord {
  return {
    id: `template-${Math.random().toString(36).slice(2, 10)}`,
    name: '测试模板',
    content: '内容',
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  }
}

afterEach(() => {
  repositories.splice(0).forEach((repository) => repository.close())
})

describe('本地工作区存储（schema v1）', () => {
  it('首次加载在同一事务创建默认示例与 activeTemplateId', async () => {
    const { repository } = makeRepository()
    const workspace = await repository.load()

    expect(workspace.schemaVersion).toBe(DATABASE_VERSION)
    expect(workspace.templates).toHaveLength(1)
    expect(workspace.templates[0].name).toBe(DEFAULT_EXAMPLE_NAME)
    expect(workspace.templates[0].content).toBe(DEFAULT_EXAMPLE_CONTENT)
    expect(workspace.activeTemplateId).toBe(workspace.templates[0].id)
    expect(workspace.indicatorEnabled).toBe(DEFAULT_INDICATOR_ENABLED)
    expect(workspace.indicatorRatio).toBe(DEFAULT_INDICATOR_RATIO)

    const again = await repository.load()
    expect(again.templates).toHaveLength(1)
    expect(again.templates[0].id).toBe(workspace.templates[0].id)
  })

  it('保存模板后可重新加载，并保持原文逐字节一致', async () => {
    const { repository } = makeRepository()
    const base = await repository.load()
    const content = '第一行😀\n[b]第二行[/b]\n'
    const record = makeRecord({ id: base.templates[0].id, content })
    await repository.saveTemplate(record)

    const workspace = await repository.load()
    expect(workspace.templates[0].content).toBe(content)
  })

  it('删除最后一个模板后补建空白模板并修正 activeTemplateId', async () => {
    const { repository } = makeRepository()
    const base = await repository.load()
    const deletedId = base.templates[0].id

    const workspace = await repository.deleteTemplate(deletedId)

    expect(workspace.templates).toHaveLength(1)
    expect(workspace.templates[0].id).not.toBe(deletedId)
    expect(workspace.templates[0].name).toBe('未命名模板')
    expect(workspace.templates[0].content).toBe('')
    expect(workspace.activeTemplateId).toBe(workspace.templates[0].id)
  })

  it('删除当前模板时切换到剩余模板，不删除其他模板', async () => {
    const { repository } = makeRepository()
    const base = await repository.load()
    const first = base.templates[0]
    const second = makeRecord({ name: '第二个', createdAt: 2, updatedAt: 2 })
    await repository.saveTemplate(second)
    await repository.saveSettings({ activeTemplateId: second.id })

    const workspace = await repository.deleteTemplate(second.id)

    expect(workspace.templates.map((template) => template.id)).toEqual([first.id])
    expect(workspace.activeTemplateId).toBe(first.id)
  })

  it('删除当前模板后按创建时间选择最早的剩余模板，而不是按主键顺序', async () => {
    const ids = ['z-1', 'extra-2']
    let idIndex = 0
    const { repository } = makeRepository({
      createId: () => ids[idIndex++] ?? `extra-${idIndex}`,
      now: () => 1,
    })
    const base = await repository.load()
    expect(base.templates[0].id).toBe('z-1')

    await repository.saveTemplate(
      makeRecord({ id: 'a-2', name: '第二个', createdAt: 10, updatedAt: 10 }),
    )
    await repository.saveTemplate(
      makeRecord({ id: 'm-3', name: '第三个', createdAt: 20, updatedAt: 20 }),
    )
    await repository.saveSettings({ activeTemplateId: 'm-3' })

    const workspace = await repository.deleteTemplate('m-3')

    expect(workspace.templates.map((template) => template.id)).toEqual(['z-1', 'a-2'])
    expect(workspace.activeTemplateId).toBe('z-1')
  })

  it('删除不存在的模板不会破坏不变量', async () => {
    const { repository } = makeRepository()
    const base = await repository.load()

    const workspace = await repository.deleteTemplate('missing-template')

    expect(workspace.templates).toHaveLength(1)
    expect(workspace.templates[0].id).toBe(base.templates[0].id)
    expect(workspace.activeTemplateId).toBe(base.templates[0].id)
  })

  it('saveSettings 持久化 activeTemplateId、主题与指示线设置', async () => {
    const { repository } = makeRepository()
    const base = await repository.load()
    const second = makeRecord({ name: '第二个', createdAt: 2, updatedAt: 2 })
    await repository.saveTemplate(second)
    await repository.saveSettings({
      activeTemplateId: second.id,
      selectedThemeId: 'darkode',
      themeRevealDuration: 1200,
      indicatorEnabled: true,
      indicatorRatio: 0.25,
    })

    const workspace = await repository.load()
    expect(workspace.activeTemplateId).toBe(second.id)
    expect(workspace.selectedThemeId).toBe('darkode')
    expect(workspace.themeRevealDuration).toBe(1200)
    expect(workspace.indicatorEnabled).toBe(true)
    expect(workspace.indicatorRatio).toBe(0.25)
  })

  it('指示线设置支持显式 false/0，且只改其它字段时保留现值', async () => {
    const { repository } = makeRepository()
    await repository.load()

    await repository.saveSettings({ indicatorEnabled: true, indicatorRatio: 0.8 })
    await repository.saveSettings({ indicatorEnabled: false, indicatorRatio: 0 })
    let workspace = await repository.load()
    expect(workspace.indicatorEnabled).toBe(false)
    expect(workspace.indicatorRatio).toBe(0)

    await repository.saveSettings({ selectedThemeId: 'claucode' })
    workspace = await repository.load()
    expect(workspace.indicatorEnabled).toBe(false)
    expect(workspace.indicatorRatio).toBe(0)
  })

  it('旧工作区缺少指示线字段时回落到默认值', async () => {
    const { repository, databaseName } = makeRepository()
    const base = await repository.load()
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(databaseName, DATABASE_VERSION)
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction('workspace', 'readwrite')
      transaction.objectStore('workspace').put({
        key: 'workspace',
        schemaVersion: DATABASE_VERSION,
        activeTemplateId: base.activeTemplateId,
        selectedThemeId: 'darkode',
        themeRevealDuration: 900,
      })
      transaction.oncomplete = () => resolve()
      transaction.onerror = () => reject(transaction.error)
    })
    database.close()

    const workspace = await repository.load()
    expect(workspace.indicatorEnabled).toBe(DEFAULT_INDICATOR_ENABLED)
    expect(workspace.indicatorRatio).toBe(DEFAULT_INDICATOR_RATIO)
  })

  it('旧工作区记录里的 lastMobileView 被忽略，保存后不再写回', async () => {
    const { repository, databaseName } = makeRepository()
    const base = await repository.load()
    const openDatabase = () =>
      new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(databaseName, DATABASE_VERSION)
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })

    const database = await openDatabase()
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction('workspace', 'readwrite')
      transaction.objectStore('workspace').put({
        key: 'workspace',
        schemaVersion: DATABASE_VERSION,
        activeTemplateId: base.activeTemplateId,
        selectedThemeId: 'darkode',
        themeRevealDuration: 900,
        indicatorEnabled: true,
        indicatorRatio: 0.8,
        lastMobileView: 'preview',
      })
      transaction.oncomplete = () => resolve()
      transaction.onerror = () => reject(transaction.error)
    })
    database.close()

    const workspace = await repository.load()
    expect(workspace.indicatorEnabled).toBe(true)
    expect(workspace.indicatorRatio).toBe(0.8)
    expect(workspace).not.toHaveProperty('lastMobileView')

    await repository.saveSettings({ selectedThemeId: 'claucode' })
    const reopened = await openDatabase()
    const raw = await new Promise<Record<string, unknown>>((resolve, reject) => {
      const request = reopened
        .transaction('workspace', 'readonly')
        .objectStore('workspace')
        .get('workspace')
      request.onsuccess = () => resolve(request.result as Record<string, unknown>)
      request.onerror = () => reject(request.error)
    })
    reopened.close()
    expect(raw).not.toHaveProperty('lastMobileView')
    expect(raw.selectedThemeId).toBe('claucode')
  })

  it('normalizeIndicatorEnabled 只接受布尔值，normalizeIndicatorRatio 收敛到 0–1', () => {
    expect(normalizeIndicatorEnabled(undefined)).toBe(DEFAULT_INDICATOR_ENABLED)
    expect(normalizeIndicatorEnabled('true')).toBe(DEFAULT_INDICATOR_ENABLED)
    expect(normalizeIndicatorEnabled(1)).toBe(DEFAULT_INDICATOR_ENABLED)
    expect(normalizeIndicatorEnabled(true)).toBe(true)
    expect(normalizeIndicatorEnabled(false)).toBe(false)

    expect(normalizeIndicatorRatio(undefined)).toBe(DEFAULT_INDICATOR_RATIO)
    expect(normalizeIndicatorRatio(Number.NaN)).toBe(DEFAULT_INDICATOR_RATIO)
    expect(normalizeIndicatorRatio('0.5')).toBe(DEFAULT_INDICATOR_RATIO)
    expect(normalizeIndicatorRatio(-1)).toBe(MIN_INDICATOR_RATIO)
    expect(normalizeIndicatorRatio(2)).toBe(MAX_INDICATOR_RATIO)
    expect(normalizeIndicatorRatio(0.34)).toBe(0.34)
  })

  it('normalizeThemeRevealDuration 把非法输入收敛到默认值与上下限', () => {
    expect(normalizeThemeRevealDuration(undefined)).toBe(DEFAULT_THEME_REVEAL_DURATION)
    expect(normalizeThemeRevealDuration(null)).toBe(DEFAULT_THEME_REVEAL_DURATION)
    expect(normalizeThemeRevealDuration(Number.NaN)).toBe(DEFAULT_THEME_REVEAL_DURATION)
    expect(normalizeThemeRevealDuration('900')).toBe(DEFAULT_THEME_REVEAL_DURATION)
    expect(normalizeThemeRevealDuration(420.4)).toBe(420)
    expect(normalizeThemeRevealDuration(-1)).toBe(MIN_THEME_REVEAL_DURATION)
    expect(normalizeThemeRevealDuration(99999)).toBe(MAX_THEME_REVEAL_DURATION)
    expect(normalizeThemeRevealDuration(MAX_THEME_REVEAL_DURATION)).toBe(MAX_THEME_REVEAL_DURATION)
  })

  it('未传动画时长时保留现值，只改主题不会把它重置回默认值', async () => {
    const { repository } = makeRepository()
    await repository.load()
    expect((await repository.load()).themeRevealDuration).toBe(DEFAULT_THEME_REVEAL_DURATION)

    await repository.saveSettings({ themeRevealDuration: 420 })
    expect((await repository.load()).themeRevealDuration).toBe(420)

    await repository.saveSettings({ selectedThemeId: 'claucode' })
    const kept = await repository.load()
    expect(kept.selectedThemeId).toBe('claucode')
    expect(kept.themeRevealDuration).toBe(420)

    await repository.saveSettings({ themeRevealDuration: 99999 })
    expect((await repository.load()).themeRevealDuration).toBe(MAX_THEME_REVEAL_DURATION)
  })

  it('迁移入口在 v1 建立两个对象仓库并可重复调用', async () => {
    const { repository, databaseName } = makeRepository()
    await repository.runMigration(0)
    await repository.runMigration(DATABASE_VERSION)

    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(databaseName, DATABASE_VERSION)
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    expect([...database.objectStoreNames].sort()).toEqual(['templates', 'workspace'])
    database.close()
  })

  it('拒绝高于当前版本的 schema 迁移请求', async () => {
    const { repository } = makeRepository()
    await expect(repository.runMigration(DATABASE_VERSION + 1)).rejects.toThrow(
      '不支持的 schema 版本',
    )
  })

  it('写入串行化：并发保存按调用顺序落库', async () => {
    const { repository } = makeRepository()
    const base = await repository.load()
    const id = base.templates[0].id
    const first = makeRecord({ id, content: '第一次', updatedAt: 2 })
    const second = makeRecord({ id, content: '第二次', updatedAt: 3 })

    await Promise.all([repository.saveTemplate(first), repository.saveTemplate(second)])

    const workspace = await repository.load()
    expect(workspace.templates[0].content).toBe('第二次')
  })

  it('一次写入失败后队列可继续处理后续写入', async () => {
    const { repository } = makeRepository()
    const base = await repository.load()
    const poisoned = makeRecord({ id: base.templates[0].id })
    Object.defineProperty(poisoned, 'content', {
      enumerable: true,
      configurable: true,
      get() {
        throw new Error('读取内容失败')
      },
    })

    await expect(repository.saveTemplate(poisoned)).rejects.toThrow('读取内容失败')

    const valid = makeRecord({ id: base.templates[0].id, content: '恢复写入' })
    await repository.saveTemplate(valid)
    const workspace = await repository.load()
    expect(workspace.templates[0].content).toBe('恢复写入')
  })

  it('批量删除在一个事务里删完所选，剩余模板保持创建时间顺序', async () => {
    const { repository } = makeRepository({ now: () => 1 })
    const base = await repository.load()
    const first = base.templates[0]
    const second = makeRecord({ name: '第二个', createdAt: 2, updatedAt: 2 })
    const third = makeRecord({ name: '第三个', createdAt: 3, updatedAt: 3 })
    const fourth = makeRecord({ name: '第四个', createdAt: 4, updatedAt: 4 })
    for (const record of [second, third, fourth]) await repository.saveTemplate(record)
    await repository.saveSettings({ activeTemplateId: second.id })

    const workspace = await repository.deleteTemplates([fourth.id, second.id])

    expect(workspace.templates.map((template) => template.id)).toEqual([first.id, third.id])
    // 当前模板被删后按创建时间选最早的剩余模板
    expect(workspace.activeTemplateId).toBe(first.id)
    const reloaded = await repository.load()
    expect(reloaded.templates.map((template) => template.id)).toEqual([first.id, third.id])
  })

  it('批量删除里混入不存在的 id 时忽略它，其余照常删除', async () => {
    const { repository } = makeRepository({ now: () => 1 })
    const base = await repository.load()
    const first = base.templates[0]
    const second = makeRecord({ name: '第二个', createdAt: 2, updatedAt: 2 })
    await repository.saveTemplate(second)

    const workspace = await repository.deleteTemplates(['missing-template', second.id])

    expect(workspace.templates.map((template) => template.id)).toEqual([first.id])
    expect(workspace.activeTemplateId).toBe(first.id)
  })

  it('批量删除全部模板后补建空白模板并修正活动模板', async () => {
    const { repository } = makeRepository({ now: () => 1 })
    const base = await repository.load()
    const second = makeRecord({ name: '第二个', createdAt: 2, updatedAt: 2 })
    await repository.saveTemplate(second)

    const workspace = await repository.deleteTemplates([base.templates[0].id, second.id])

    expect(workspace.templates).toHaveLength(1)
    expect(workspace.templates[0].name).toBe('未命名模板')
    expect(workspace.templates[0].content).toBe('')
    expect(workspace.activeTemplateId).toBe(workspace.templates[0].id)
  })

  it('批量删除中途失败时事务回滚，一个模板都不少', async () => {
    const { repository } = makeRepository({ now: () => 1 })
    const base = await repository.load()
    const first = base.templates[0]
    const second = makeRecord({ name: '第二个', createdAt: 2, updatedAt: 2 })
    await repository.saveTemplate(second)

    const originalDelete = IDBObjectStore.prototype.delete
    let calls = 0
    IDBObjectStore.prototype.delete = function patchedDelete(this: IDBObjectStore, key) {
      calls += 1
      if (calls === 2) throw new Error('模拟删除失败')
      return originalDelete.call(this, key)
    }
    try {
      await expect(repository.deleteTemplates([first.id, second.id])).rejects.toThrow(
        '模拟删除失败',
      )
    } finally {
      IDBObjectStore.prototype.delete = originalDelete
    }

    const reloaded = await repository.load()
    expect(reloaded.templates.map((template) => template.id)).toEqual([first.id, second.id])
    expect(reloaded.activeTemplateId).toBe(first.id)
  })
})
