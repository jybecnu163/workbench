import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  LARGE_FILE_THRESHOLD,
  FILE_TREE_PAGE_SIZE,
  isLargeContent,
  pageItems
} from '../src/editor/large-file.js'
import { buildDirStatus } from '../src/components/git-status-map.js'

describe('大文件与目录分页', () => {
  it('按 1MB 阈值判定大文件', () => {
    assert.equal(isLargeContent('a'.repeat(LARGE_FILE_THRESHOLD)), false)
    assert.equal(isLargeContent('a'.repeat(LARGE_FILE_THRESHOLD + 1)), true)
    assert.equal(isLargeContent(null), false)
    assert.equal(isLargeContent(12345), false)
  })

  it('目录分页返回当前页与剩余数量', () => {
    const items = Array.from({ length: FILE_TREE_PAGE_SIZE + 5 }, (_, i) => i)
    const first = pageItems(items)
    assert.equal(first.shown.length, FILE_TREE_PAGE_SIZE)
    assert.equal(first.remaining, 5)
    const second = pageItems(items, FILE_TREE_PAGE_SIZE * 2)
    assert.equal(second.shown.length, items.length)
    assert.equal(second.remaining, 0)
  })

  it('空与非数组输入安全处理', () => {
    assert.deepEqual(pageItems(null), { shown: [], remaining: 0 })
    assert.deepEqual(pageItems([], 0), { shown: [], remaining: 0 })
  })
})

describe('buildDirStatus 目录状态聚合', () => {
  it('向上聚合各级祖先目录并按优先级取最高状态', () => {
    const status = buildDirStatus({
      'src/a/b/file.js': 'modified',
      'src/a/other.js': 'untracked',
      'docs/readme.md': 'added',
      'ignored.tmp': 'ignored'
    })
    assert.equal(status['src/a/b'], 'modified')
    assert.equal(status['src/a'], 'modified')
    assert.equal(status['src'], 'modified')
    assert.equal(status['docs'], 'added')
    assert.equal(status['ignored.tmp'], undefined)
  })

  it('空输入返回空对象', () => {
    assert.deepEqual(buildDirStatus(null), {})
    assert.deepEqual(buildDirStatus({}), {})
  })
})
