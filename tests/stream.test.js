import { describe, it, before } from 'node:test'
import assert from 'node:assert/strict'

const store = new Map()
globalThis.localStorage = {
  getItem: k => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: k => store.delete(k),
  clear: () => store.clear(),
}
globalThis.sessionStorage = globalThis.localStorage

// 最小 EventSource stub，支持手动触发 onopen
class FakeEventSource {
  constructor(url) {
    this.url = url
    this.listeners = {}
    FakeEventSource.last = this
  }
  addEventListener(name, fn) {
    this.listeners[name] = fn
  }
  close() {}
  emitOpen() {
    this.onopen && this.onopen()
  }
  emit(name, data) {
    this.listeners[name] && this.listeners[name]({ data: JSON.stringify(data) })
  }
}
globalThis.EventSource = FakeEventSource

const { subscribeEvents, streamChat } = await import('../src/api.js')

function makeSseStream(chunks) {
  const encoder = new TextEncoder()
  let i = 0
  return {
    ok: true,
    body: {
      getReader: () => ({
        read: async () => {
          if (i >= chunks.length) return { done: true }
          return { done: false, value: encoder.encode(chunks[i++]) }
        },
      }),
    },
  }
}

describe('SSE 重连与 streamChat 中断提示', () => {
  before(() => {
    sessionStorage.setItem('workbench.auth.token', 'test-token')
  })

  it('EventSource 首次 onopen 不触发 onReconnect，重连时触发', () => {
    let reconnects = 0
    let opens = 0
    const es = subscribeEvents(
      {},
      {
        onOpen: () => opens++,
        onReconnect: () => reconnects++,
      }
    )
    es.emitOpen()
    assert.equal(opens, 1)
    assert.equal(reconnects, 0)
    es.emitOpen()
    assert.equal(opens, 2)
    assert.equal(reconnects, 1)
    assert.ok(es.url.includes('token='))
  })

  it('正常收到 done 不报中断', async () => {
    globalThis.fetch = async () => makeSseStream(['event: token\ndata: {"text":"hi"}\n\n', 'event: done\ndata: {}\n\n'])
    const errors = []
    let done = false
    await streamChat(
      { messages: [] },
      {
        onDone: () => (done = true),
        onError: e => errors.push(e.message),
      }
    )
    assert.equal(done, true)
    assert.equal(errors.length, 0)
  })

  it('streamChat 分发 open_file 事件', async () => {
    const payload = { mode: 'open', rootId: 'r1', path: 'src/chatScroll.js' }
    const choose = { mode: 'choose', files: [{ rootId: 'r1', path: 'src/chat.js', name: 'chat.js' }] }
    globalThis.fetch = async () =>
      makeSseStream([
        'event: open_file\ndata: ' + JSON.stringify(payload) + '\n\n',
        'event: open_file\ndata: ' + JSON.stringify(choose) + '\n\n',
        'event: done\ndata: {}\n\n',
      ])
    const opened = []
    await streamChat({ messages: [] }, { onOpenFile: info => opened.push(info) })
    assert.deepEqual(opened, [payload, choose])
  })

  it('流在 done 前结束触发“生成中断，可重试”', async () => {
    globalThis.fetch = async () => makeSseStream(['event: token\ndata: {"text":"partial"}\n\n'])
    const errors = []
    await streamChat(
      { messages: [] },
      {
        onError: e => errors.push(e.message),
      }
    )
    assert.deepEqual(errors, ['生成中断，可重试'])
  })

  it('读取抛异常触发“生成中断，可重试”', async () => {
    globalThis.fetch = async () => ({
      ok: true,
      body: {
        getReader: () => ({
          read: async () => {
            throw new Error('network dropped')
          },
        }),
      },
    })
    const errors = []
    await streamChat(
      { messages: [] },
      {
        onError: e => errors.push(e.message),
      }
    )
    assert.deepEqual(errors, ['生成中断，可重试'])
  })
})
