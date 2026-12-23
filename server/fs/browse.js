/**
 * 目录浏览服务。
 * 供“添加工作目录”弹窗使用：枚举磁盘、列出子目录、返回父目录。
 */
import fs from 'fs/promises'
import path from 'path'

/**
 * 列出当前系统中的驱动器（Windows）或根目录（其他平台）。
 * Windows 下逐个探测 A-Z，避免依赖外部命令。
 * @returns {Promise<string[]>} 盘符或根目录列表
 */
async function listDrives() {
    if (process.platform !== 'win32') return [path.parse(path.resolve('/')).root]

    const drives = []
    for (let code = 65; code <= 90; code++) {
        const drive = String.fromCharCode(code) + ':\\'
        try {
            if ((await fs.stat(drive)).isDirectory()) drives.push(drive)
        } catch {
        }
    }

    return drives
}

/**
 * 浏览指定目录，返回目录内容和相关信息。
 * @param {string} dirPath 要浏览的目录；为空时使用用户主目录
 * @returns {Promise<Object>} 当前路径、子目录、父目录、盘符与是否根目录
 */
export async function browseDir(dirPath) {
    const defaultPath = process.env.USERPROFILE || process.env.HOME || process.cwd()
    const resolved = path.resolve(dirPath || defaultPath)

    // 获取目录状态，如果不是目录则抛出错误
    const stat = await fs.stat(resolved)
    if (!stat.isDirectory()) throw new Error('Not a directory')

    // 读取目录内容，并获取子目录和父目录信息
    const entries = await fs.readdir(resolved, {withFileTypes: true})
    const dirs = entries
        .filter((e) => e.isDirectory())
        .map((e) => e.name)
        .sort()
    const parent = path.dirname(resolved)

    return {
        path: resolved,
        dirs,
        parent: parent === resolved ? null : parent,
        drives: await listDrives(),
        isRoot: parent === resolved
    }
}
