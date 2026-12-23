import { describe, it, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { markAiWrite, consumeAiWrite, clearAiWrites } from '../server/ai/write-source.js'

describe('AI 写盘来源标记', () => {
  beforeEach(() => clearAiWrites())

  it('标记后消费返回 true，且仅消费一次', () => {
    markAiWrite('r1', 'src/a.js')
    assert.equal(consumeAiWrite('r1', 'src/a.js'), true)
    assert.equal(consumeAiWrite('r1', 'src/a.js'), false)
  })

  it('区分不同根目录与路径', () => {
    markAiWrite('r1', 'src/a.js')
    assert.equal(consumeAiWrite('r2', 'src/a.js'), false)
    assert.equal(consumeAiWrite('r1', 'src/b.js'), false)
    assert.equal(consumeAiWrite('r1', 'src/a.js'), true)
  })

  it('超出时间窗口视为外部修改', () => {
    markAiWrite('r1', 'src/a.js')
    assert.equal(consumeAiWrite('r1', 'src/a.js', -1), false)
  })

  it('未标记的写盘返回 false', () => {
    assert.equal(consumeAiWrite('r1', 'src/never.js'), false)
  })
})
