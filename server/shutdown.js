/**
 * 优雅关闭管理。
 * 各模块通过 registerCleanup 注册释放逻辑（倒序执行），
 * 入口显式调用 installShutdownHandlers 注册 SIGINT/SIGTERM，
 * 避免测试进程仅 import 模块就被安装信号处理器。
 */
const cleanups = []
let installed = false

/**
 * 注册一个清理函数，返回取消注册的方法。
 * @param {Function} fn 清理函数（可异步）
 */
export function registerCleanup(fn) {
    cleanups.push(fn)
    return () => {
        const i = cleanups.indexOf(fn)
        if (i !== -1) cleanups.splice(i, 1)
    }
}

/** 依次执行所有清理函数（后注册先执行），忽略单个清理异常 */
export async function runCleanups() {
    // 原子取出并清空，保证每个清理函数最多执行一次
    const batch = cleanups.splice(0, cleanups.length)
    for (let i = batch.length - 1; i >= 0; i--) {
        try {
            await batch[i]()
        } catch (e) {
            console.error('[shutdown] cleanup error:', e.message)
        }
    }
}

/**
 * 安装进程信号处理器，收到信号后执行清理并退出。
 * @param {Function} [exit] 退出函数，默认 process.exit
 */
export function installShutdownHandlers(exit = (code) => process.exit(code)) {
    if (installed) return
    installed = true
    let signal = null
    const onSignal = (sig) => {
        if (signal) return
        signal = sig
        console.log('[shutdown] received ' + sig + ', cleaning up...')
        runCleanups()
            .catch(() => {})
            .finally(() => {
                const timer = setTimeout(() => exit(0), 2000)
                timer.unref()
                exit(0)
            })
    }
    process.on('SIGINT', () => onSignal('SIGINT'))
    process.on('SIGTERM', () => onSignal('SIGTERM'))
}
