/**
 * 单实例锁：在用户配置目录写入 pid 锁文件，避免多实例竞争同一配置与端口。
 */
import fs from 'fs/promises'
import { configFile } from './config-dir.js'
import { atomicWriteFile } from './atomic-write.js'
import { registerCleanup } from './shutdown.js'

const LOCK_NAME = 'instance.lock'

function isPidAlive(pid) {
    if (!Number.isInteger(pid) || pid <= 0) return false
    try {
        process.kill(pid, 0)
        return true
    } catch {
        return false
    }
}

/** 尝试获取实例锁；若已有活跃实例占用则返回 ok:false */
export async function acquireInstanceLock() {
    const file = configFile(LOCK_NAME)
    try {
        const info = JSON.parse(await fs.readFile(file, 'utf-8'))
        if (info.pid !== process.pid && isPidAlive(info.pid)) {
            return { ok: false, pid: info.pid }
        }
    } catch {}
    await atomicWriteFile(file, JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }))
    registerCleanup(releaseInstanceLock)
    return { ok: true }
}

/** 仅当锁文件属于当前进程时释放 */
export async function releaseInstanceLock() {
    const file = configFile(LOCK_NAME)
    try {
        const info = JSON.parse(await fs.readFile(file, 'utf-8'))
        if (info.pid === process.pid) await fs.unlink(file)
    } catch {}
}
