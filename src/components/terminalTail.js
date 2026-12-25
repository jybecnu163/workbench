/**
 * 终端输出尾部读取与脱敏工具。
 * TerminalSession 注册从 xterm buffer 读取尾部的方法，AIPanel 在引用时取快照。
 */
export const TERMINAL_TAIL_LINES = 50
export const TERMINAL_TAIL_LIMIT = 6000

const readers = new Map()

/** 注册会话的尾部读取器，返回注销函数 */
export function registerTailReader(sessionId, read) {
  readers.set(sessionId, read)
  return () => {
    if (readers.get(sessionId) === read) readers.delete(sessionId)
  }
}

/** 从 xterm Terminal 实例读取最近 N 行纯文本 */
export function readTerminalTail(term, lines = TERMINAL_TAIL_LINES) {
  if (!term?.buffer?.active) return ''
  const buf = term.buffer.active
  const start = Math.max(0, buf.length - lines)
  const out = []
  for (let i = start; i < buf.length; i++) {
    const line = buf.getLine(i)
    if (line) out.push(line.translateToString(true))
  }
  return out.join('\n')
}

/** 脱敏：遮蔽常见 token/密钥并做长度截断 */
export function sanitizeTerminalText(text, limit = TERMINAL_TAIL_LIMIT) {
  let s = String(text || '')
    .replace(/(token[=:\s]+)[A-Za-z0-9._-]{16,}/gi, '$1[REDACTED]')
    .replace(/(bearer\s+)[A-Za-z0-9._-]{16,}/gi, '$1[REDACTED]')
    .replace(/(api[_-]?key[=:\s]+)[A-Za-z0-9._-]{12,}/gi, '$1[REDACTED]')
  s = s.replace(/\r/g, '')
  // 去掉末尾空行，保留信息行
  s = s.replace(/\n{3,}/g, '\n\n').trim()
  if (s.length > limit) s = s.slice(-limit) + '\n...[终端输出已截断]'
  return s
}

/** 获取指定会话最近 N 行脱敏文本 */
export function getTerminalTail(sessionId, lines = TERMINAL_TAIL_LINES) {
  const read = readers.get(sessionId)
  if (!read) return ''
  return sanitizeTerminalText(read(lines))
}

/** 列出已注册尾部读取器的会话 ID */
export function listTailSessions() {
  return [...readers.keys()]
}
