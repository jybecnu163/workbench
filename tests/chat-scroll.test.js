import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { shouldFollowBottom, BOTTOM_THRESHOLD } from '../src/components/chatScroll.js'

describe('AI 消息列表滚动跟随', () => {
  const el = (scrollHeight, scrollTop, clientHeight) => ({ scrollHeight, scrollTop, clientHeight })

  it('贴底或接近底部时跟随', () => {
    assert.equal(shouldFollowBottom(el(1000, 800, 200)), true)
    assert.equal(shouldFollowBottom(el(1000, 800 - BOTTOM_THRESHOLD + 1, 200)), true)
    assert.equal(shouldFollowBottom(null), true)
  })

  it('上拉阅读历史时停止跟随', () => {
    assert.equal(shouldFollowBottom(el(1000, 500, 200)), false)
    assert.equal(shouldFollowBottom(el(1000, 800 - BOTTOM_THRESHOLD - 1, 200)), false)
  })
})
