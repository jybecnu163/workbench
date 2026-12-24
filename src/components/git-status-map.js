/**
 * 将 Git 文件状态聚合为目录状态，避免渲染目录树时逐目录全量扫描状态表。
 */

const PRIORITY = {
  renamed: 1,
  added: 2,
  untracked: 2,
  deleted: 3,
  modified: 4,
}

/**
 * @param {Record<string, string>} statuses 相对路径 -> 状态类别
 * @returns {Record<string, string>} 目录相对路径 -> 聚合状态类别
 */
export function buildDirStatus(statuses) {
  const dirs = {}
  if (!statuses || typeof statuses !== 'object') return dirs
  for (const [filePath, category] of Object.entries(statuses)) {
    const priority = PRIORITY[category] || 0
    if (!filePath || !priority) continue
    let i = filePath.lastIndexOf('/')
    while (i > 0) {
      const dir = filePath.slice(0, i)
      const prev = dirs[dir]
      if (!prev || priority > (PRIORITY[prev] || 0)) dirs[dir] = category
      i = filePath.lastIndexOf('/', i - 1)
    }
  }
  return dirs
}
