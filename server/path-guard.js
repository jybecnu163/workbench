/**
 * 路径安全校验：防止相对路径越界和符号链接逃逸。
 * 所有文件读写操作都必须先经过这里解析。
 */
import path from 'path'
import fs from 'fs/promises'

/**
 * 将相对路径限制在指定根目录内。
 * @param {string} rootPath 授权根目录的绝对路径
 * @param {string} relPath 用户传入的相对路径
 * @returns {Promise<string>} 解析后的安全路径
 */
export async function resolveSafe(rootPath, relPath) {
    // 先解析根目录的真实路径，避免根目录本身是符号链接
    const resolvedRoot = await fs.realpath(rootPath)
    const target = path.resolve(resolvedRoot, relPath || '')
    const normalizedTarget = path.normalize(target)

    // 第一层校验：路径字符串不能跳出根目录
    if (
        !normalizedTarget.startsWith(resolvedRoot + path.sep) &&
        normalizedTarget !== resolvedRoot
    ) {
        throw new Error('Path escapes root')
    }

    try {
        // 第二层校验：真实路径也不能通过符号链接跳出根目录
        const real = await fs.realpath(normalizedTarget)
        if (!real.startsWith(resolvedRoot + path.sep) && real !== resolvedRoot) {
            throw new Error('Symlink escapes root')
        }
        return real
    } catch (e) {
        // 新建文件时目标还不存在，允许使用已通过字符串校验的路径
        if (e.code === 'ENOENT') return normalizedTarget
        throw e
    }
}
