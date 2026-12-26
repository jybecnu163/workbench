import { describe, it, before } from 'node:test'
import assert from 'node:assert/strict'
import {
  messageAnchor,
  buildHistoryPrompts,
  matchHistoryPrompt,
  filterHistoryPrompts,
  formatHistoryTime,
} from '../src/components/chatHistory.js'

describe('AI 历史提问提取与过滤', () => {
  const messages = [
    { id: 'u_1', role: 'user', content: '解释一下 src/api.js', ts: 1700000000000 },
    { role: 'assistant', content: '这是 API 客户端' },
    { id: 'u_2', role: 'user', content: '帮我修复 chatScroll.js 的滚动问题\n', ts: 1700000060000 },
    { role: 'tool', content: '调用工具 · read_file' },
    { role: 'user', content: '   ' },
    { id: 'u_3', role: 'user', content: '打开 README.md', ts: 1700000120000 },
  ]

  it('messageAnchor 兼容旧历史中无 id 的消息', () => {
    assert.equal(messageAnchor({ id: 'u_9' }, 3), 'u_9')
    assert.equal(messageAnchor({ role: 'user' }, 5), 'u_5')
  })

  it('buildHistoryPrompts 仅提取用户提问，最新在前并生成预览', () => {
    const list = buildHistoryPrompts(messages)
    assert.deepEqual(
      list.map(p => p.id),
      ['u_3', 'u_2', 'u_1']
    )
    assert.equal(list[0].index, 5)
    assert.equal(list[1].preview, '帮我修复 chatScroll.js 的滚动问题')
    assert.equal(list[1].content, '帮我修复 chatScroll.js 的滚动问题')
    assert.equal(list[1].ts, 1700000060000)
    assert.equal(buildHistoryPrompts(messages, 2).length, 2)
    assert.deepEqual(buildHistoryPrompts(null), [])
  })

  it('filterHistoryPrompts 子串优先、支持子序列模糊匹配', () => {
    const list = buildHistoryPrompts(messages)
    assert.equal(matchHistoryPrompt(list[0], 'README'), true)
    assert.equal(matchHistoryPrompt(list[0], 'rdm'), true)
    assert.equal(matchHistoryPrompt(list[0], 'zzz'), false)
    const hits = filterHistoryPrompts(list, 'chatScroll')
    assert.equal(hits.length, 1)
    assert.equal(hits[0].id, 'u_2')
    assert.equal(filterHistoryPrompts(list, '').length, 3)
  })

  it('formatHistoryTime 当天显示时分，跨天显示月/日', () => {
    const now = new Date()
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 9, 5).getTime()
    const other = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 2, 9, 5).getTime()
    assert.equal(formatHistoryTime(today), '09:05')
    assert.match(formatHistoryTime(other), /^\d+\/\d+ 09:05$/)
    assert.equal(formatHistoryTime(0), '')
  })
})

describe('aiStore.jumpToMessage 跳转锚点', () => {
  const storage = new Map()
  before(() => {
    globalThis.localStorage = {
      getItem: k => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: k => storage.delete(k),
    }
    globalThis.window = { addEventListener: () => {}, dispatchEvent: () => {} }
    storage.set(
      'workbench.ai.messages',
      JSON.stringify([
        { role: 'user', content: '旧提问' },
        { role: 'assistant', content: '旧回答' },
      ])
    )
  })

  it('恢复历史时补齐用户消息 id，跳转切回对话并递增 focusSeq', async () => {
    const { useAIStore } = await import('../src/store/aiStore.js')
    const state = useAIStore.getState()
    assert.equal(state.messages[0].id, 'u_0')
    state.setPanelTab('history')
    state.jumpToMessage('u_0')
    const next = useAIStore.getState()
    assert.equal(next.panelTab, 'chat')
    assert.equal(next.focusMessageId, 'u_0')
    assert.equal(next.focusSeq, 1)
    next.jumpToMessage('u_0')
    assert.equal(useAIStore.getState().focusSeq, 2)
    next.clearMessages()
    assert.equal(useAIStore.getState().focusMessageId, '')
  })
})
