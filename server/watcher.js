/**
 * 工作目录文件监听。
 * 使用 chokidar 监听多个根目录，并通过 EventEmitter 广播变化事件。
 */
import chokidar from 'chokidar'
import path from 'path'
import { EventEmitter } from 'events'
import { registerCleanup } from './shutdown.js'
import { consumeAiWrite } from './ai/write-source.js'
import { invalidateGitStatus } from './git-service.js'
import { existsSync, readFileSync, statSync } from 'fs'

/** rootId -> chokidar 监听器，避免重复监听同一目录 */
const watchers = new Map()

/** 全局事件总线，SSE 路由和前端状态订阅都依赖它 */
export const events = new EventEmitter()

const gitWatchers = new Map()

function resolveGitDir(rootPath) {
    const dotGit = path.join(rootPath, '.git')
    if (!existsSync(dotGit)) return null
    const stat = statSync(dotGit)
    if (stat.isDirectory()) return dotGit
    // worktree / submodule：.git 是文件，内容为 "gitdir: <路径>"
    try {
        const raw = readFileSync(dotGit, 'utf-8').trim()
        const m = raw.match(/^gitdir:\s*(.+)$/)
        if (!m) return null
        return path.resolve(rootPath, m[1])
    } catch {
        return null
    }
}

const GIT_META_FILES = new Set(['index', 'HEAD', 'packed-refs', 'MERGE_HEAD', 'REBASE_HEAD', 'ORIG_HEAD', 'FETCH_HEAD'])

/** 仅关心 Git 索引与引用变化，忽略 objects/logs/hooks 等高频噪音 */
export function isGitMetaPath(gitDir, filePath) {
    const rel = path.relative(gitDir, filePath).replace(/\\/g, '/')
    return GIT_META_FILES.has(rel) || rel === 'refs' || rel.startsWith('refs/')
}

/** chokidar 的 ignored 不能直接排除根目录，否则无法递归 */
export function isIgnoredGitPath(gitDir, filePath) {
    const rel = path.relative(gitDir, filePath).replace(/\\/g, '/')
    if (rel === '' || rel === 'refs' || rel.startsWith('refs/')) return false
    return !GIT_META_FILES.has(rel)
}

export function watchGitMeta(root) {
    if (gitWatchers.has(root.id)) return
    const gitDir = resolveGitDir(root.path)
    if (!gitDir) return

    const w = chokidar.watch(gitDir, {
        ignoreInitial: true,
        depth: 4,
        ignored: p => isIgnoredGitPath(gitDir, p),
        awaitWriteFinish: { stabilityThreshold: 100, pollInterval: 50 },
    })
    let closed = false
    w.on('all', (event, filePath) => {
        if (!closed && isGitMetaPath(gitDir, filePath)) {
            events.emit('git-change', { rootId: root.id, event, path: filePath })
        }
    })
    gitWatchers.set(root.id, () => {
        closed = true
        w.close()
    })
}

/**
 * 监听一个工作目录。
 * @param {{id: string, path: string, ignore?: string[]}} root 工作目录
 */
export function watchRoot(root) {
    if (watchers.has(root.id)) return
    const rootDir = path.resolve(root.path).replace(/\\/g, '/').replace(/\/+$/, '')
    const w = chokidar.watch(root.path, {
        ignored: p => {
            const name = String(p).split(/[\\/]/).pop()
            // 忽略原子写盘产生的临时文件，避免无意义的事件噪声
            if (name.includes('.wb-tmp-')) return true
            return root.ignore && root.ignore.includes(name)
        },
        ignoreInitial: true,
        depth: 4,
    })
    w.on('all', (event, filePath) => {
        const full = String(filePath).replace(/\\/g, '/')
        const sameRoot =
            process.platform === 'win32'
                ? full.slice(0, rootDir.length).toLowerCase() === rootDir.toLowerCase()
                : full.startsWith(rootDir + '/')
        const relPath = sameRoot && full.length > rootDir.length ? full.slice(rootDir.length + 1) : ''
        const normRel = relPath.replace(/\\/g, '/')
        const source = consumeAiWrite(root.id, normRel) ? 'ai' : 'external'
        invalidateGitStatus(root.id)
        events.emit('file-change', {
            rootId: root.id,
            event,
            path: filePath,
            relPath,
            source,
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

export function unwatchGitMeta(rootId) {
    const stop = gitWatchers.get(rootId)
    if (stop) {
        gitWatchers.delete(rootId)
        return stop()
    }
}

/**
 * 批量监听多个工作目录。
 * @param {Array} roots 工作目录列表
 */

export function watchAll(roots) {
    roots.forEach(r => {
        watchRoot(r)
        watchGitMeta(r)
    })
}

/** 停止全部文件监听，供进程退出时释放句柄 */
export function unwatchAll() {
    for (const w of watchers.values()) w.close()
    watchers.clear()
    for (const stop of gitWatchers.values()) stop()
    gitWatchers.clear()
}

registerCleanup(unwatchAll)
