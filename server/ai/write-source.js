/**
 * AI 写盘来源标记。
 * AI 工具写文件后，chokidar 会异步触发 file-change；
 * 在写盘时登记标记，watcher 广播时消费并附带 source:'ai'，
 * 让前端区分「AI 刚改的」与「其他程序改的」。
 */
const WINDOW_MS = 8000
const marks = new Map()

/** 登记一次 AI 写盘 */
export function markAiWrite(rootId, relPath) {
    if (!rootId || !relPath) return
    marks.set(rootId + ':' + relPath, Date.now())
}

/**
 * 消费来源标记；在有效期内返回 true 并清除标记。
 * @param {string} rootId
 * @param {string} relPath
 * @param {number} [windowMs] 有效时间窗口
 */
export function consumeAiWrite(rootId, relPath, windowMs = WINDOW_MS) {
    const key = rootId + ':' + relPath
    const ts = marks.get(key)
    if (ts === undefined) return false
    marks.delete(key)
    return Date.now() - ts <= windowMs
}

/** 清空标记（供测试） */
export function clearAiWrites() {
    marks.clear()
}
