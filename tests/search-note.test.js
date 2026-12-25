import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { buildSearchNote } from '../server/ai/prompts.js'
import { collectSearchHits, MAX_REFERENCE_HITS } from '../src/store/searchStore.js'

describe('@search 搜索命中上下文', () => {
  const roots = [{ id: 'r1', name: 'proj', includeInAI: true }]

  it('collectSearchHits 展平文件分组并限制条数', () => {
    const results = {
      files: [
        {
          rootId: 'r1',
          path: 'a.js',
          matches: [
            { line: 1, text: 'foo' },
            { line: 3, text: 'foo2' },
          ],
        },
        { rootId: 'r1', path: 'b.js', matches: [{ line: 7, text: 'foo3' }] },
      ],
    }
    const hits = collectSearchHits(results)
    assert.equal(hits.length, 3)
    assert.deepEqual(hits[0], { path: 'a.js', rootId: 'r1', line: 1, text: 'foo' })
    const many = {
      files: [{ rootId: 'r1', path: 'a.js', matches: Array.from({ length: 100 }, () => ({ line: 1, text: 'x' })) }],
    }
    assert.equal(collectSearchHits(many).length, MAX_REFERENCE_HITS)
  })

  it('buildSearchNote 生成带行号的命中摘要', () => {
    const note = buildSearchNote(
      { searchHits: { query: 'foo', hits: [{ path: 'a.js', rootId: 'r1', line: 12, text: 'const foo = 1' }] } },
      roots
    )
    assert.match(note, /【搜索命中】"foo"/)
    assert.match(note, /a\.js:12: const foo = 1/)
  })

  it('过滤未授权根目录与空命中', () => {
    assert.equal(
      buildSearchNote(
        { searchHits: { query: 'foo', hits: [{ path: 'a.js', rootId: 'other', line: 1, text: 'x' }] } },
        roots
      ),
      ''
    )
    assert.equal(buildSearchNote({}, roots), '')
  })
})
