<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, onUpdated, ref, watch } from 'vue'
import { Check, ChevronLeft, ChevronRight, CircleAlert, Copy, X } from '@lucide/vue'
import { countGraphemes } from '../shared/text/graphemes'
import {
  fetchPlayerProfile,
  PlayerWorkerError,
  searchPlayers,
  type PlayerProfileResponse,
  type PlayerSearchResponse,
  type PlayerSearchUser,
} from './api'
import {
  normalizePlayerNameQuery,
  parseProfileUrl,
  validatePlayerId,
  type InputFailureReason,
  type PlayerSearchMode,
} from './input'
import PlayerAvatar from './PlayerAvatar.vue'
import PlayerCountry from './PlayerCountry.vue'
import PlayerProfileViewer from './PlayerProfileViewer.vue'

const props = withDefaults(
  defineProps<{
    query?: string
    insertAvailable?: boolean
  }>(),
  { query: '', insertAvailable: false },
)

const emit = defineEmits<{ close: []; insert: [source: string]; focusQuery: [] }>()

const MODE_OPTIONS: ReadonlyArray<{ value: PlayerSearchMode; label: string }> = [
  { value: 'name', label: '玩家名' },
  { value: 'id', label: '玩家 ID' },
  { value: 'url', label: '主页链接' },
]

const SEARCH_DEBOUNCE_MS = 400
const FEEDBACK_DURATION_MS = 2000
const DISPLAY_PAGE_SIZE = 8

const mode = ref<PlayerSearchMode>('name')
const validationMessage = ref('')
const panelElement = ref<HTMLElement | null>(null)
const modesElement = ref<HTMLElement | null>(null)
const modeThumb = ref({ left: 0, width: 0, ready: false })

const searchStatus = ref<'idle' | 'loading' | 'ready' | 'empty' | 'error'>('idle')
const searchError = ref('')
const searchResult = ref<PlayerSearchResponse | null>(null)
const users = ref<PlayerSearchUser[]>([])
const loadingMore = ref(false)
const loadMoreError = ref('')
const displayPage = ref(1)
const pageLoading = ref(false)

const profileStatus = ref<'idle' | 'loading' | 'ready' | 'empty' | 'error'>('idle')
const profileError = ref('')
const profile = ref<PlayerProfileResponse | null>(null)
const selectedUser = ref<PlayerSearchUser | null>(null)
const activeUserId = ref<number | null>(null)

const copyState = ref<'idle' | 'copied' | 'failed'>('idle')
const inserted = ref(false)

let debounceTimer: ReturnType<typeof setTimeout> | undefined
let feedbackTimer: ReturnType<typeof setTimeout> | undefined
let heightSettleTimer: ReturnType<typeof setTimeout> | undefined
let searchController: AbortController | null = null
let profileController: AbortController | null = null
let searchGeneration = 0
let profileGeneration = 0
let modeResizeObserver: ResizeObserver | undefined

defineExpose({ submit: submitSearch })

const submitLabel = computed(() => (mode.value === 'name' ? '搜索' : '读取'))

const inputHint = computed(() => {
  if (mode.value === 'name') {
    const parsed = normalizePlayerNameQuery(props.query)
    if (parsed.ok && parsed.value.value.length === 1) return '再输入 1 个字符即可搜索。'
    return '至少输入 2 个字符'
  }
  if (mode.value === 'id') return '1–10 位数字，不能以 0 开头'
  return 'https://osu.ppy.sh/users/… 链接'
})

const visibleTotal = computed(() =>
  searchResult.value ? Math.min(searchResult.value.total, 100) : 0,
)

const totalPages = computed(() => Math.max(1, Math.ceil(visibleTotal.value / DISPLAY_PAGE_SIZE)))

const pageUsers = computed(() => {
  const start = (displayPage.value - 1) * DISPLAY_PAGE_SIZE
  return users.value.slice(start, start + DISPLAY_PAGE_SIZE)
})

const pageItems = computed(() => buildPageItems(displayPage.value, totalPages.value))

const canLoadNextRemotePage = computed(
  () => Boolean(searchResult.value?.has_more) && (searchResult.value?.page ?? 0) < 5,
)

const pageLoadingLabel = computed(() => (pageLoading.value ? '正在加载所选的候选页' : ''))

