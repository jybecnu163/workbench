/**
 * 结构化日志：以单行 JSON 输出到控制台，便于本地排查。
 */

let sink = line => console.log(line)

/** 替换日志输出目标（供测试注入） */
export function setLogSink(fn) {
    sink = fn
}

/** 输出一条结构化日志 */
export function emitLog(level, message, extra = {}) {
    sink(
        JSON.stringify({
            ts: new Date().toISOString(),
            level,
            message,
            ...extra,
        })
    )
}

/** Express 请求日志中间件：记录 method/path/status/duration */
export function requestLogger(req, res, next) {
    const start = Date.now()
    res.on('finish', () => {
        emitLog(res.statusCode >= 500 ? 'error' : 'info', 'request', {
            method: req.method,
            path: req.originalUrl || req.url,
            status: res.statusCode,
            durationMs: Date.now() - start,
        })
    })
    next()
}

/** 记录一次 AI 对话的模型、耗时与工具轮次 */
export function logAiCall(details) {
    emitLog('info', 'ai_chat', details)
}
