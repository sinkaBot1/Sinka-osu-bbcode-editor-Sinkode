import assert from 'node:assert/strict'
import test from 'node:test'

import { parseIdentifier, parseSearchPage, parseSearchQuery } from '../src/lib.js'

test('accepts a numeric id', () => {
  assert.deepEqual(parseIdentifier('124493'), {
    ok: true,
    identifier: '124493',
    kind: 'id',
  })
})

test('accepts a username', () => {
  assert.deepEqual(parseIdentifier('chocomint'), {
    ok: true,
    identifier: 'chocomint',
    kind: 'username',
  })
})

test('accepts an @username', () => {
  assert.deepEqual(parseIdentifier('@chocomint'), {
    ok: true,
    identifier: 'chocomint',
    kind: 'username',
  })
})

test('accepts a profile URL with mode and query', () => {
  assert.deepEqual(parseIdentifier('https://osu.ppy.sh/users/@chocomint/osu?tab=me'), {
    ok: true,
    identifier: 'chocomint',
    kind: 'username',
  })
})

test('accepts a scheme-less profile URL', () => {
  assert.deepEqual(parseIdentifier('osu.ppy.sh/users/124493'), {
    ok: true,
    identifier: '124493',
    kind: 'id',
  })
})

test('rejects an http profile URL', () => {
  assert.equal(parseIdentifier('http://osu.ppy.sh/users/124493').ok, false)
})

test('rejects a foreign host', () => {
  assert.equal(parseIdentifier('https://evil.example/users/124493').ok, false)
})

test('rejects path traversal', () => {
  assert.equal(parseIdentifier('.'.repeat(2)).ok, false)
  assert.equal(parseIdentifier('https://osu.ppy.sh/users/%2e%2e').ok, false)
  assert.equal(parseIdentifier('https://osu.ppy.sh/users/2%2F..%2Fapi').ok, false)
})

test('rejects control characters', () => {
  assert.equal(parseIdentifier('choco\u0000mint').ok, false)
})

test('rejects empty input', () => {
  assert.equal(parseIdentifier('').ok, false)
  assert.equal(parseIdentifier('   ').ok, false)
})

test('accepts a search query and strips a leading @', () => {
  assert.deepEqual(parseSearchQuery('  @chocomin  '), {
    ok: true,
    query: 'chocomin',
  })
})

test('accepts a search query with spaces and unicode', () => {
  assert.deepEqual(parseSearchQuery('choco mint'), {
    ok: true,
    query: 'choco mint',
  })
  assert.deepEqual(parseSearchQuery('ちょこみんと'), {
    ok: true,
    query: 'ちょこみんと',
  })
})

test('rejects invalid search queries', () => {
  for (const value of [
    '',
    '   ',
    '@',
    'https://osu.ppy.sh/users/2',
    'http://example.com',
    'osu.ppy.sh/users/2',
    'choco/mint',
    'choco?mint',
    'choco#mint',
    'choco\u0000mint',
    'a'.repeat(101),
  ]) {
    assert.equal(parseSearchQuery(value).ok, false, value)
  }
})

test('defaults search page to 1', () => {
  assert.deepEqual(parseSearchPage(null), { ok: true, page: 1 })
  assert.deepEqual(parseSearchPage(undefined), { ok: true, page: 1 })
  assert.deepEqual(parseSearchPage(''), { ok: true, page: 1 })
})

test('accepts search pages 1 through 5', () => {
  for (let page = 1; page <= 5; page += 1) {
    assert.deepEqual(parseSearchPage(String(page)), { ok: true, page })
  }
})

test('rejects invalid search pages', () => {
  for (const value of ['0', '6', '-1', '1.0', '1abc', ' 1 ', '999999999999999999999']) {
    assert.equal(parseSearchPage(value).ok, false, value)
  }
})
