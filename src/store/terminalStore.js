import { create } from 'zustand'

/** 终端会话元信息，供 `@terminal` 引用与命令面板读取 */
export const useTerminalStore = create(set => ({
  sessions: [],
  cwds: {},
  setSessions(sessions) {
    set({ sessions })
  },
  setCwd(id, cwd) {
    set(s => ({ cwds: { ...s.cwds, [id]: cwd } }))
  },
  removeSession(id) {
    set(s => {
      const cwds = { ...s.cwds }
      delete cwds[id]
      return { sessions: s.sessions.filter(x => x.id !== id), cwds }
    })
  },
}))
