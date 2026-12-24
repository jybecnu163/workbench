import { describe, it, beforeEach } from 'node:test'
import assert from 'node:assert/strict'

const storage = new Map()
let events = []
globalThis.localStorage = {
  getItem: k => (storage.has(k) ? storage.get(k) : null),
  setItem: (k, v) => storage.set(k, String(v)),
  removeItem: k => storage.delete(k),
}
globalThis.document = { documentElement: { dataset: {} } }
globalThis.window = {
  dispatchEvent: e => events.push(e.detail),
}

const { useThemeStore, getInitialTheme } = await import('../src/store/themeStore.js')

beforeEach(() => {
  storage.clear()
  events = []
  document.documentElement.dataset.theme = 'dark'
  useThemeStore.setState({ theme: 'dark' })
})

describe('主题切换与持久化', () => {
  it('默认深色，切换后同步 DOM、localStorage 与事件', () => {
    assert.equal(getInitialTheme(), 'dark')
    useThemeStore.getState().toggle()
    assert.equal(useThemeStore.getState().theme, 'light')
    assert.equal(storage.get('workbench.theme'), 'light')
    assert.equal(document.documentElement.dataset.theme, 'light')
    assert.equal(events[0].theme, 'light')
    assert.equal(getInitialTheme(), 'light')
    useThemeStore.getState().toggle()
    assert.equal(useThemeStore.getState().theme, 'dark')
    assert.equal(document.documentElement.dataset.theme, 'dark')
  })

  it('setTheme 归一化非法值', () => {
    useThemeStore.getState().setTheme('other')
    assert.equal(useThemeStore.getState().theme, 'dark')
  })
})
