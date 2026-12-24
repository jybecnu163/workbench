/**
 * 终端会话列表与分屏的纯状态转换，供 TerminalPanel 使用。
 */

export function addSession(sessions, prefix = '终端') {
  const nextId = sessions.reduce((max, s) => Math.max(max, s.id), 0) + 1
  return {
    sessions: [...sessions, { id: nextId, name: prefix + ' ' + nextId }],
    id: nextId,
  }
}

export function removeSession(sessions, activeId, splitId, id) {
  const rest = sessions.filter(s => s.id !== id)
  if (!rest.length) {
    const created = addSession([])
    return { ...created, activeId: created.id, splitId: null }
  }
  const nextActive = activeId === id ? rest[rest.length - 1].id : activeId
  return {
    sessions: rest,
    activeId: nextActive,
    splitId: splitId === id || splitId === nextActive ? null : splitId,
  }
}

export function ensureSplit(sessions, splitId) {
  if (splitId && sessions.some(s => s.id === splitId)) return { sessions, splitId }
  const created = addSession(sessions)
  return { sessions: created.sessions, splitId: created.id }
}
