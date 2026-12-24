/**
 * Git 状态查询服务。
 * 针对每个工作目录执行 git status，并返回相对路径到状态类别的映射。
 */
import {execFile} from 'child_process'
import {promisify} from 'util'
import {GIT_STATUS_CATEGORY} from './config.js'

const execFileAsync = promisify(execFile)
const CACHE_TTL_MS = 2000

/** rootId -> {at, promise}，短时缓存并合并并发请求 */
const cache = new Map()

/**
 * 查询单个工作目录的 Git 状态（带短时缓存与并发合并）。
 * @param {{id: string, path: string}} root 工作目录
 * @returns {Promise<Object<string, string>>} 相对路径 -> 状态类别
 */
export function gitStatusForRoot(root) {
    const cached = cache.get(root.id)
    if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.promise
    const promise = queryGitStatus(root)
    cache.set(root.id, {at: Date.now(), promise})
    // 从查询完成时刻起算 TTL；失败结果不缓存，避免瞬时错误持续影响
    promise.then(
        (value) => cache.set(root.id, {at: Date.now(), promise: Promise.resolve(value)}),
        () => {
            if (cache.get(root.id)?.promise === promise) cache.delete(root.id)
        }
    )
    return promise
}

/** 使某个工作目录的 Git 状态缓存失效，供文件变更时调用 */
export function invalidateGitStatus(rootId) {
    cache.delete(rootId)
}

async function queryGitStatus(root) {
    try {
        // 先确认当前目录处于 Git 工作树中，非仓库直接返回空对象
        await execFileAsync('git', ['rev-parse', '--is-inside-work-tree'], {
            cwd: root.path,
            timeout: 3000
        })

        // 使用 -z 输出，避免文件名中的空格或特殊字符被转义
        // status.relativePaths=true 兼容不支持 --relative 的旧版 Git
        const {stdout} = await execFileAsync(
            'git',
            [
                '-c',
                'status.relativePaths=true',
                'status',
                '--porcelain=v1',
                '-z',
                '--untracked-files=all'
            ],
            {
                cwd: root.path,
                timeout: 5000,
                maxBuffer: 10 * 1024 * 1024
            }
        )

        // 去掉可能存在的 BOM，并按 NUL 分割成条目
        const parts = stdout.replace(/^\uFEFF+/, '').split('\0').filter(Boolean)
        const result = {}
        for (let i = 0; i < parts.length;) {
            const entry = parts[i++]
            const code = entry.slice(0, 2)
            let filePath = entry.slice(3)

            // 重命名/复制会多跟一个目标路径，需要消费掉
            if ((code.includes('R') || code.includes('C')) && i < parts.length) {
                filePath = parts[i++]
            }

            const category =
                GIT_STATUS_CATEGORY[code] ||
                (code[1] === '?' ? 'untracked' : 'modified')
            if (filePath && category !== 'ignored') result[filePath] = category
        }
        return result
    } catch {
        // 任何异常（非 Git 仓库、超时、路径不存在）都视为没有状态
        return {}
    }
}
