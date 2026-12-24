/**
 * 工作目录与多工作区状态管理。
 * 配置保存在用户配置目录的 workspace.json，进程内以 state 缓存。
 */
import fs from 'fs/promises'
import path from 'path'
import crypto from 'crypto'
import { atomicWriteFile } from './atomic-write.js'
import { configFile, prepareConfigDir } from './config-dir.js'

/** 进程内缓存的工作区状态，首次访问时从磁盘加载 */
let state = null

/** 确保多工作区字段存在，并把激活工作区同步到顶层 roots/name */
function normalizeState(raw) {
    const s = raw || {}
    if (!Array.isArray(s.workspaces) || !s.workspaces.length) {
        const id = s.workspaceId || 'default'
        s.workspaces = [
            {
                id,
                name: s.name || 'My Workbench',
                roots: Array.isArray(s.roots) ? s.roots : [],
                activeRootId: s.activeRootId || null,
            },
        ]
        s.activeWorkspaceId = id
    }
    if (!s.workspaces.some(w => w.id === s.activeWorkspaceId)) {
        s.activeWorkspaceId = s.workspaces[0].id
    }
    const active = s.workspaces.find(w => w.id === s.activeWorkspaceId)
    s.workspaceId = active.id
    s.name = active.name
    s.roots = active.roots
    s.activeRootId = active.activeRootId || null
    return s
}

/** 读取配置文件；文件不存在或解析失败时初始化默认工作区 */
async function load() {
    if (state) return state
    const file = configFile('workspace.json')
    await prepareConfigDir()
    try {
        state = normalizeState(JSON.parse(await fs.readFile(file, 'utf-8')))
    } catch {
        state = normalizeState({
            workspaceId: 'default',
            name: 'My Workbench',
            roots: [],
            activeRootId: null,
        })
    }
    return state
}

/** 把顶层 roots/name/activeRootId 同步回当前激活工作区条目 */
function syncActiveToWorkspace() {
    const active = state.workspaces.find(w => w.id === state.activeWorkspaceId)
    if (active) {
        active.name = state.name
        active.roots = state.roots
        active.activeRootId = state.activeRootId
    }
}

/** 将当前激活工作区同步回 workspaces 列表并原子写盘 */
async function save() {
    const file = configFile('workspace.json')
    await prepareConfigDir()
    syncActiveToWorkspace()
    await atomicWriteFile(file, JSON.stringify(state, null, 2))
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

/** 列出全部工作区摘要 */
export async function listWorkspaces() {
    await load()
    return state.workspaces.map(w => ({
        id: w.id,
        name: w.name,
        rootCount: w.roots.length,
    }))
}

/** 新建并切换到空工作区 */
export async function createWorkspace(name) {
    await load()
    syncActiveToWorkspace()
    const id = 'ws_' + crypto.randomBytes(4).toString('hex')
    const workspace = {
        id,
        name: String(name || '').trim() || '工作区 ' + (state.workspaces.length + 1),
        roots: [],
        activeRootId: null,
    }
    state.workspaces.push(workspace)
    state.activeWorkspaceId = id
    normalizeState(state)
    await save()
    return state
}

/** 切换激活工作区 */
export async function switchWorkspace(id) {
    await load()
    if (!state.workspaces.some(w => w.id === id)) throw new Error('Workspace not found')
    syncActiveToWorkspace()
    state.activeWorkspaceId = id
    normalizeState(state)
    await save()
    return state
}

/** 重命名工作区 */
export async function renameWorkspace(id, name) {
    await load()
    const ws = state.workspaces.find(w => w.id === id)
    if (!ws) throw new Error('Workspace not found')
    const trimmed = String(name || '').trim()
    if (!trimmed) throw new Error('name is required')
    ws.name = trimmed
    if (state.activeWorkspaceId === id) state.name = trimmed
    await save()
    return { id: ws.id, name: ws.name }
}

/** 删除工作区（至少保留一个） */
export async function deleteWorkspace(id) {
    await load()
    if (state.workspaces.length <= 1) throw new Error('不能删除最后一个工作区')
    syncActiveToWorkspace()
    state.workspaces = state.workspaces.filter(w => w.id !== id)
    if (state.activeWorkspaceId === id) state.activeWorkspaceId = state.workspaces[0].id
    normalizeState(state)
    await save()
    return state
}
