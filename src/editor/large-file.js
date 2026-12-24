/**
 * 大文件与大目录性能保护工具。
 * 超过阈值的文本以只读精简模式打开，大目录按页渲染，避免阻塞界面。
 */

/** 超过 1MB 的文本视为大文件 */
export const LARGE_FILE_THRESHOLD = 1024 * 1024
/** 单个目录每次渲染的条目数 */
export const FILE_TREE_PAGE_SIZE = 200

/**
 * 判断文件内容是否超过大文件阈值。
 * @param {unknown} content 文件内容
 * @returns {boolean}
 */
export function isLargeContent(content) {
  return typeof content === 'string' && content.length > LARGE_FILE_THRESHOLD
}

/**
 * 计算目录当前应渲染的条目及剩余数量。
 * @param {Array} items 目录条目
 * @param {number} visibleCount 当前可见上限
 * @returns {{shown: Array, remaining: number}}
 */
export function pageItems(items, visibleCount = FILE_TREE_PAGE_SIZE) {
  const list = Array.isArray(items) ? items : []
  const limit = Math.max(1, Number(visibleCount) || FILE_TREE_PAGE_SIZE)
  return {
    shown: list.slice(0, limit),
    remaining: Math.max(0, list.length - limit),
  }
}
