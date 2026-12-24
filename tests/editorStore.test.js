import { describe, it, beforeEach } from 'node:test'
import assert from 'node:assert/strict'

const storage = new Map()
globalThis.localStorage = {
  getItem: (k) => (storage.has(k) ? storage.get(k) : null),
  setItem: (k, v) => storage.set(k, String(v)),
  removeItem: (k) => storage.delete(k)
}
globalThis.sessionStorage = {
  getItem: () => 'test-token',
  setItem: () => {}
}
globalThis.window = {
  addEventListener: () => {},
  dispatchEvent: () => {}
}

let disk = {}
function jsonResponse(data, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => data
  }
}

globalThis.fetch = async (url, options = {}) => {
  if (url === '/api/health') return jsonResponse({ token: 'test-token' })
  if (url.startsWith('/api/fs/file') && (!options.method || options.method === 'GET')) {
    const u = new URL(url, 'http://localhost')
    const key = u.searchParams.get('rootId') + ':' + u.searchParams.get('path')
    if (!(key in disk)) return jsonResponse({ error: 'Not found' }, 400)
    return jsonResponse({ content: disk[key] })
  }
  if (url === '/api/fs/file' && options.method === 'PUT') {
    const body = JSON.parse(options.body)
    const key = body.rootId + ':' + body.path
    const current = key in disk ? disk[key] : ''
    if (body.expectedContent !== undefined && body.expectedContent !== current) {
      return jsonResponse(
        { code: 'FILE_CONFLICT', diskContent: current, error: 'conflict' },
        409
      )
    }
    disk[key] = body.content
    return jsonResponse({ ok: true })
  }
  throw new Error('Unexpected fetch: ' + url)
}

const { useEditorStore } = await import('../src/store/editorStore.js')

const ROOT = 'r1'
const PATH = 'a.txt'
const KEY = ROOT + ':' + PATH
const tabOf = () => useEditorStore.getState().tabs.find((t) => t.key === KEY)

beforeEach(() => {
  storage.clear()
  disk = { [KEY]: 'v1' }
  useEditorStore.setState({ tabs: [], activeKey: null, pendingJump: null })
})

describe('editorStore 冲突状态机', () => {
  it('自身保存触发的 file-change 不产生冲突', async () => {
    await useEditorStore.getState().openFile(ROOT, PATH)
    useEditorStore.getState().updateContent(KEY, 'v2')
    const saved = await useEditorStore.getState().save(KEY)
    assert.equal(saved.ok, true)
    const res = await useEditorStore.getState().handleExternalChange(ROOT, PATH)
    assert.equal(res.action, 'unchanged')
    assert.equal(tabOf().dirty, false)
    assert.equal(tabOf().conflict, null)
    assert.equal(tabOf().diskContent, 'v2')
  })

  it('无本地更改时外部修改自动重载', async () => {
    await useEditorStore.getState().openFile(ROOT, PATH)
    disk[KEY] = 'remote'
    const res = await useEditorStore.getState().handleExternalChange(ROOT, PATH)
    assert.equal(res.action, 'reloaded')
    assert.equal(tabOf().content, 'remote')
    assert.equal(tabOf().reloadVersion, 1)
    assert.equal(tabOf().conflict, null)
  })

  it('有未保存更改时外部修改标记冲突', async () => {
    await useEditorStore.getState().openFile(ROOT, PATH)
    useEditorStore.getState().updateContent(KEY, 'local')
    disk[KEY] = 'remote'
    const res = await useEditorStore.getState().handleExternalChange(ROOT, PATH)
    assert.equal(res.action, 'conflict')
    assert.equal(tabOf().conflict.diskContent, 'remote')
    assert.equal(tabOf().content, 'local')
  })

  it('冲突解决 use-disk 放弃本地修改', async () => {
    await useEditorStore.getState().openFile(ROOT, PATH)
    useEditorStore.getState().updateContent(KEY, 'local')
    disk[KEY] = 'remote'
    await useEditorStore.getState().handleExternalChange(ROOT, PATH)
    const res = await useEditorStore.getState().resolveConflict(KEY, 'use-disk')
    assert.equal(res.ok, true)
    assert.equal(tabOf().content, 'remote')
    assert.equal(tabOf().conflict, null)
    assert.equal(tabOf().dirty, false)
  })

  it('冲突解决 keep-local 覆盖磁盘', async () => {
    await useEditorStore.getState().openFile(ROOT, PATH)
    useEditorStore.getState().updateContent(KEY, 'local')
    disk[KEY] = 'remote'
    await useEditorStore.getState().handleExternalChange(ROOT, PATH)
    const res = await useEditorStore.getState().resolveConflict(KEY, 'keep-local')
    assert.equal(res.ok, true)
    assert.equal(disk[KEY], 'local')
    assert.equal(tabOf().conflict, null)
    assert.equal(tabOf().dirty, false)
  })

  it('保存时 409 冲突不覆盖磁盘并记录冲突', async () => {
    await useEditorStore.getState().openFile(ROOT, PATH)
    useEditorStore.getState().updateContent(KEY, 'local')
    disk[KEY] = 'remote'
    const res = await useEditorStore.getState().save(KEY)
    assert.equal(res.ok, false)
    assert.equal(res.conflict, true)
    assert.equal(res.diskContent, 'remote')
    assert.equal(disk[KEY], 'remote')
    assert.equal(tabOf().conflict.diskContent, 'remote')
  })
})
