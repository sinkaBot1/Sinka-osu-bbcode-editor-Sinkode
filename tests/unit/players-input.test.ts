import { describe, expect, it } from 'vitest'
import { normalizePlayerNameQuery, parseProfileUrl, validatePlayerId } from '../../src/players'

describe('玩家搜索输入', () => {
  it('玩家名去首尾空格并去掉开头一个 @', () => {
    expect(normalizePlayerNameQuery('  @chocomint  ')).toEqual({
      ok: true,
      value: { value: 'chocomint', searchable: true },
    })
    expect(normalizePlayerNameQuery('@a')).toEqual({
      ok: true,
      value: { value: 'a', searchable: false },
    })
    expect(normalizePlayerNameQuery('@@abc')).toEqual({
      ok: true,
      value: { value: '@abc', searchable: true },
    })
  })

  it('玩家名拒绝空值、超长、控制字符和链接式输入', () => {
    expect(normalizePlayerNameQuery('   ')).toEqual({ ok: false, reason: 'empty' })
    expect(normalizePlayerNameQuery('@')).toEqual({ ok: false, reason: 'empty' })
    expect(normalizePlayerNameQuery('a'.repeat(101))).toEqual({
      ok: false,
      reason: 'too_long',
    })
    expect(normalizePlayerNameQuery('bad\nname')).toEqual({ ok: false, reason: 'invalid' })
    expect(normalizePlayerNameQuery('a/b')).toEqual({ ok: false, reason: 'invalid' })
    expect(normalizePlayerNameQuery('https://osu.ppy.sh/users/2')).toEqual({
      ok: false,
      reason: 'invalid',
    })
  })

  it('玩家 ID 只接受 1–10 位、不以 0 开头且大于 0 的 ASCII 数字', () => {
    expect(validatePlayerId(' 124493 ')).toEqual({ ok: true, value: '124493' })
    expect(validatePlayerId('0000000001')).toEqual({ ok: false, reason: 'invalid' })
    expect(validatePlayerId('0')).toEqual({ ok: false, reason: 'invalid' })
    expect(validatePlayerId('12345678901')).toEqual({ ok: false, reason: 'too_long' })
    for (const invalid of ['', '1.5', '+1', '-1', '1 2', '0x10', '#1', '１２３']) {
      expect(validatePlayerId(invalid).ok).toBe(false)
    }
  })

  it('主页链接接受文档列出的形式', () => {
    for (const [raw, identifier, kind] of [
      ['https://osu.ppy.sh/users/124493', '124493', 'id'],
      ['https://osu.ppy.sh/users/124493/', '124493', 'id'],
      ['https://osu.ppy.sh/users/124493/osu', '124493', 'id'],
      ['https://osu.ppy.sh/users/124493/taiko/', '124493', 'id'],
      ['https://osu.ppy.sh/users/@chocomint', '@chocomint', 'username'],
      ['https://osu.ppy.sh/users/@chocomint/osu?tab=user#top', '@chocomint', 'username'],
    ] as const) {
      expect(parseProfileUrl(raw)).toEqual({ ok: true, value: { identifier, kind } })
    }
  })

  it('主页链接拒绝其他主机、协议、端口、路径与编码斜杠', () => {
    for (const raw of [
      'http://osu.ppy.sh/users/124493',
      'https://www.osu.ppy.sh/users/124493',
      'https://osu.ppy.sh:443/users/124493',
      'https://user@osu.ppy.sh/users/124493',
      'https://osu.ppy.sh/users/124493/gameplay',
      'https://osu.ppy.sh/users/124493/osu/extra',
      'https://osu.ppy.sh/profile/124493',
      'https://osu.ppy.sh/users/%31%32%34%34%39%33%2Fosu',
      'https://osu.ppy.sh/users/124493\\osu',
      'https://osu.ppy.sh/users/0123',
      'https://osu.ppy.sh/users/@',
      'https://osu.ppy.sh/users/@bad/name',
      `https://osu.ppy.sh/users/${'1'.repeat(11)}`,
    ]) {
      expect(parseProfileUrl(raw), raw).toMatchObject({ ok: false })
    }
  })

  it('主页链接限制 500 个字符并拒绝控制字符', () => {
    const long = `https://osu.ppy.sh/users/124493?${'a'.repeat(500)}`
    expect(parseProfileUrl(long)).toEqual({ ok: false, reason: 'too_long' })
    expect(parseProfileUrl('https://osu.ppy.sh/users/124493\n')).toMatchObject({
      ok: true,
    })
    expect(parseProfileUrl('https://osu.ppy.sh/users/124\u0000493')).toEqual({
      ok: false,
      reason: 'invalid',
    })
  })
})