function buildPageItems(current: number, total: number): Array<number | 'ellipsis'> {
  if (total <= 7) return Array.from({ length: total }, (_, index) => index + 1)

  const start = Math.min(Math.max(current - 1, 1), total - 2)
  const items: Array<number | 'ellipsis'> = []

  if (start > 2) items.push(1, 'ellipsis')
  else if (start === 2) items.push(1)

  for (let page = start; page < start + 3; page += 1) items.push(page)

  const end = start + 2
  if (end < total - 1) items.push('ellipsis', total)
  else if (end === total - 1) items.push(total)

  return items
}

const characterCount = computed(() => (profile.value ? countGraphemes(profile.value.raw) : 0))
const lineCount = computed(() => (profile.value?.raw ? profile.value.raw.split('\n').length : 0))

const searchAnnouncement = computed(() => {
  if (searchStatus.value === 'loading') return '正在搜索玩家'
  if (pageLoading.value) return pageLoadingLabel.value
  if (searchStatus.value === 'empty') return '未找到匹配的玩家'
  if (searchStatus.value === 'ready') {
    return `第 ${displayPage.value} / ${totalPages.value} 页，找到 ${users.value.length} 位候选`
  }
  return ''
})

const profileAnnouncement = computed(() => {
  if (profileStatus.value === 'loading') return '正在读取主页原文'
  if (profileStatus.value === 'empty') return '该玩家简介为空'
  if (profileStatus.value === 'ready' && profile.value) {
    return `已读取 ${profile.value.username} 的主页原文`
  }
  return ''
})

watch(
  () => props.query,
  () => {
    validationMessage.value = ''
    resetSearchState()
    if (mode.value === 'name') scheduleNameSearch()
  },
)

onMounted(() => {
  observeModeThumb()
  window.addEventListener('resize', measureModeThumb)
  if (mode.value === 'name') scheduleNameSearch()
  // 首帧先锁定自然高度，之后内容变化才能从旧高度开始补间。
  syncPanelHeight()
})

onUpdated(() => {
  syncPanelHeight()
})

onBeforeUnmount(() => {
  modeResizeObserver?.disconnect()
  modeResizeObserver = undefined
  window.removeEventListener('resize', measureModeThumb)
  finishPanelHeightTransition()
  cancelDebounce()
  cancelSearch()
  cancelProfile()
  clearFeedbackTimer()
})

function clearFeedbackTimer() {
  if (feedbackTimer !== undefined) {
    clearTimeout(feedbackTimer)
    feedbackTimer = undefined
  }
}

function resetFeedback() {
  clearFeedbackTimer()
  copyState.value = 'idle'
  inserted.value = false
}

function cancelDebounce() {
  if (debounceTimer !== undefined) {
    clearTimeout(debounceTimer)
    debounceTimer = undefined
  }
}

function cancelSearch() {
  searchGeneration += 1
  searchController?.abort()
  searchController = null
  loadingMore.value = false
}

function cancelProfile() {
  profileGeneration += 1
  profileController?.abort()
  profileController = null
}

function resetProfile() {
  cancelProfile()
  profileStatus.value = 'idle'
  profileError.value = ''
  profile.value = null
  selectedUser.value = null
  activeUserId.value = null
  resetFeedback()
}

function resetSearchState() {
  cancelDebounce()
  cancelSearch()
  searchStatus.value = 'idle'
  searchError.value = ''
  searchResult.value = null
  users.value = []
  loadMoreError.value = ''
  displayPage.value = 1
  pageLoading.value = false
  resetProfile()
}

function measureModeThumb() {
  const track = modesElement.value
  const active = track?.querySelector<HTMLElement>('.player-search-mode.is-active')
  if (!track || !active) return

  const trackRect = track.getBoundingClientRect()
  const activeRect = active.getBoundingClientRect()
  modeThumb.value = {
    left: activeRect.left - trackRect.left - track.clientLeft + track.scrollLeft,
    width: activeRect.width,
    ready: true,
  }
}

function observeModeThumb() {
  const track = modesElement.value
  if (!track) return
  measureModeThumb()
  if (typeof ResizeObserver === 'undefined') return

  modeResizeObserver = new ResizeObserver(measureModeThumb)
  modeResizeObserver.observe(track)
  for (const button of track.querySelectorAll<HTMLElement>('.player-search-mode')) {
    modeResizeObserver.observe(button)
  }
}

