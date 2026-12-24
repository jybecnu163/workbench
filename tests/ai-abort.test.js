import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { streamOnce, AbortError } from '../server/ai/ollama.js'

const originalFetch = globalThis.fetch

function makeOllamaStream(lines, onPull) {
  const encoder = new TextEncoder()
  let i = 0
  return new ReadableStream({
    pull(controller) {
      if (i >= lines.length) return controller.close()
      controller.enqueue(encoder.encode(lines[i++] + '\n'))
      onPull?.(i)
    },
  })
}

after(() => {
  globalThis.fetch = originalFetch
})

describe('Ollama 流中止与超时', () => {
  it('中止回调为真时不发起请求并抛 AbortError', async () => {
    let called = false
    globalThis.fetch = async () => {
      called = true
      throw new Error('should not fetch')
    }
    const sent = []
    await assert.rejects(
      () =>
        streamOnce(
          [],
          'm',
          e => sent.push(e),
          () => true
        ),
      err => err instanceof AbortError
    )
    assert.equal(called, false)
    assert.equal(sent.length, 0)
  })

  it('读取过程中止时保留已发送内容并停止后续 token', async () => {
    let aborted = false
    const lines = [
      JSON.stringify({ message: { content: 'hi' }, done: false }),
      JSON.stringify({ message: { content: 'there' }, done: false }),
      JSON.stringify({ message: { content: '' }, done: true }),
    ]
    globalThis.fetch = async () => ({
      ok: true,
      body: makeOllamaStream(lines),
    })
    const sent = []
    await assert.rejects(
      () =>
        streamOnce(
          [],
          'm',
          (event, payload) => {
            sent.push({ event, ...payload })
            if (sent.length === 1) aborted = true
          },
          () => aborted
        ),
      err => err instanceof AbortError
    )
    assert.equal(sent.length, 1)
    assert.equal(sent[0].event, 'token')
    assert.equal(sent[0].text, 'hi')
  })

  it('Ollama 请求超时转换为 AbortError', async () => {
    globalThis.fetch = async () => {
      const err = new Error('timeout')
      err.name = 'TimeoutError'
      throw err
    }
    await assert.rejects(
      () => streamOnce([], 'm', () => {}),
      err => err instanceof AbortError
    )
  })
})

describe('aiStore.stop 中止前端流', () => {
  const storage = new Map()
  before(() => {
    globalThis.localStorage = {
      getItem: k => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: k => storage.delete(k),
    }
    globalThis.sessionStorage = { getItem: () => 'test-token', setItem: () => {} }
    globalThis.window = {
      addEventListener: () => {},
      dispatchEvent: () => {},
    }
    globalThis.fetch = async (_url, options) => {
      const signal = options?.signal
      return {
        ok: true,
        status: 200,
        body: new ReadableStream({
          start(controller) {
            if (!signal) return
            signal.addEventListener('abort', () => {
              controller.error(Object.assign(new Error('aborted'), { name: 'AbortError' }))
            })
          },
        }),
      }
    }
  })

  it('调用 stop 后 streaming 复位并提示已停止生成', async () => {
    const { useAIStore } = await import('../src/store/aiStore.js')
    const pending = useAIStore.getState().send('hello', {})
    assert.equal(useAIStore.getState().streaming, true)
    useAIStore.getState().stop()
    await pending
    assert.equal(useAIStore.getState().streaming, false)
    assert.equal(useAIStore.getState().status, '已停止生成')
  })
})
