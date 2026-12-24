import { describe, it, before } from 'node:test'
import assert from 'node:assert/strict'

// Node 环境无 localStorage，注入最小 stub 以供 store 模块加载
const store = new Map()
globalThis.localStorage = {
  getItem: k => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: k => store.delete(k),
  clear: () => store.clear(),
}

const { serializeEditor, useEditorStore } = await import('../src/store/editorStore.js')
const { trimMessages } = await import('../src/store/aiStore.js')

describe('editorStore 轻量化持久化', () => {
  before(() => {
    store.clear()
  })

  it('序列化结果只含元数据，不含 content/diskContent/conflict', () => {
    useEditorStore.setState({
      tabs: [
        {
          key: 'r:a.js',
          rootId: 'r',
          path: 'a.js',
          name: 'a.js',
          content: 'very large file content ...',
          diskContent: 'very large file content ...',
          dirty: true,
          isImage: false,
          language: 'javascript',
          reloadVersion: 3,
          conflict: { diskContent: 'other' },
          hydrated: true,
        },
      ],
      activeKey: 'r:a.js',
    })
    const raw = JSON.parse(serializeEditor())
    assert.equal(raw.tabs.length, 1)
    assert.equal(raw.tabs[0].key, 'r:a.js')
    assert.equal(raw.activeKey, 'r:a.js')
    assert.equal('content' in raw.tabs[0], false)
    assert.equal('diskContent' in raw.tabs[0], false)
    assert.equal('conflict' in raw.tabs[0], false)
    assert.ok(!raw.tabs[0].content)
  })
})

describe('aiStore 对话历史裁剪', () => {
  it('不超过 60 条', () => {
    const messages = Array.from({ length: 100 }, (_, i) => ({
      role: 'user',
      content: 'msg' + i,
    }))
    const trimmed = trimMessages(messages)
    assert.equal(trimmed.length, 60)
    assert.equal(trimmed[0].content, 'msg40')
    assert.equal(trimmed[59].content, 'msg99')
  })

  it('总字符超出 500KB 时从旧消息裁剪', () => {
    const messages = Array.from({ length: 20 }, (_, i) => ({
      role: 'assistant',
      content: 'x'.repeat(40 * 1024) + i,
    }))
    const trimmed = trimMessages(messages)
    const total = trimmed.reduce((s, m) => s + m.content.length, 0)
    assert.ok(total <= 500 * 1024)
    assert.ok(trimmed.length < 20)
    assert.equal(trimmed[trimmed.length - 1].content, 'x'.repeat(40 * 1024) + 19)
  })
})
