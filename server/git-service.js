/**
 * Git 状态查询服务。
 * 针对每个工作目录执行 git status，并返回相对路径到状态类别的映射。
 */
import {execFile} from 'child_process'
import {promisify} from 'util'
import {GIT_STATUS_CATEGORY} from './config.js'

const execFileAsync = promisify(execFile)

/**
 * 查询单个工作目录的 Git 状态。
 * @param {{id: string, path: string}} root 工作目录
 * @returns {Promise<Object<string, string>>} 相对路径 -> 状态类别
 */
export async function gitStatusForRoot(root) {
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
        console.log('[server] gitStatusForRoot result:' + result)

        return result
    } catch {
        // 任何异常（非 Git 仓库、超时、路径不存在）都视为没有状态
        return {}
    }
}
