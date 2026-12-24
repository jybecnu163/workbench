/**
 * 工作目录状态管理。
 * 工作目录配置保存在 data/workspace.json，进程内以 state 缓存。
 */
import fs from 'fs/promises'
import path from 'path'
import crypto from 'crypto'
import { atomicWriteFile } from './atomic-write.js'

const DATA_DIR = path.resolve(process.cwd(), 'data')
const CONFIG_FILE = path.join(DATA_DIR, 'workspace.json')

/** 进程内缓存的工作区状态，首次访问时从磁盘加载 */
let state = null

/** 确保数据目录存在 */
async function ensureDataDir() {
    await fs.mkdir(DATA_DIR, { recursive: true })
}

/** 读取配置文件；文件不存在或解析失败时初始化默认工作区 */
async function load() {
    if (state) return state
    await ensureDataDir()
    try {
        const raw = await fs.readFile(CONFIG_FILE, 'utf-8')
        state = JSON.parse(raw)
    } catch {
        state = {
            workspaceId: 'default',
            name: 'My Workbench',
            roots: [],
            activeRootId: null,
        }
    }
    return state
}

/** 将当前工作区状态原子写回磁盘，避免崩溃导致配置损坏 */
async function save() {
    await ensureDataDir()
    await atomicWriteFile(CONFIG_FILE, JSON.stringify(state, null, 2))
}

/**
 * 获取完整工作区状态。
 * @returns {Promise<Object>} 工作区对象
 */
export async function getWorkspace() {
    return await load()
}

/**
 * 新增一个工作目录。
 * @param {{path: string, name?: string, readOnly?: boolean, includeInAI?: boolean}} input
 * @returns {Promise<Object>} 新建的工作目录
 */
export async function addRoot({ path: rootPath, name, readOnly = false, includeInAI = true }) {
    await load()
    if (!rootPath) throw new Error('path is required')
    const normalized = path.resolve(rootPath)
    const stat = await fs.stat(normalized)
    if (!stat.isDirectory()) throw new Error('Not a directory')
    if (state.roots.some(r => r.path === normalized)) {
        throw new Error('Directory already added')
    }
    const root = {
        id: 'root_' + crypto.randomBytes(4).toString('hex'),
        name: name || path.basename(normalized) || normalized,
        path: normalized,
        readOnly,
        includeInAI,
        ignore: ['node_modules', '.git', 'dist', '.next', 'build', '.DS_Store'],
    }
    state.roots.push(root)
    if (!state.activeRootId) state.activeRootId = root.id
    await save()
    return root
}

/**
 * 更新工作目录属性（名称、只读、是否加入 AI 上下文等）。
 * @param {string} id 工作目录 ID
 * @param {Object} patch 要合并的属性
 */
export async function updateRoot(id, patch) {
    await load()
    const root = state.roots.find(r => r.id === id)
    if (!root) throw new Error('Root not found')
    Object.assign(root, patch)
    await save()
    return root
}

/**
 * 删除工作目录，并维护 activeRootId。
 * @param {string} id 工作目录 ID
 */
export async function removeRoot(id) {
    await load()
    state.roots = state.roots.filter(r => r.id !== id)
    if (state.activeRootId === id) {
        state.activeRootId = state.roots[0]?.id || null
    }
    await save()
}

/**
 * 按 ID 获取单个工作目录。
 * @param {string} id 工作目录 ID
 */
export async function getRoot(id) {
    await load()
    return state.roots.find(r => r.id === id)
}
