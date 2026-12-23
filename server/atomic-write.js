/**
 * 原子写盘公共工具。
 * 临时文件 → fsync → rename 覆盖目标，避免半写内容与配置损坏。
 * 由文件服务与工作区配置共同复用。
 */
import fs from 'fs/promises'
import path from 'path'
import crypto from 'crypto'

/**
 * 以原子方式写入文本文件。
 * @param {string} file 目标绝对路径（父目录需已存在）
 * @param {string} content 要写入的文本内容
 */
export async function atomicWriteFile(file, content) {
    const dir = path.dirname(file)
    const tmp = path.join(
        dir,
        '.' + path.basename(file) + '.wb-tmp-' + process.pid + '-' + crypto.randomBytes(4).toString('hex')
    )
    let handle = null
    try {
        handle = await fs.open(tmp, 'wx', 0o600)
        await handle.writeFile(content, 'utf-8')
        await handle.sync()
        await handle.close()
        handle = null
        await fs.rename(tmp, file)
        // 尽力同步目录项，确保 rename 持久化；Windows 不支持目录 fsync，忽略失败
        try {
            const dirHandle = await fs.open(dir, 'r')
            try {
                await dirHandle.sync()
            } finally {
                await dirHandle.close()
            }
        } catch {
        }
    } catch (e) {
        if (handle) await handle.close().catch(() => {})
        await fs.unlink(tmp).catch(() => {})
        throw e
    }
}
