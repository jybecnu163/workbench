// @ts-check
/**
 * 文件读写服务。
 * 所有操作都先通过 path-guard 校验，再执行实际文件访问。
 */
import fs from 'fs/promises'
import path from 'path'
import { resolveSafe } from '../path-guard.js'
import { getRoot } from '../workspace.js'
import { atomicWriteFile } from '../atomic-write.js'

/** 保存时检测到磁盘内容已被外部修改 */
export class FileConflictError extends Error {
    constructor(diskContent) {
        super('File was modified externally')
        this.code = 'FILE_CONFLICT'
        this.diskContent = diskContent
    }
}

/**
 * 解析工作目录下文件的绝对路径，供图片/二进制读取使用。
 * @param {string} rootId 工作目录 ID
 * @param {string} relPath 相对路径
 * @returns {Promise<string>} 安全绝对路径
 */
export async function resolveFilePath(rootId, relPath) {
    const root = await getRoot(rootId)
    if (!root) throw new Error('Root not found')
    return await resolveSafe(root.path, relPath)
}

/**
 * 列出指定根目录下的文件和文件夹。
 * @param {string} rootId 工作目录 ID
 * @param {string} relPath 相对工作目录的路径
 * @returns {Promise<Array<{name:string,type:string,size:number}>>} 排序后的条目
 */
export async function listDir(rootId, relPath = '') {
    const root = await getRoot(rootId)
    if (!root) throw new Error('Root not found')

    // 解析安全路径，确保路径在允许范围内
    const dir = await resolveSafe(root.path, relPath)

    // 读取目录内容，并获取文件和文件夹信息
    const entries = await fs.readdir(dir, { withFileTypes: true })
    const items = []
    for (const e of entries) {
        if (root.ignore && root.ignore.includes(e.name)) continue

        // 构建完整路径
        const full = path.join(dir, e.name)
        let size = 0
        if (e.isFile()) {
            try {
                // 获取文件大小，如果文件不存在则忽略错误
                size = (await fs.stat(full)).size
            } catch {}
        }

        // 将文件或文件夹信息添加到结果数组中
        items.push({
            name: e.name,
            type: e.isDirectory() ? 'dir' : 'file',
            size,
        })
    }

    // 按类型和名称排序：目录在前，文件在后
    items.sort((a, b) => {
        if (a.type !== b.type) return a.type === 'dir' ? -1 : 1
        return a.name.localeCompare(b.name)
    })
    return items
}

/** 单个根目录扁平索引的最大条目数，避免超大目录拖垮补全 */
const INDEX_LIMIT = 8000

/**
 * 递归收集授权根目录下的所有文件与目录相对路径，供 `@` 引用补全触达任意层级。
 * 复用 root.ignore 过滤，不跟随符号链接，超限即停止。
 * @param {string} rootId 工作目录 ID
 * @returns {Promise<{files: string[], dirs: string[], truncated: boolean}>}
 */
export async function listIndex(rootId) {
    const root = await getRoot(rootId)
    if (!root) throw new Error('Root not found')
    const base = await resolveSafe(root.path, '')
    const ignore = new Set(root.ignore || [])
    const files = []
    const dirs = []
    let truncated = false

    async function walk(dir, rel) {
        if (truncated) return
        let entries
        try {
            entries = await fs.readdir(dir, { withFileTypes: true })
        } catch {
            return
        }
        for (const e of entries) {
            if (truncated) return
            if (ignore.has(e.name)) continue
            const childRel = rel ? rel + '/' + e.name : e.name
            const full = path.join(dir, e.name)
            if (e.isSymbolicLink()) continue
            if (e.isDirectory()) {
                dirs.push(childRel)
                if (files.length + dirs.length >= INDEX_LIMIT) {
                    truncated = true
                    return
                }
                await walk(full, childRel)
            } else if (e.isFile()) {
                files.push(childRel)
                if (files.length + dirs.length >= INDEX_LIMIT) {
                    truncated = true
                    return
                }
            }
        }
    }
    await walk(base, '')
    files.sort((a, b) => a.localeCompare(b))
    dirs.sort((a, b) => a.localeCompare(b))
    return { files, dirs, truncated }
}

/**
 * 读取指定根目录下的文本文件全文。
 * 限制 5MB，防止把超大文件读入内存。
 * @param {string} rootId 工作目录 ID
 * @param {string} relPath 相对路径
 * @returns {Promise<string>} 文件内容
 */
export async function readFile(rootId, relPath) {
    const root = await getRoot(rootId)
    if (!root) throw new Error('Root not found')

    // 解析安全路径，确保路径在允许范围内
    const file = await resolveSafe(root.path, relPath)
    // 获取文件状态，如果文件过大则抛出错误
    const stat = await fs.stat(file)
    if (stat.size > 5 * 1024 * 1024) throw new Error('File too large (>5MB)')

    // 读取文件内容并返回
    return await fs.readFile(file, 'utf-8')
}

/**
 * 分段读取文件，避免大文件一次性进入模型上下文。
 * @param {string} rootId 工作目录 ID
 * @param {string} relPath 相对路径
 * @param {number} offset 起始字符偏移
 * @param {number} limit 本次读取的最大字符数
 * @returns {Promise<Object>} 内容、偏移、总数与是否还有更多
 */
