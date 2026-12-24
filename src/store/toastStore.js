import { create } from 'zustand'

const TOAST_TTL_MS = 4000
const MAX_TOASTS = 5
const NOTIFY_EVENT = 'workbench:notify'

let seq = 0
let bridgeInstalled = false

export const useToastStore = create((set, get) => ({
  toasts: [],
  push(type, message) {
    if (!message) return null
    const id = ++seq
    set(s => ({ toasts: [...s.toasts, { id, type, message }].slice(-MAX_TOASTS) }))
    const timer = setTimeout(() => get().dismiss(id), TOAST_TTL_MS)
    timer?.unref?.()
    return id
  },
  dismiss(id) {
    set(s => ({ toasts: s.toasts.filter(t => t.id !== id) }))
  },
  clear() {
    set({ toasts: [] })
  },
}))

/** 供非 React 模块（api.js / store）发送通知 */
export function notify(type, message) {
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent(NOTIFY_EVENT, { detail: { type, message } }))
  } else {
    useToastStore.getState().push(type, message)
  }
}

/** 监听统一通知事件并写入 toastStore；重复调用安全 */
export function initToastBridge() {
  if (bridgeInstalled || typeof window === 'undefined') return () => {}
  bridgeInstalled = true
  const handler = e => {
    useToastStore.getState().push(e.detail?.type || 'info', e.detail?.message || '')
  }
  window.addEventListener(NOTIFY_EVENT, handler)
  return () => {
    window.removeEventListener(NOTIFY_EVENT, handler)
    bridgeInstalled = false
  }
}
