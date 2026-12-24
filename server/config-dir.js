/**
 * 用户配置目录定位与旧 data/ 迁移。
 * 默认使用系统用户配置目录，使从只读安装目录启动也能正常工作。
 */
import fs from 'fs/promises'
import os from 'os'
import path from 'path'
import { atomicWriteFile } from './atomic-write.js'

const APP_NAME = 'local-workbench'
const LEGACY_FILES = ['workspace.json', 'terminal.json', 'auth-token']

/** 返回当前生效的配置目录（每次读取环境变量，便于测试隔离） */
export function getConfigDir() {
    const override = process.env.WORKBENCH_CONFIG_DIR
    if (override) return path.resolve(override)
    if (process.platform === 'win32' && process.env.APPDATA) {
        return path.join(process.env.APPDATA, APP_NAME)
    }
    if (process.platform === 'darwin') {
        return path.join(os.homedir(), 'Library', 'Application Support', APP_NAME)
    }
    const xdg = process.env.XDG_CONFIG_HOME
    return path.join(xdg || path.join(os.homedir(), '.config'), APP_NAME)
}

/** 返回配置目录下某个文件的绝对路径 */
export function configFile(name) {
    return path.join(getConfigDir(), name)
}

/**
 * 确保配置目录存在，并把项目内旧 data/ 下的配置文件首次迁移过来。
 * 迁移不覆盖新目录中已存在的文件，也不删除旧文件。
 */
export async function prepareConfigDir() {
    const dir = getConfigDir()
    await fs.mkdir(dir, { recursive: true })
    const legacyDir = path.resolve(process.cwd(), 'data')
    if (path.resolve(legacyDir) === path.resolve(dir)) return dir
    for (const name of LEGACY_FILES) {
        const from = path.join(legacyDir, name)
        const to = path.join(dir, name)
        try {
            await fs.access(to)
            continue
        } catch {}
        try {
            const content = await fs.readFile(from, 'utf-8')
            await atomicWriteFile(to, content)
        } catch {
            // 旧文件不存在或迁移失败时忽略，使用默认配置
        }
    }
    return dir
}
