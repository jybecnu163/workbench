import { create } from 'zustand'

const THEME_KEY = 'workbench.theme'

/** 读取持久化的主题偏好，默认深色 */
export function getInitialTheme() {
  try {
    const saved = localStorage.getItem(THEME_KEY)
    if (saved === 'light' || saved === 'dark') return saved
  } catch {}
  return 'dark'
}

export const useThemeStore = create((set, get) => ({
  theme: getInitialTheme(),
  setTheme(theme) {
    const next = theme === 'light' ? 'light' : 'dark'
    try {
      localStorage.setItem(THEME_KEY, next)
    } catch {}
    if (typeof document !== 'undefined') document.documentElement.dataset.theme = next
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('workbench:theme-change', { detail: { theme: next } }))
    }
    set({ theme: next })
  },
  toggle() {
    get().setTheme(get().theme === 'dark' ? 'light' : 'dark')
  },
}))
