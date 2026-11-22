import { describe, expect, it } from 'vitest'
import {
  getCountryFlagClass,
  getCountryFlagLabel,
  getCountryName,
  normalizeCountryCode,
} from '../../src/players'

describe('国家/地区名称', () => {
  it('使用内置中文名称', () => {
    expect(getCountryName('CN')).toBe('中国')
    expect(getCountryName('US')).toBe('美国')
    expect(getCountryName('us')).toBe('美国')
    expect(getCountryName('  us  ')).toBe('美国')
  })

  it('按产品规则覆盖 HK、MO、TW', () => {
    expect(getCountryName('HK')).toBe('中国香港')
    expect(getCountryName('MO')).toBe('中国澳门')
    expect(getCountryName('TW')).toBe('中国台湾')
  })

  it('兼容 MAC 和 UK 别名', () => {
    expect(normalizeCountryCode('MAC')).toBe('MO')
    expect(normalizeCountryCode('mac')).toBe('MO')
    expect(getCountryName('MAC')).toBe('中国澳门')
    expect(normalizeCountryCode('UK')).toBe('GB')
    expect(getCountryName('UK')).toBe('英国')
  })

  it('归一化不折叠地区代码', () => {
    expect(normalizeCountryCode('TW')).toBe('TW')
    expect(normalizeCountryCode('HK')).toBe('HK')
    expect(normalizeCountryCode('MO')).toBe('MO')
  })

  it('空值和非法代码安全回退', () => {
    expect(getCountryName(null)).toBeNull()
    expect(getCountryName(undefined)).toBeNull()
    expect(getCountryName('')).toBeNull()
    expect(getCountryName('   ')).toBeNull()
    expect(getCountryName('U1')).toBeNull()
    expect(getCountryName('US1')).toBeNull()
    expect(getCountryName('USA')).toBe('USA')
    expect(getCountryName('AA')).toBe('AA')
    expect(getCountryName('ZZ')).toBe('未知地区')
  })

  it('只为两位代码返回 flag-icons 类名', () => {
    expect(getCountryFlagClass('US')).toBe('fi fi-us')
    expect(getCountryFlagClass('MAC')).toBe('fi fi-cn')
    expect(getCountryFlagClass('UK')).toBe('fi fi-gb')
    expect(getCountryFlagClass('USA')).toBeNull()
    expect(getCountryFlagClass('AA')).toBeNull()
    expect(getCountryFlagClass('XX')).toBeNull()
    expect(getCountryFlagClass('XK')).toBe('fi fi-xk')
    expect(getCountryFlagClass(null)).toBeNull()
    expect(getCountryFlagClass('U1')).toBeNull()
  })

  it('HK、MO、TW 使用中国国旗', () => {
    expect(getCountryFlagClass('HK')).toBe('fi fi-cn')
    expect(getCountryFlagClass('MO')).toBe('fi fi-cn')
    expect(getCountryFlagClass('TW')).toBe('fi fi-cn')
    expect(getCountryFlagClass('MAC')).toBe('fi fi-cn')
  })

  it('旗帜无障碍名称与显示的旗帜一致', () => {
    expect(getCountryFlagLabel('US')).toBe('美国旗帜')
    expect(getCountryFlagLabel('CN')).toBe('中国国旗')
    expect(getCountryFlagLabel('HK')).toBe('中国国旗')
    expect(getCountryFlagLabel('MO')).toBe('中国国旗')
    expect(getCountryFlagLabel('TW')).toBe('中国国旗')
    expect(getCountryFlagLabel(null)).toBeNull()
    expect(getCountryFlagLabel('USA')).toBeNull()
  })
})
