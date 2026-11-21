const CONTROL_CHARS = /[\u0000-\u001f\u007f]/
const PROFILE_HOST = 'osu.ppy.sh'
const PROFILE_MODES = new Set(['osu', 'taiko', 'fruits', 'mania'])
const MAX_NAME_LENGTH = 100
const MAX_ID_LENGTH = 10
const MAX_PROFILE_URL_LENGTH = 500
const USERNAME_FORBIDDEN = /[/\\?#]/

export type PlayerSearchMode = 'name' | 'id' | 'url'

export type InputFailureReason = 'empty' | 'too_long' | 'too_short' | 'invalid'

export type InputResult<T> = { ok: true; value: T } | { ok: false; reason: InputFailureReason }

export interface NormalizedName {
  value: string
  /** 归一化后至少 2 个字符才允许向 Worker 发起搜索。 */
  searchable: boolean
}

export interface ProfileIdentifier {
  /** 交给 Worker 的 `id` 参数：数字 ID 或 `@玩家名`。 */
  identifier: string
  kind: 'id' | 'username'
}

/**
 * 玩家名归一化：去首尾空格与开头一个 `@`。
 * 只做文档约定的字符检查，不尝试拼写纠错或 URL 猜测。
 */
export function normalizePlayerNameQuery(raw: string): InputResult<NormalizedName> {
  const trimmed = raw.trim()
  const value = (trimmed.startsWith('@') ? trimmed.slice(1) : trimmed).trim()

  if (!value) return { ok: false, reason: 'empty' }
  if (value.length > MAX_NAME_LENGTH) return { ok: false, reason: 'too_long' }
  if (CONTROL_CHARS.test(value) || USERNAME_FORBIDDEN.test(value)) {
    return { ok: false, reason: 'invalid' }
  }
  if (/^https?:\/\//i.test(value)) return { ok: false, reason: 'invalid' }

  return { ok: true, value: { value, searchable: value.length >= 2 } }
}

/** 玩家 ID 模式只接受 1–10 位、不以 0 开头且大于 0 的 ASCII 数字。 */
export function validatePlayerId(raw: string): InputResult<string> {
  const value = raw.trim()
  if (!value) return { ok: false, reason: 'empty' }
  if (!/^\d+$/.test(value)) return { ok: false, reason: 'invalid' }
  if (value.length > MAX_ID_LENGTH) return { ok: false, reason: 'too_long' }
  if (value.startsWith('0')) return { ok: false, reason: 'invalid' }

  const id = Number(value)
  if (!Number.isSafeInteger(id) || id <= 0) return { ok: false, reason: 'invalid' }
  return { ok: true, value: String(id) }
}

/**
 * 解析 osu! 主页链接。
 *
 * 只使用标准 URL 解析器读取固定主机下的 `/users/` 路径；输入不会被拼成
 * 任意请求地址。拒绝 `http://`、其他主机、端口、用户信息、编码后的 `/`
 * 或反斜杠、未知模式段和异常路径。
 */
export function parseProfileUrl(raw: string): InputResult<ProfileIdentifier> {
  const value = raw.trim()
  if (!value) return { ok: false, reason: 'empty' }
  if (value.length > MAX_PROFILE_URL_LENGTH) return { ok: false, reason: 'too_long' }
  if (CONTROL_CHARS.test(value) || value.includes('\\')) return { ok: false, reason: 'invalid' }
  if (!/^https:\/\//i.test(value)) return { ok: false, reason: 'invalid' }

  let url: URL
  try {
    url = new URL(value)
  } catch {
    return { ok: false, reason: 'invalid' }
  }

  if (
    url.protocol !== 'https:' ||
    url.hostname !== PROFILE_HOST ||
    url.port !== '' ||
    url.username !== '' ||
    url.password !== ''
  ) {
    return { ok: false, reason: 'invalid' }
  }
  // URL 解析器会把 https 的默认端口 443 折叠掉，因此再检查原始 authority。
  const authority = value.replace(/^https:\/\//i, '').split(/[/?#]/, 1)[0] ?? ''
  if (authority.includes(':')) return { ok: false, reason: 'invalid' }
  if (/%2f|%5c/i.test(url.pathname)) return { ok: false, reason: 'invalid' }

  const segments = url.pathname.split('/').filter(Boolean)
  if (segments.length < 2 || segments.length > 3 || segments[0] !== 'users') {
    return { ok: false, reason: 'invalid' }
  }

  let segment: string
  try {
    segment = decodeURIComponent(segments[1])
  } catch {
    return { ok: false, reason: 'invalid' }
  }

  if (segments.length === 3) {
    let mode: string
    try {
      mode = decodeURIComponent(segments[2]).toLowerCase()
    } catch {
      return { ok: false, reason: 'invalid' }
    }
    if (!PROFILE_MODES.has(mode)) return { ok: false, reason: 'invalid' }
  }

  if (segment.startsWith('@')) {
    const username = segment.slice(1).trim()
    if (
      !username ||
      username.length > MAX_NAME_LENGTH ||
      CONTROL_CHARS.test(username) ||
      USERNAME_FORBIDDEN.test(username)
    ) {
      return { ok: false, reason: 'invalid' }
    }
    return { ok: true, value: { identifier: `@${username}`, kind: 'username' } }
  }

  const id = validatePlayerId(segment)
  if (!id.ok) return id
  return { ok: true, value: { identifier: id.value, kind: 'id' } }
}

export const playerInputLimits = {
  name: MAX_NAME_LENGTH,
  id: MAX_ID_LENGTH,
  profileUrl: MAX_PROFILE_URL_LENGTH,
} as const
