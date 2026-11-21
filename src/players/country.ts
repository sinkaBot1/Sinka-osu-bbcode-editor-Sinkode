const COUNTRY_CODE_ALIASES: Readonly<Record<string, string>> = {
  // MAC 是 ISO 3166-1 alpha-3；上游正常返回 alpha-2 的 MO。
  MAC: 'MO',
  UK: 'GB',
}

const COUNTRY_NAME_OVERRIDES: Readonly<Record<string, string>> = {
  HK: '中国香港',
  MO: '中国澳门',
  TW: '中国台湾',
}

const REGION_NAMES = createRegionNames()

function createRegionNames(): Intl.DisplayNames | null {
  try {
    return typeof Intl.DisplayNames === 'function'
      ? new Intl.DisplayNames(['zh-CN'], { type: 'region' })
      : null
  } catch {
    return null
  }
}

/**
 * 归一化上游返回的国家/地区代码。
 * 只处理大小写、首尾空格和已知别名，不在这里折叠地区名称。
 */
export function normalizeCountryCode(value: string | null | undefined): string | null {
  const code = value?.trim().toUpperCase()
  if (!code || !/^[A-Z]{2,3}$/.test(code)) return null
  return COUNTRY_CODE_ALIASES[code] ?? code
}

/**
 * 返回中文国家/地区名称。
 * 优先使用浏览器内置 CLDR 数据；三个地区按产品要求固定文案。
 */
export function getCountryName(value: string | null | undefined): string | null {
  const code = normalizeCountryCode(value)
  if (!code) return null

  const override = COUNTRY_NAME_OVERRIDES[code]
  if (override) return override

  try {
    return REGION_NAMES?.of(code) ?? code
  } catch {
    return code
  }
}
