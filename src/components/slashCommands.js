/**
 * 斜杠命令模板与输入框补全触发检测。
 * 供 AIPanel 的 `/` 命令与后续 `@` 引用补全共用。
 */

export const SLASH_COMMANDS = [
  { id: 'explain', title: '/explain', desc: '解释代码', template: '请解释以下代码的实现与关键点：\n' },
  { id: 'fix', title: '/fix', desc: '修复问题', template: '请修复以下代码的问题，并说明修改原因：\n' },
  { id: 'test', title: '/test', desc: '编写测试', template: '请为以下代码编写单元测试：\n' },
  { id: 'refactor', title: '/refactor', desc: '重构代码', template: '请重构以下代码，保持行为不变并说明改进：\n' },
  { id: 'review', title: '/review', desc: '审查代码', template: '请审查以下代码，指出潜在问题与改进建议：\n' },
]

/** 按查询词过滤斜杠命令（前缀匹配优先，其次子串匹配） */
export function matchSlashCommands(query) {
  const q = String(query || '')
    .trim()
    .toLowerCase()
    .replace(/^\//, '')
  if (!q) return SLASH_COMMANDS
  const score = c => {
    const id = c.id.toLowerCase()
    if (id === q) return 0
    if (id.startsWith(q)) return 1
    if (id.includes(q)) return 2
    return 3
  }
  return SLASH_COMMANDS.map(c => ({ c, s: score(c) }))
    .filter(x => x.s < 3)
    .sort((a, b) => a.s - b.s)
    .map(x => x.c)
}

/**
 * 检测光标前的补全触发片段（`/` 或 `@`）。
 * 要求触发符位于行首或空白之后；`/` 命令不含 `/`，`@` 引用允许路径分隔符 `/`。
 * @param {string} text 输入框全文
 * @param {number} caret 光标位置
 * @returns {{kind: string, query: string, start: number} | null}
 */
export function detectTrigger(text, caret) {
  const before = String(text || '').slice(0, Math.max(0, caret))
  const m = before.match(/(?:^|[\s])([/@])([^\s/@]*)$/)
  if (m) {
    return { kind: m[1], query: m[2], start: before.length - m[2].length - 1 }
  }
  // `@` 后允许路径分隔符，如 @src/components/Button
  const pm = before.match(/(?:^|[\s])(@)([^\s@]*)$/)
  if (pm) {
    return { kind: '@', query: pm[2], start: before.length - pm[2].length - 1 }
  }
  return null
}
