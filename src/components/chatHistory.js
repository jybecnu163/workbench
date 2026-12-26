/**
 * AI 历史提问列表的提取、过滤与跳转锚点工具。
 */

export const MAX_HISTORY_ITEMS = 200
const PREVIEW_LIMIT = 120

/**
 * 为消息生成稳定的跳转锚点 id（兼容旧历史中无 id 的消息）。
 * @param {Object} m 消息
 * @param {number} index 在 messages 中的下标
 * @returns {string}
 */
export function messageAnchor(m, index) {
  return m?.id || 'u_' + index
}

/**
 * 从对话消息中提取用户提问（最新在前），保留稳定 id、序号、预览与时间。
 * @param {Array<Object>} messages 对话消息
 * @param {number} [limit] 最大条数
 * @returns {Array<{id: string, index: number, content: string, preview: string, ts: number}>}
 */
export function buildHistoryPrompts(messages, limit = MAX_HISTORY_ITEMS) {
  const msgs = Array.isArray(messages) ? messages : []
  const list = []
  for (let i = 0; i < msgs.length; i++) {
    const m = msgs[i]
    if (!m || m.role !== 'user') continue
    const content = String(m.content || '').replace(/\s+$/, '')
    if (!content.trim()) continue
    list.push({
      id: messageAnchor(m, i),
      index: i,
      content,
      preview: content.replace(/\s+/g, ' ').trim().slice(0, PREVIEW_LIMIT),
      ts: Number(m.ts) || 0,
    })
  }
  return list.reverse().slice(0, limit)
}

/** 子串优先、其次子序列的模糊匹配 */
export function matchHistoryPrompt(prompt, query) {
  const q = String(query || '')
    .trim()
    .toLowerCase()
  if (!q) return true
  const text = (prompt?.preview || prompt?.content || '').toLowerCase()
  if (text.includes(q)) return true
  let i = 0
  for (const ch of text) {
    if (ch === q[i]) i++
    if (i === q.length) return true
  }
  return false
}

/** 按关键词过滤历史提问，子串命中排在子序列命中之前 */
export function filterHistoryPrompts(prompts, query) {
  const list = (prompts || []).filter(p => matchHistoryPrompt(p, query))
  const q = String(query || '')
    .trim()
    .toLowerCase()
  if (!q) return list
  const score = p => {
    const title = (p.preview || '').toLowerCase()
    if (title === q) return 0
    if (title.startsWith(q)) return 1
    if (title.includes(q)) return 2
    return 3
  }
  return list.sort((a, b) => score(a) - score(b))
}

/** 格式化提问时间：当天只显示时分，跨天显示月/日与时分 */
export function formatHistoryTime(ts) {
  if (!ts) return ''
  const d = new Date(ts)
  if (Number.isNaN(d.getTime())) return ''
  const pad = n => String(n).padStart(2, '0')
  const sameDay = d.toDateString() === new Date().toDateString()
  return sameDay
    ? pad(d.getHours()) + ':' + pad(d.getMinutes())
    : d.getMonth() + 1 + '/' + d.getDate() + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes())
}