export async function readFileSlice(rootId, relPath, offset = 0, limit = 4000) {
    const content = await readFile(rootId, relPath)
    // 计算内容的起始和结束位置
    const start = Math.max(0, Number(offset) || 0)
    const length = Math.min(12000, Math.max(500, Number(limit) || 4000))
    const end = Math.min(content.length, start + length)

    // 返回部分内容
    return {
        content: content.slice(start, end),
        offset: start,
        nextOffset: end,
        total: content.length,
        hasMore: end < content.length,
    }
}

/**
 * 在指定根目录下创建或覆盖文件（原子写盘）。
 * 父目录不存在时会自动创建；只读根目录禁止写入。
 * 传入 expectedContent 时执行乐观并发校验：磁盘内容不一致则抛 FileConflictError。
 * @param {string} rootId 工作目录 ID
 * @param {string} relPath 相对路径
 * @param {string} content 文件内容
 * @param {string} [expectedContent] 保存前认为的磁盘内容，用于冲突检测
 */
export async function writeFile(rootId, relPath, content, expectedContent) {
    const root = await getRoot(rootId)
    if (!root) throw new Error('Root not found')

    // 如果根目录是只读的，则抛出错误
    if (root.readOnly) throw new Error('Root is read-only')

    // 解析安全路径，确保路径在允许范围内
    const file = await resolveSafe(root.path, relPath)

    // 创建文件所在目录（如果不存在）
    await fs.mkdir(path.dirname(file), { recursive: true })

    // 保存冲突检测：若磁盘内容已与客户端预期不一致，拒绝覆盖并返回磁盘内容
    if (expectedContent !== undefined) {
        let current = ''
        try {
            current = await fs.readFile(file, 'utf-8')
        } catch (e) {
            if (e.code !== 'ENOENT') throw e
        }
        if (current !== expectedContent) throw new FileConflictError(current)
    }

    // 原子写入文件内容并返回成功状态
    await atomicWriteFile(file, content)
    return true
}

/**
 * 删除指定根目录下的文件（不能删除目录）。
 * 只读根目录禁止删除。
 * @param {string} rootId 工作目录 ID
 * @param {string} relPath 相对路径
 */
export async function deleteFile(rootId, relPath) {
    const root = await getRoot(rootId)
    if (!root) throw new Error('Root not found')

    // 如果根目录是只读的，则抛出错误
    if (root.readOnly) throw new Error('Root is read-only')

    // 解析安全路径，确保路径在允许范围内
    const file = await resolveSafe(root.path, relPath)

    // 获取文件状态，如果不是文件则抛出错误
    const stat = await fs.stat(file)
    if (!stat.isFile()) throw new Error('Not a file')

    // 删除文件并返回成功状态
    await fs.unlink(file)
    return true
}

/**
 * 在指定根目录下创建目录（自动补齐多级父目录）。
 * 只读根目录禁止写入。
 * @param {string} rootId 工作目录 ID
 * @param {string} relPath 相对路径
 */
export async function createDir(rootId, relPath) {
    const root = await getRoot(rootId)
    if (!root) throw new Error('Root not found')
    if (root.readOnly) throw new Error('Root is read-only')
    if (!relPath) throw new Error('path is required')

    // 校验父目录真实路径，避免经由符号链接逃逸到根目录之外
    const parent = await resolveSafe(root.path, path.dirname(relPath))
    const dir = path.join(parent, path.basename(relPath))
    await fs.mkdir(dir, { recursive: true })
    return true
}

/**
 * 重命名或移动文件/目录。
 * 源与目标都必须在同一根目录内，且不能把路径移动到自身或其子目录。
 * @param {string} rootId 工作目录 ID
 * @param {string} relPath 原相对路径
 * @param {string} newRelPath 新相对路径
 */
export async function renamePath(rootId, relPath, newRelPath) {
    const root = await getRoot(rootId)
    if (!root) throw new Error('Root not found')
    if (root.readOnly) throw new Error('Root is read-only')
    if (!relPath || !newRelPath) throw new Error('path is required')

    const src = await resolveSafe(root.path, relPath)
    // 校验目标父目录真实路径，确保目标不会通过符号链接逃逸
    const parent = await resolveSafe(root.path, path.dirname(newRelPath))
    const dst = path.join(parent, path.basename(newRelPath))

    if (src === dst) return true
    if (dst.startsWith(src + path.sep)) {
        throw new Error('Cannot move a directory into itself')
    }
    await fs.mkdir(parent, { recursive: true })
    await fs.rename(src, dst)
    return true
}

/**
 * 删除文件或目录（目录递归删除）。
 * 禁止删除根目录本身；只读根目录禁止删除。
 * @param {string} rootId 工作目录 ID
 * @param {string} relPath 相对路径
 */
export async function deletePath(rootId, relPath) {
    const root = await getRoot(rootId)
    if (!root) throw new Error('Root not found')
    if (root.readOnly) throw new Error('Root is read-only')
    if (!relPath) throw new Error('Cannot delete root directory')

    const target = await resolveSafe(root.path, relPath)
    const rootReal = await fs.realpath(root.path)
    if (target === rootReal) throw new Error('Cannot delete root directory')

    await fs.rm(target, { recursive: true, force: true })
    return true
}
