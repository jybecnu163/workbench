/**
 * Git 版本控制操作：变更列表、diff、暂存、取消暂存、丢弃与提交。
 * 全部使用 execFile 参数数组调用 git，并先经 path-guard 校验路径。
 */
import { execFile } from 'child_process'
import { promisify } from 'util'
import { getRoot } from './workspace.js'
import { resolveSafe } from './path-guard.js'
import { invalidateGitStatus } from './git-service.js'

const execFileAsync = promisify(execFile)
const MAX_DIFF_CHARS = 200 * 1024

async function requireRoot(rootId) {
    const root = await getRoot(rootId)
    if (!root) throw new Error('未授权的工作目录')
    await execFileAsync('git', ['rev-parse', '--is-inside-work-tree'], {
        cwd: root.path,
        timeout: 3000,
    })
    return root
}

function assertWritable(root) {
    if (root.readOnly) throw new Error('该工作目录为只读')
}

async function runGit(root, args, allowNonZero = false) {
    try {
        const { stdout } = await execFileAsync('git', args, {
            cwd: root.path,
            timeout: 5000,
            maxBuffer: 4 * 1024 * 1024,
        })
        return stdout
    } catch (e) {
        if (allowNonZero) return e.stdout || ''
        throw new Error((e.stderr || e.message || 'git 命令失败').trim())
    }
}

async function validatePaths(root, paths) {
    if (!Array.isArray(paths) || !paths.length) throw new Error('缺少文件路径')
    const out = []
    for (const p of paths) {
        if (typeof p !== 'string' || !p) throw new Error('无效的文件路径')
        const full = await resolveSafe(root.path, p)
        if (full === root.path) throw new Error('不能对根目录本身执行该操作')
        out.push(p.replace(/\\/g, '/'))
    }
    return out
}

/**
 * 获取暂存区、工作区与未跟踪文件列表。
 * @param {string} rootId
 */
export async function gitChanges(rootId) {
    const root = await requireRoot(rootId)
    const raw = await runGit(root, [
        '-c',
        'status.relativePaths=true',
        'status',
        '--porcelain=v1',
        '-z',
        '--untracked-files=all',
    ])
    const parts = raw.split('\0')
    const staged = []
    const unstaged = []
    const untracked = []
    for (let i = 0; i < parts.length; i++) {
        const entry = parts[i]
        if (entry.length < 4) continue
        const x = entry[0]
        const y = entry[1]
        const file = entry.slice(3)
        if (x === 'R' || x === 'C' || y === 'R' || y === 'C') i++
        if (x === '?' && y === '?') untracked.push({ path: file, status: '??' })
        else {
            if (x !== ' ' && x !== '?') staged.push({ path: file, status: x })
            if (y !== ' ' && y !== '?') unstaged.push({ path: file, status: y })
        }
    }
    return { staged, unstaged, untracked }
}

/**
 * 获取文件 diff 文本。
 * @param {string} rootId
 * @param {string} [filePath] 为空时返回全部变更
 * @param {boolean} [staged=false] 是否查看暂存区 diff
 */
export async function gitDiff(rootId, filePath = '', staged = false) {
    const root = await requireRoot(rootId)
    const args = ['diff', ...(staged ? ['--cached'] : []), '--no-color']
    if (filePath) args.push('--', (await validatePaths(root, [filePath]))[0])
    let text = await runGit(root, args)
    if (text.length > MAX_DIFF_CHARS) text = text.slice(0, MAX_DIFF_CHARS) + '\n…（diff 已截断）'
    return text
}

/** 获取当前分支与最近一次提交摘要（非 git 仓库时抛错） */
export async function gitSummary(rootId) {
    const root = await requireRoot(rootId)
    const branch = (await runGit(root, ['rev-parse', '--abbrev-ref', 'HEAD'], true)).trim() || '(未提交)'
    const last = (await runGit(root, ['log', '-1', '--oneline'], true)).trim()
    return { branch, lastCommit: last || '(无提交)' }
}

/** 暂存指定文件 */
export async function gitStage(rootId, paths) {
    const root = await requireRoot(rootId)
    assertWritable(root)
    const safe = await validatePaths(root, paths)
    await runGit(root, ['add', '--', ...safe])
    invalidateGitStatus(root.id)
    return { ok: true }
}

/** 取消暂存指定文件 */
export async function gitUnstage(rootId, paths) {
    const root = await requireRoot(rootId)
    assertWritable(root)
    const safe = await validatePaths(root, paths)
    await runGit(root, ['reset', 'HEAD', '--', ...safe], true)
    invalidateGitStatus(root.id)
    return { ok: true }
}

/** 丢弃工作区未暂存改动 */
export async function gitRestore(rootId, paths) {
    const root = await requireRoot(rootId)
    assertWritable(root)
    const safe = await validatePaths(root, paths)
    await runGit(root, ['checkout', '--', ...safe])
    invalidateGitStatus(root.id)
    return { ok: true }
}

/** 提交暂存区改动 */
export async function gitCommit(rootId, message) {
    const root = await requireRoot(rootId)
    assertWritable(root)
    if (typeof message !== 'string' || !message.trim()) throw new Error('请填写提交说明')
    await runGit(root, ['commit', '-m', message.trim()])
    invalidateGitStatus(root.id)
    return { ok: true }
}
