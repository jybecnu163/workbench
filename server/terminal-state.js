/**
 * 终端会话状态持久化。
 * 保存上次工作目录与终端尺寸，重连或重启后自动恢复。
 */
import fs from 'fs/promises'
import path from 'path'
import { configFile, prepareConfigDir } from './config-dir.js'
import { atomicWriteFile } from './atomic-write.js'

/** 进程内缓存的终端状态，首次访问时从磁盘读取 */
let state = null
/** 写队列：串行化并发 patch，避免后一次写入覆盖前一次结果 */
let writeQueue = Promise.resolve()

async function load() {
    if (state) return state
    await prepareConfigDir()
    try {
        const raw = await fs.readFile(configFile('terminal.json'), 'utf-8')
        state = JSON.parse(raw)
    } catch {
        state = { cwd: '', cols: 80, rows: 24 }
    }
    return state
}

/**
 * 获取当前终端状态的副本。
 * @returns {Promise<{cwd:string, cols:number, rows:number}>}
 */
export async function getTerminalState() {
    return { ...(await load()) }
}

/**
 * 合并保存终端状态。
 * @param {Object} patch 要更新的字段
 */
export function saveTerminalState(patch) {
    writeQueue = writeQueue.then(async () => {
        const current = await load()
        state = { ...current, ...patch }
        const dir = await prepareConfigDir()
        await atomicWriteFile(path.join(dir, 'terminal.json'), JSON.stringify(state, null, 2))
        return { ...state }
    })
    return writeQueue
}
