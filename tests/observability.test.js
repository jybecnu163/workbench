import { describe, it, beforeEach, after } from 'node:test'
import assert from 'node:assert/strict'
import { useToastStore, notify, initToastBridge } from '../src/store/toastStore.js'
import { setLogSink, requestLogger, logAiCall } from '../server/logger.js'

describe('统一通知中心', () => {
  beforeEach(() => {
    useToastStore.getState().clear()
    const listeners = {}
    globalThis.window = {
      addEventListener: (type, fn) => {
        ;(listeners[type] ||= []).push(fn)
      },
      removeEventListener: (type, fn) => {
        listeners[type] = (listeners[type] || []).filter(f => f !== fn)
      },
      dispatchEvent: e => (listeners[e.type] || []).forEach(fn => fn(e)),
    }
  })

  it('push/dismiss/clear 维护有上限的通知队列', () => {
    const store = useToastStore.getState()
    for (let i = 0; i < 7; i++) store.push('info', 'msg-' + i)
    assert.equal(useToastStore.getState().toasts.length, 5)
    const firstId = useToastStore.getState().toasts[0].id
    useToastStore.getState().dismiss(firstId)
    assert.equal(useToastStore.getState().toasts.length, 4)
    useToastStore.getState().clear()
    assert.equal(useToastStore.getState().toasts.length, 0)
  })

  it('notify 经 workbench:notify 事件桥接入 toastStore', () => {
    const cleanup = initToastBridge()
    notify('error', '保存失败')
    assert.equal(useToastStore.getState().toasts.length, 1)
    assert.equal(useToastStore.getState().toasts[0].type, 'error')
    assert.equal(useToastStore.getState().toasts[0].message, '保存失败')
    cleanup()
  })

  it('api.js 统一错误出口推送通知，silent/409 不弹', async () => {
    const cleanup = initToastBridge()
    globalThis.sessionStorage = { getItem: () => 'test-token', setItem: () => {} }
    const { apiGet } = await import('../src/api.js')
    let status = 500
    globalThis.fetch = async () => ({
      ok: false,
      status,
      statusText: 'Error',
      json: async () => ({ error: 'boom' }),
    })
    await assert.rejects(() => apiGet('/x'), /boom/)
    assert.equal(useToastStore.getState().toasts.at(-1).message, 'boom')

    useToastStore.getState().clear()
    status = 409
    await assert.rejects(() => apiGet('/x'), /boom/)
    assert.equal(useToastStore.getState().toasts.length, 0)

    status = 500
    await assert.rejects(() => apiGet('/x', { silent: true }), /boom/)
    assert.equal(useToastStore.getState().toasts.length, 0)
    cleanup()
  })
})

describe('后端结构化日志', () => {
  let lines
  beforeEach(() => {
    lines = []
    setLogSink(line => lines.push(JSON.parse(line)))
  })
  after(() => setLogSink(line => console.log(line)))

  it('requestLogger 记录 method/path/status/durationMs', () => {
    let finish = null
    let nextCalled = false
    const res = {
      statusCode: 500,
      on: (evt, fn) => {
        if (evt === 'finish') finish = fn
      },
    }
    requestLogger({ method: 'POST', originalUrl: '/api/fs/file' }, res, () => {
      nextCalled = true
    })
    assert.equal(nextCalled, true)
    finish()
    assert.equal(lines.length, 1)
    const entry = lines[0]
    assert.equal(entry.level, 'error')
    assert.equal(entry.message, 'request')
    assert.equal(entry.method, 'POST')
    assert.equal(entry.path, '/api/fs/file')
    assert.equal(entry.status, 500)
    assert.equal(typeof entry.durationMs, 'number')
    assert.ok(entry.ts)
  })
  it('logAiCall 记录模型、耗时与工具轮次', () => {
    logAiCall({ model: 'qwen2.5:7b', durationMs: 120, toolRounds: 2, ok: true })
    assert.equal(lines[0].message, 'ai_chat')
    assert.equal(lines[0].model, 'qwen2.5:7b')
    assert.equal(lines[0].toolRounds, 2)
    assert.equal(lines[0].ok, true)
  })
})
