/**
 * 工作目录文件监听。
 * 使用 chokidar 监听多个根目录，并通过 EventEmitter 广播变化事件。
 */
import chokidar from 'chokidar'
import path from 'path'
import {EventEmitter} from 'events'
import {registerCleanup} from './shutdown.js'
import {consumeAiWrite} from './ai/write-source.js'
import {invalidateGitStatus} from './git-service.js'

/** rootId -> chokidar 监听器，避免重复监听同一目录 */
const watchers = new Map()

/** 全局事件总线，SSE 路由和前端状态订阅都依赖它 */
export const events = new EventEmitter()

/**
 * 监听一个工作目录。
 * @param {{id: string, path: string, ignore?: string[]}} root 工作目录
 */
export function watchRoot(root) {
    if (watchers.has(root.id)) return
    const rootDir = path.resolve(root.path).replace(/\\/g, '/').replace(/\/+$/, '')
    const w = chokidar.watch(root.path, {
        ignored: (p) => {
            const name = String(p).split(/[\\/]/).pop()
            // 忽略原子写盘产生的临时文件，避免无意义的事件噪声
            if (name.includes('.wb-tmp-')) return true
            return root.ignore && root.ignore.includes(name)
        },
        ignoreInitial: true,
        depth: 4
    })
    w.on('all', (event, filePath) => {
        const full = String(filePath).replace(/\\/g, '/')
        const sameRoot =
            process.platform === 'win32'
                ? full.slice(0, rootDir.length).toLowerCase() === rootDir.toLowerCase()
                : full.startsWith(rootDir + '/')
        const relPath = sameRoot && full.length > rootDir.length
            ? full.slice(rootDir.length + 1)
            : ''
        const normRel = relPath.replace(/\\/g, '/')
        const source = consumeAiWrite(root.id, normRel) ? 'ai' : 'external'
        invalidateGitStatus(root.id)
        events.emit('file-change', {
            rootId: root.id,
            event,
            path: filePath,
            relPath,
            source
        })
    })
    watchers.set(root.id, w)
}

/**
 * 停止监听并移除缓存。
 * @param {string} rootId 工作目录 ID
 */
export function unwatchRoot(rootId) {
    const w = watchers.get(rootId)
    if (w) {
        w.close()
        watchers.delete(rootId)
    }
}

/**
 * 批量监听多个工作目录。
 * @param {Array} roots 工作目录列表
 */
export function watchAll(roots) {
    roots.forEach(watchRoot)
}

/** 停止全部文件监听，供进程退出时释放句柄 */
export function unwatchAll() {
    for (const id of [...watchers.keys()]) unwatchRoot(id)
}
registerCleanup(unwatchAll)
