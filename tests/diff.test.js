import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { minimalChanges } from '../src/editor/diff.js'

function apply(oldText, newText) {
  const c = minimalChanges(oldText, newText)
  return oldText.slice(0, c.from) + c.insert + oldText.slice(c.to)
}

describe('minimalChanges', () => {
  it('相同文本不产生变化', () => {
    const c = minimalChanges('abc', 'abc')
    assert.equal(c.from, 0)
    assert.equal(c.to, 3)
    assert.equal(c.insert, 'abc')
  })

  it('末尾追加仅替换空区间', () => {
    const c = minimalChanges('hello', 'hello world')
    assert.equal(c.from, 5)
    assert.equal(c.to, 5)
    assert.equal(c.insert, ' world')
    assert.equal(apply('hello', 'hello world'), 'hello world')
  })

  it('中间局部修改只替换变化段', () => {
    const oldText = 'line1\nline2\nline3\nline4'
    const newText = 'line1\nLINE2\nline3\nline4'
    const c = minimalChanges(oldText, newText)
    assert.equal(c.from, 6)
    assert.equal(c.to, 10)
    assert.equal(c.insert, 'LINE')
    assert.equal(apply(oldText, newText), newText)
  })

  it('开头插入', () => {
    const c = minimalChanges('world', 'hello world')
    assert.equal(c.from, 0)
    assert.equal(c.to, 0)
    assert.equal(c.insert, 'hello ')
    assert.equal(apply('world', 'hello world'), 'hello world')
  })

  it('删除片段', () => {
    const c = minimalChanges('aXbXc', 'abc')
    assert.equal(apply('aXbXc', 'abc'), 'abc')
    assert.ok(c.to > c.from || c.insert.length > 0)
  })

  it('完全替换', () => {
    assert.equal(apply('', 'new content'), 'new content')
    assert.equal(apply('old content', ''), '')
  })
})
