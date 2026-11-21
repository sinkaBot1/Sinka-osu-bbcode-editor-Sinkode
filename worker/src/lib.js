export const MODES = new Set(['osu', 'taiko', 'fruits', 'mania'])

const MAX_INPUT_LENGTH = 100
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/
const URL_PREFIX = /^(?:https?:\/\/)?(?:www\.)?osu\.ppy\.sh\/users\//i
const MAX_SEARCH_PAGE = 5

export function parseIdentifier(input) {
  if (typeof input !== 'string') return invalid()

  let value = input.trim()
  if (!value || value.length > MAX_INPUT_LENGTH || CONTROL_CHARS.test(value)) {
    return invalid()
  }

  if (URL_PREFIX.test(value)) {
    const candidate = /^https?:\/\//i.test(value) ? value : `https://${value}`
    let url
    try {
      url = new URL(candidate)
    } catch {
      return invalid()
    }

    const host = url.hostname.toLowerCase()
    if (url.protocol !== 'https:' || (host !== 'osu.ppy.sh' && host !== 'www.osu.ppy.sh')) {
      return invalid()
    }

    const segments = url.pathname.split('/').filter(Boolean)
    if (segments.length < 2 || segments[0] !== 'users') return invalid()

    try {
      value = decodeURIComponent(segments[1])
    } catch {
      return invalid()
    }
  }

  if (value.startsWith('@')) value = value.slice(1)
  value = value.trim()

  if (!value || value.length > MAX_INPUT_LENGTH || CONTROL_CHARS.test(value)) {
    return invalid()
  }
  if (/[/\\?#]/.test(value)) return invalid()
  if (value === '.' || value === '..') return invalid()

  if (/^\d+$/.test(value)) {
    if (value.length > 12) return invalid()
    return { ok: true, identifier: value, kind: 'id' }
  }

  return { ok: true, identifier: value, kind: 'username' }
}

export function parseSearchQuery(input) {
  if (typeof input !== 'string') return invalid()

  let value = input.trim()
  if (!value || value.length > MAX_INPUT_LENGTH || CONTROL_CHARS.test(value)) {
    return invalid()
  }
  if (/^https?:\/\//i.test(value) || URL_PREFIX.test(value)) return invalid()

  if (value.startsWith('@')) value = value.slice(1).trim()
  if (!value || value.length > MAX_INPUT_LENGTH || CONTROL_CHARS.test(value)) {
    return invalid()
  }
  if (/[/\\?#]/.test(value)) return invalid()
  if (value === '.' || value === '..') return invalid()

  return { ok: true, query: value }
}

export function parseSearchPage(input) {
  if (input === null || input === undefined || input === '') {
    return { ok: true, page: 1 }
  }
  if (typeof input !== 'string' || !/^\d+$/.test(input)) return invalid()

  const page = Number(input)
  if (!Number.isSafeInteger(page) || page < 1 || page > MAX_SEARCH_PAGE) {
    return invalid()
  }

  return { ok: true, page }
}

function invalid() {
  return { ok: false, error: 'invalid_input' }
}
