/**
 * 计算两段文本的最小替换区间（公共前缀 + 公共后缀）。
 * 用于 CodeMirror 外部重载时只替换变化部分，避免全文替换导致光标跳变。
 * @param {string} oldText 当前文档文本
 * @param {string} newText 新的磁盘文本
 * @returns {{from:number, to:number, insert:string}}
 */
export function minimalChanges(oldText, newText) {
  if (oldText === newText) return { from: 0, to: oldText.length, insert: newText }
  let start = 0
  const maxStart = Math.min(oldText.length, newText.length)
  while (start < maxStart && oldText[start] === newText[start]) start++
  let end = 0
  const maxEnd = Math.min(oldText.length - start, newText.length - start)
  while (end < maxEnd && oldText[oldText.length - 1 - end] === newText[newText.length - 1 - end]) {
    end++
  }
  return {
    from: start,
    to: oldText.length - end,
    insert: newText.slice(start, newText.length - end),
  }
}
