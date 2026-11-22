import flagCountries from 'flag-icons/country.json'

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

// 三个地区统一展示中国国旗；名称文案仍按上表固定，不随旗帜改变。
const COUNTRY_FLAG_OVERRIDES: Readonly<Record<string, string>> = {
  HK: 'CN',
  MO: 'CN',
  TW: 'CN',
}

// 只给 flag-icons 包内实际存在的旗帜生成类名，避免未知代码显示成空占位。
// xx 是包内的未知旗帜占位，不属于任何国家/地区，不用于玩家国籍。
const FLAG_CODES = new Set(
  flagCountries
    .filter((country) => country.code !== 'xx')
    .map((country) => String(country.code).toUpperCase()),
)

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

/**
 * 返回 flag-icons 的展示类名。
 *
 * 只使用包内官方 4:3 资源；调用方不得再加滤镜、裁切、旋转、改色或圆角。
 * 两字母以外的代码没有对应旗帜，返回 null 由界面显示文字。
 * `HK`、`MO`、`TW` 统一返回中国国旗。
 */
export function getCountryFlagClass(value: string | null | undefined): string | null {
  const code = normalizeCountryCode(value)
  const flagCode = code ? (COUNTRY_FLAG_OVERRIDES[code] ?? code) : null
  if (!flagCode || !/^[A-Z]{2}$/.test(flagCode) || !FLAG_CODES.has(flagCode)) return null
  return `fi fi-${flagCode.toLowerCase()}`
}

/**
 * 返回旗帜的中文无障碍名称，必须与界面上实际显示的旗帜一致。
 * 不是旗帜的代码返回 null。
 */
export function getCountryFlagLabel(value: string | null | undefined): string | null {
  const code = normalizeCountryCode(value)
  if (!code || !getCountryFlagClass(code)) return null
  const flagCode = COUNTRY_FLAG_OVERRIDES[code] ?? code
  return flagCode === 'CN' ? '中国国旗' : `${getCountryName(flagCode)}旗帜`
}