// 面板高度由内容决定：候选、状态提示、校验错误和主页原文的出现或消失都会改变
// 自然高度。每次组件更新后把当前高度与自然高度做一次衔接，让 CSS 的 height 过渡
// 从眼下的高度补间到新高度，而不是等下一帧整块跳变。
const PANEL_HEIGHT_SETTLE_MS = 400

function prefersReducedMotion() {
  return (
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}

function syncPanelHeight() {
  const element = panelElement.value
  if (!element) return

  const from = element.getBoundingClientRect().height
  if (!from) return

  // 暂时回到自动高度，读取内容在最大高度限制下的自然高度。
  element.style.transition = 'none'
  element.style.height = 'auto'
  const natural = element.getBoundingClientRect().height
  // 先落回本次测量前的像素高度并强制回流，下一句才会成为真正的过渡起点。
  element.style.height = `${from}px`
  void element.offsetHeight
  element.style.transition = ''

  if (Math.abs(natural - from) < 0.5) return
  if (!prefersReducedMotion()) startPanelHeightTransition()
  element.style.height = `${natural}px`
}

// 补间期间面板还在裁切内容，内部滚动条会在中途闪现；先收起，落位后再交还给滚动。
function startPanelHeightTransition() {
  const element = panelElement.value
  if (!element) return
  element.classList.add('is-resizing-height')
  if (heightSettleTimer !== undefined) clearTimeout(heightSettleTimer)
  heightSettleTimer = setTimeout(finishPanelHeightTransition, PANEL_HEIGHT_SETTLE_MS)
}

function finishPanelHeightTransition() {
  if (heightSettleTimer !== undefined) {
    clearTimeout(heightSettleTimer)
    heightSettleTimer = undefined
  }
  panelElement.value?.classList.remove('is-resizing-height')
}

function handlePanelTransitionEnd(event: TransitionEvent) {
  if (event.target !== panelElement.value || event.propertyName !== 'height') return
  finishPanelHeightTransition()
}

function changeMode(next: PlayerSearchMode) {
  if (next === mode.value) {
    emit('focusQuery')
    return
  }
  mode.value = next
  validationMessage.value = ''
  resetSearchState()
  if (next === 'name') scheduleNameSearch()
  void nextTick(measureModeThumb)
  emit('focusQuery')
}

function scheduleNameSearch() {
  cancelDebounce()
  cancelSearch()

  const parsed = normalizePlayerNameQuery(props.query)
  if (!parsed.ok) {
    if (parsed.reason !== 'empty') validationMessage.value = nameFailureText(parsed.reason)
    return
  }
  if (!parsed.value.searchable) return

  debounceTimer = setTimeout(() => {
    debounceTimer = undefined
    void runSearch(parsed.value.value, 1, false)
  }, SEARCH_DEBOUNCE_MS)
}

function submitSearch() {
  validationMessage.value = ''

  if (mode.value === 'name') {
    const parsed = normalizePlayerNameQuery(props.query)
    if (!parsed.ok) {
      validationMessage.value =
        parsed.reason === 'empty' ? '请输入玩家名。' : nameFailureText(parsed.reason)
      return
    }
    if (!parsed.value.searchable) {
      validationMessage.value = '至少输入 2 个字符后才能搜索。'
      return
    }
    cancelDebounce()
    void runSearch(parsed.value.value, 1, false)
    return
  }

  if (mode.value === 'id') {
    const parsed = validatePlayerId(props.query)
    if (!parsed.ok) {
      validationMessage.value =
        parsed.reason === 'empty' ? '请输入数字 ID。' : idFailureText(parsed.reason)
      return
    }
    beginExactRead(parsed.value)
    return
  }

  const parsed = parseProfileUrl(props.query)
  if (!parsed.ok) {
    validationMessage.value =
      parsed.reason === 'empty' ? '请粘贴 osu! 主页链接。' : urlFailureText(parsed.reason)
    return
  }
  beginExactRead(parsed.value.identifier)
}

function beginExactRead(identifier: string) {
  cancelDebounce()
  cancelSearch()
  searchStatus.value = 'idle'
  searchError.value = ''
  searchResult.value = null
  users.value = []
  loadMoreError.value = ''
  displayPage.value = 1
  pageLoading.value = false
  activeUserId.value = null
  void loadProfile(identifier, null)
}

async function runSearch(normalizedQuery: string, page: number, append: boolean): Promise<boolean> {
  const generation = ++searchGeneration
  searchController?.abort()
  const controller = new AbortController()
  searchController = controller

  loadMoreError.value = ''
  if (append) {
    loadingMore.value = true
  } else {
    searchStatus.value = 'loading'
    searchError.value = ''
    searchResult.value = null
    users.value = []
    displayPage.value = 1
    resetProfile()
  }

  try {
    const data = await searchPlayers(normalizedQuery, page, controller.signal)
    if (generation !== searchGeneration) return false

    if (append) {
      const existing = new Set(users.value.map((user) => user.id))
      users.value = [...users.value, ...data.users.filter((user) => !existing.has(user.id))]
    } else {
      users.value = data.users
    }
    searchResult.value = data
    searchStatus.value = users.value.length > 0 ? 'ready' : 'empty'
    return true
  } catch (error) {
    if (generation !== searchGeneration || controller.signal.aborted) return false
    if (append) {
      loadMoreError.value = errorText(error, 'search')
    } else {
      searchStatus.value = 'error'
      searchError.value = errorText(error, 'search')
    }
    return false
  } finally {
    if (generation === searchGeneration) {
      loadingMore.value = false
      searchController = null
    }
  }
}

async function goToPage(page: number) {
  if (page < 1 || page > totalPages.value || page === displayPage.value || pageLoading.value) {
    return
  }

  loadMoreError.value = ''
  if (users.value.length >= page * DISPLAY_PAGE_SIZE || !canLoadNextRemotePage.value) {
    displayPage.value = page
    return
  }

  pageLoading.value = true
  try {
    const ready = await ensurePageLoaded(page)
    if (ready) displayPage.value = page
  } finally {
    pageLoading.value = false
  }
}

async function ensurePageLoaded(page: number): Promise<boolean> {
  const end = page * DISPLAY_PAGE_SIZE

  while (users.value.length < end && canLoadNextRemotePage.value) {
    const result = searchResult.value
    if (!result) return false

    const beforePage = result.page
    const beforeCount = users.value.length
    const loaded = await runSearch(result.query, beforePage + 1, true)
    if (!loaded) return false

    const current = searchResult.value
    if (!current || current.page <= beforePage) return false
    // 上游已无更多数据、也没有新增候选时停止，避免为填满一页反复请求。
    if (users.value.length === beforeCount && !canLoadNextRemotePage.value) break
  }

  return true
}

function selectCandidate(user: PlayerSearchUser) {
  activeUserId.value = user.id
  void loadProfile(String(user.id), user)
}

async function loadProfile(identifier: string, user: PlayerSearchUser | null) {
  const generation = ++profileGeneration
  profileController?.abort()
  const controller = new AbortController()
  profileController = controller

  profileStatus.value = 'loading'
  profileError.value = ''
  profile.value = null
  selectedUser.value = user
  resetFeedback()

  try {
    const data = await fetchPlayerProfile(identifier, controller.signal)
    if (generation !== profileGeneration) return
    profile.value = data
    activeUserId.value = user?.id ?? data.id
    profileStatus.value = data.raw ? 'ready' : 'empty'
  } catch (error) {
    if (generation !== profileGeneration || controller.signal.aborted) return
    profileStatus.value = 'error'
    profileError.value = errorText(error, 'profile')
  } finally {
    if (generation === profileGeneration) profileController = null
  }
}

function retrySearch() {
  if (mode.value === 'name') {
    const parsed = normalizePlayerNameQuery(props.query)
    if (parsed.ok && parsed.value.searchable) {
      cancelDebounce()
      void runSearch(parsed.value.value, 1, false)
    }
    return
  }
  submitSearch()
}

function retryProfile() {
  if (selectedUser.value) {
    void loadProfile(String(selectedUser.value.id), selectedUser.value)
    return
  }

  if (mode.value === 'id') {
    const parsed = validatePlayerId(props.query)
    if (parsed.ok) void loadProfile(parsed.value, null)
    return
  }
  if (mode.value === 'url') {
    const parsed = parseProfileUrl(props.query)
    if (parsed.ok) void loadProfile(parsed.value.identifier, null)
  }
}

async function copyRaw() {
  const raw = profile.value?.raw
  if (!raw) return

  clearFeedbackTimer()
  inserted.value = false
  const clipboard = globalThis.navigator?.clipboard
  if (!clipboard || typeof clipboard.writeText !== 'function') {
    copyState.value = 'failed'
    return
  }

  try {
    await clipboard.writeText(raw)
    copyState.value = 'copied'
    feedbackTimer = setTimeout(() => {
      copyState.value = 'idle'
      feedbackTimer = undefined
    }, FEEDBACK_DURATION_MS)
  } catch {
    copyState.value = 'failed'
  }
}

function insertRaw() {
  const raw = profile.value?.raw
  if (!raw || !props.insertAvailable) return

  clearFeedbackTimer()
  copyState.value = 'idle'
  emit('insert', raw)
  inserted.value = true
  feedbackTimer = setTimeout(() => {
    inserted.value = false
    feedbackTimer = undefined
  }, FEEDBACK_DURATION_MS)
}

function closePanel() {
  cancelDebounce()
  cancelSearch()
  cancelProfile()
  clearFeedbackTimer()
  emit('close')
}

function nameFailureText(reason: InputFailureReason) {
  if (reason === 'too_long') return '玩家名最多 100 个字符。'
  return '玩家名不能包含链接、斜杠、问号或井号。'
}

function idFailureText(reason: InputFailureReason) {
  if (reason === 'too_long') return '数字 ID 最多 10 位。'
  return '只接受 1–10 位 ASCII 数字，不能以 0 开头，且必须大于 0。'
}

function urlFailureText(reason: InputFailureReason) {
  if (reason === 'too_long') return '主页链接最多 500 个字符。'
  return '只接受 https://osu.ppy.sh/users/… 形式的公开主页链接。'
}

function errorText(error: unknown, context: 'search' | 'profile') {
  if (!(error instanceof PlayerWorkerError)) return '请求失败，请稍后重试。'

  if (error.code === 'not_found') {
    if (context === 'search') return '未找到匹配的玩家。'
    if (mode.value === 'id') return '未找到该 ID。'
    if (mode.value === 'url') return '未找到该主页，或该主页不可公开访问。'
    return '未找到该玩家，可能已被删除或主页不可公开访问。'
  }
  if (error.code === 'rate_limited') {
    return error.retryAfter
      ? `请求太频繁，请在 ${error.retryAfter} 秒后重试。`
      : '请求太频繁，请稍后重试。'
  }
  if (error.code === 'invalid_input') return '输入不符合接口要求，请检查后重试。'
  if (error.code === 'upstream_timeout') return '请求超时，请稍后重试。'
  if (error.code === 'upstream_unavailable') return 'Worker 或 osu! 服务暂时不可用，请稍后重试。'
  if (error.code === 'network_error') return '无法连接 Worker，请检查网络后重试。'
  if (error.code === 'invalid_response') return 'Worker 返回了无法识别的数据，请稍后重试。'
  if (error.code === 'invalid_config') return 'Worker 地址配置无效，请检查本地配置。'
  if (error.code === 'origin_not_allowed') return '当前站点来源未被 Worker 允许。'
  if (error.code === 'server_misconfigured') return 'Worker 尚未配置 osu! 凭据。'
  return '请求失败，请稍后重试。'
}
</script>

<template>
  <section
    id="player-search-panel"
    ref="panelElement"
    class="player-search-panel"
    role="dialog"
    aria-modal="false"
    aria-labelledby="player-search-title"
    @transitionend="handlePanelTransitionEnd"
  >
    <header class="player-search-panel-head">
      <h2 id="player-search-title" class="visually-hidden">玩家搜索</h2>
      <div ref="modesElement" class="player-search-modes" role="tablist" aria-label="搜索模式">
        <span
          class="player-search-mode-thumb"
          :class="{ 'is-ready': modeThumb.ready }"
          :style="{ width: `${modeThumb.width}px`, transform: `translateX(${modeThumb.left}px)` }"
          aria-hidden="true"
        ></span>
        <button
          v-for="option in MODE_OPTIONS"
          :key="option.value"
          class="player-search-mode"
          :class="{ 'is-active': mode === option.value }"
          type="button"
          role="tab"
          :aria-selected="mode === option.value"
          @click="changeMode(option.value)"
        >
          {{ option.label }}
        </button>
      </div>
      <button class="player-search-submit" type="button" @click="submitSearch">
        {{ submitLabel }}
      </button>
      <button
        class="player-search-close"
        type="button"
        title="关闭玩家搜索"
        aria-label="关闭玩家搜索"
        @click="closePanel"
      >
        <X :size="16" :stroke-width="2" aria-hidden="true" />
      </button>
    </header>

    <p
      id="player-search-help"
      class="player-search-help"
      :class="{ 'is-error': validationMessage }"
      :role="validationMessage ? 'alert' : undefined"
    >
      <CircleAlert v-if="validationMessage" :size="14" :stroke-width="2" aria-hidden="true" />
      <span>{{ validationMessage || inputHint }}</span>
    </p>

    <div class="player-search-scroll">
      <div
        class="player-search-results"
        :aria-busy="searchStatus === 'loading' || loadingMore || pageLoading"
      >
        <p class="visually-hidden" role="status">{{ searchAnnouncement }}</p>

        <div v-if="searchResult" class="player-search-summary">
          <span class="player-search-summary-main">
            关键词 <code>{{ searchResult.query }}</code> · 第
            <span class="player-search-number">{{ displayPage }}</span> /
            <span class="player-search-number">{{ totalPages }}</span> 页 · 共
            <span class="player-search-number">{{ searchResult.total }}</span> 条
          </span>
          <span v-if="searchResult.truncated" class="player-search-summary-warning">
            仅显示前 100 条，请输入更完整的关键词
          </span>
          <span class="player-search-summary-cached">
            {{ searchResult.cached ? '缓存' : '实时' }}
          </span>
          <span v-if="searchResult.total > 100" class="player-search-summary-count">
            已显示 {{ users.length }} / {{ visibleTotal }}
          </span>
        </div>

        <div v-if="searchStatus === 'loading'" class="player-search-state" role="status">
          <span class="player-search-state-mark" aria-hidden="true"></span>
          <p class="player-search-state-title">搜索中…</p>
          <p class="player-search-state-text">正在向 Worker 请求候选，请稍候。</p>
        </div>

        <div v-else-if="searchStatus === 'error'" class="player-search-state is-error" role="alert">
          <span class="player-search-state-mark" aria-hidden="true"></span>
          <p class="player-search-state-title">搜索失败</p>
          <p class="player-search-state-text">{{ searchError }}</p>
          <button class="player-search-state-action" type="button" @click="retrySearch">
            重试
          </button>
        </div>

        <div v-else-if="searchStatus === 'empty'" class="player-search-state" role="status">
          <span class="player-search-state-mark" aria-hidden="true"></span>
          <p class="player-search-state-title">未找到匹配的玩家</p>
          <p class="player-search-state-text">
            可以换更完整的关键词，或改用玩家 ID / 主页链接精确读取。搜索不是拼写纠错。
          </p>
        </div>

        <template v-else-if="searchStatus === 'ready'">
          <ul class="player-search-list" aria-label="玩家候选">
            <li v-for="user in pageUsers" :key="user.id">
              <button
                class="player-result"
                :class="{ 'is-active': activeUserId === user.id }"
                type="button"
                :aria-pressed="activeUserId === user.id"
                aria-controls="player-profile-panel"
                @click="selectCandidate(user)"
              >
                <PlayerAvatar :src="user.avatar_url" :name="user.username" />
                <span class="player-result-copy">
                  <span class="player-result-heading">
                    <strong class="player-result-name">{{ user.username }}</strong>
                    <span class="player-result-id">#{{ user.id }}</span>
                  </span>
                  <PlayerCountry class="player-result-country" :code="user.country_code" />
                </span>
                <span class="visually-hidden">读取该玩家的主页原文</span>
              </button>
            </li>
          </ul>

          <p v-if="loadMoreError" class="player-search-more-error" role="alert">
            {{ loadMoreError }}
          </p>
          <nav v-if="totalPages > 1" class="player-search-pagination" aria-label="搜索结果分页">
            <button
              class="player-search-page-step"
              type="button"
              :disabled="displayPage <= 1 || pageLoading"
              @click="goToPage(displayPage - 1)"
            >
              <ChevronLeft :size="14" :stroke-width="2" aria-hidden="true" />
              <span>上一页</span>
            </button>
            <template
              v-for="(item, index) in pageItems"
              :key="typeof item === 'number' ? `page-${item}` : `gap-${index}`"
            >
              <span
                v-if="item === 'ellipsis'"
                class="player-search-page-ellipsis"
                aria-hidden="true"
              >
                …
              </span>
              <button
                v-else
                class="player-search-page-number"
                :class="{ 'is-active': item === displayPage }"
                type="button"
                :aria-label="`第 ${item} 页`"
                :aria-current="item === displayPage ? 'page' : undefined"
                :disabled="pageLoading"
                @click="goToPage(item)"
              >
                {{ item }}
              </button>
            </template>
            <button
              class="player-search-page-step"
              type="button"
              :disabled="displayPage >= totalPages || pageLoading"
              @click="goToPage(displayPage + 1)"
            >
              <span>下一页</span>
              <ChevronRight :size="14" :stroke-width="2" aria-hidden="true" />
            </button>
          </nav>
        </template>

        <div v-else class="player-search-state">
          <span class="player-search-state-mark" aria-hidden="true"></span>
          <p class="player-search-state-title">等待输入</p>
          <p class="player-search-state-text">
            {{
              mode === 'name'
                ? '在上方输入至少 2 个字符，候选会显示在这里。'
                : mode === 'id'
                  ? '在上方输入数字 ID 后按 Enter 或「读取」。'
                  : '在上方粘贴 osu! 主页链接后按 Enter 或「读取」。'
            }}
          </p>
        </div>
      </div>

      <section
        v-if="profileStatus !== 'idle'"
        class="player-search-reference"
        aria-label="主页原文参考"
      >
        <p class="visually-hidden" role="status">{{ profileAnnouncement }}</p>
        <div v-if="profileStatus === 'loading'" class="player-search-state" role="status">
          <span class="player-search-state-mark" aria-hidden="true"></span>
          <p class="player-search-state-title">正在读取主页原文…</p>
          <p class="player-search-state-text">原文由 Worker 从 osu! API 读取，不会在本地改动。</p>
        </div>

        <div
          v-else-if="profileStatus === 'error'"
          class="player-search-state is-error"
          role="alert"
        >
          <span class="player-search-state-mark" aria-hidden="true"></span>
          <p class="player-search-state-title">读取失败</p>
          <p class="player-search-state-text">{{ profileError }}</p>
          <button class="player-search-state-action" type="button" @click="retryProfile">
            重试
          </button>
        </div>

        <article
          v-else-if="profile"
          id="player-profile-panel"
          class="player-profile-card"
          :aria-busy="profileStatus === 'loading'"
        >
          <header class="player-profile-header">
            <PlayerAvatar :src="profile.avatar_url" :name="profile.username" size="large" />
            <div class="player-profile-heading">
              <h2>{{ profile.username }}</h2>
              <p class="player-profile-meta">
                <span class="player-profile-id">#{{ profile.id }}</span>
                <PlayerCountry v-if="selectedUser" :code="selectedUser.country_code" />
                <span v-if="profile.cached" class="player-profile-cached">缓存</span>
              </p>
            </div>
            <div v-if="profile.raw" class="player-profile-actions">
              <button class="player-profile-action" type="button" @click="copyRaw">
                <Check
                  v-if="copyState === 'copied'"
                  :size="15"
                  :stroke-width="2"
                  aria-hidden="true"
                />
                <Copy v-else :size="15" :stroke-width="2" aria-hidden="true" />
                <span>{{ copyState === 'copied' ? '已复制' : '复制原文' }}</span>
              </button>
              <button
                v-if="insertAvailable"
                class="player-profile-action is-primary"
                type="button"
                @click="insertRaw"
              >
                <span>插入到光标处</span>
              </button>
            </div>
          </header>

          <p v-if="copyState === 'failed'" class="player-profile-feedback is-error" role="status">
            复制失败，请手动选择原文复制。
          </p>
          <p class="visually-hidden" role="status">
            {{ copyState === 'copied' ? '已复制原文' : '' }}
          </p>
          <p v-if="inserted" class="player-profile-feedback" role="status">
            已插入到光标处，草稿其余内容未改变。
          </p>

          <div v-if="profileStatus === 'empty'" class="player-profile-empty" role="status">
            <span class="player-search-state-mark" aria-hidden="true"></span>
            <p class="player-search-state-title">该玩家简介为空</p>
            <p class="player-search-state-text">osu! 返回的公开主页原文为空，没有可复制的内容。</p>
          </div>

          <div v-else class="player-profile-body">
            <p class="player-profile-stats">
              <span>
                字符数
                <strong class="player-search-number">{{ characterCount }}</strong>
              </span>
              <span>
                行数
                <strong class="player-search-number">{{ lineCount }}</strong>
              </span>
              <span class="player-profile-cache-state">
                {{ profile.cached ? '来自 Worker 缓存' : '本次从 osu! 读取' }}
              </span>
            </p>
            <PlayerProfileViewer :raw="profile.raw" />
          </div>
        </article>
      </section>
    </div>
  </section>
</template>
