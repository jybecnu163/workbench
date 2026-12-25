import { create } from 'zustand'
import { apiGet, apiPost, apiPatch, apiDelete } from '../api'

export const useWorkspaceStore = create((set, get) => ({
  roots: [],
  activeRootId: null,
  workspaces: [],
  activeWorkspaceId: null,
  treeCache: {},
  treeVersion: 0,
  mentionIndex: {},
  loaded: false,
  async load() {
    const ws = await apiGet('/workspace')
    set({
      roots: ws.roots,
      activeRootId: ws.activeRootId,
      workspaces: ws.workspaces || [],
      activeWorkspaceId: ws.activeWorkspaceId || ws.workspaceId || null,
      loaded: true,
    })
  },
  async addRoot(payload) {
    const root = await apiPost('/workspace/roots', payload)
    set(s => ({
      roots: [...s.roots, root],
      activeRootId: s.activeRootId || root.id,
    }))
    return root
  },
  async updateRoot(id, patch) {
    const root = await apiPatch('/workspace/roots/' + id, patch)
    set(s => ({
      roots: s.roots.map(r => (r.id === id ? root : r)),
    }))
  },
  async removeRoot(id) {
    await apiDelete('/workspace/roots/' + id)
    set(s => ({
      roots: s.roots.filter(r => r.id !== id),
      activeRootId: s.activeRootId === id ? s.roots.find(r => r.id !== id)?.id || null : s.activeRootId,
    }))
  },
  async switchWorkspace(id) {
    await apiPost('/workspace/switch', { id })
    await get().load()
    set(s => ({ treeCache: {}, mentionIndex: {}, treeVersion: s.treeVersion + 1 }))
  },
  async createWorkspace(name) {
    await apiPost('/workspace/create', { name })
    await get().load()
    set(s => ({ treeCache: {}, mentionIndex: {}, treeVersion: s.treeVersion + 1 }))
  },
  async renameWorkspace(id, name) {
    await apiPost('/workspace/rename', { id, name })
    await get().load()
  },
  async deleteWorkspace(id) {
    await apiPost('/workspace/delete', { id })
    await get().load()
    set(s => ({ treeCache: {}, mentionIndex: {}, treeVersion: s.treeVersion + 1 }))
  },
  async loadDir(rootId, relPath) {
    const key = rootId + ':' + relPath
    const items = await apiGet('/fs/tree?rootId=' + rootId + '&path=' + encodeURIComponent(relPath))
    set(s => ({ treeCache: { ...s.treeCache, [key]: items } }))
    return items
  },
  getDir(rootId, relPath) {
    return get().treeCache[rootId + ':' + relPath]
  },
  /** 按需加载某个根目录的扁平文件/目录索引（供 @ 引用补全触达任意层级） */
  async loadMentionIndex(rootId) {
    if (get().mentionIndex[rootId]) return get().mentionIndex[rootId]
    const index = await apiGet('/api/fs/index?rootId=' + encodeURIComponent(rootId))
    set(s => ({ mentionIndex: { ...s.mentionIndex, [rootId]: index } }))
    return index
  },
  /** 使某个目录及其子目录的缓存失效，并递增版本号触发重新加载 */
  invalidateTree(rootId, relPath = '') {
    set(s => {
      const prefix = rootId + ':'
      const cache = {}
      for (const [k, v] of Object.entries(s.treeCache)) {
        if (!k.startsWith(prefix)) {
          cache[k] = v
          continue
        }
        const dir = k.slice(prefix.length)
        if (!relPath || dir === relPath || dir.startsWith(relPath + '/')) continue
        cache[k] = v
      }
      const mentionIndex = { ...s.mentionIndex }
      delete mentionIndex[rootId]
      return { treeCache: cache, mentionIndex, treeVersion: s.treeVersion + 1 }
    })
  },
}))
