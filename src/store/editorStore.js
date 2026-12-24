import {create} from 'zustand'
import {apiGet, apiPut} from '../api.js'
import {isLargeContent} from '../editor/large-file.js'

function notify(message, type = 'info') {
    if (typeof window === 'undefined') return
    window.dispatchEvent(new CustomEvent('workbench:notify', {detail: {type, message}}))
}

const TABS_KEY = 'workbench.editor.tabs'

function loadEditor() {
    try {
        const raw = localStorage.getItem(TABS_KEY)
        if (!raw) return {tabs: [], activeKey: null}
        const parsed = JSON.parse(raw)
        if (!parsed || !Array.isArray(parsed.tabs)) {
            return {tabs: [], activeKey: null}
        }
        // 只恢复标签元数据，不持久化文件内容；内容在启动后由 hydrateTabs 从磁盘重载
        const tabs = parsed.tabs
            .filter(t => t && typeof t.key === 'string' && typeof t.rootId === 'string' && typeof t.path === 'string')
            .map(t => ({
                key: t.key,
                rootId: t.rootId,
                path: t.path,
                name: t.name || t.path.split('/').pop(),
                content: '',
                diskContent: '',
                dirty: false,
                isImage: !!t.isImage,
                language: t.language || detectLang(t.name || t.path),
                reloadVersion: 0,
                conflict: null,
                largeFile: false,
                hydrated: false,
            }))
        const activeKey = tabs.some(t => t.key === parsed.activeKey) ? parsed.activeKey : tabs[0]?.key || null
        return {tabs, activeKey}
    } catch {
        return {tabs: [], activeKey: null}
    }
}

const initialEditor = loadEditor()

const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'ico', 'svg', 'avif'])

function isImage(name) {
    return IMAGE_EXTS.has(name.split('.').pop()?.toLowerCase())
}

function detectLang(name) {
    const ext = name.split('.').pop()?.toLowerCase()
    const map = {
        js: 'javascript',
        jsx: 'javascript',
        ts: 'javascript',
        tsx: 'javascript',
        mjs: 'javascript',
        json: 'json',
        md: 'markdown',
        py: 'python',
        html: 'html',
        css: 'css',
    }
    return map[ext] || 'text'
}

/** 记录正在保存的内容，用于区分自身写盘触发的 file-change 与外部修改 */
const pendingSaves = new Map()
/** 同一 tab 的磁盘校验串行化，避免并发事件导致重复弹窗 */
const inflightChecks = new Map()

export const useEditorStore = create((set, get) => ({
    tabs: initialEditor.tabs,
    activeKey: initialEditor.activeKey,
    pendingJump: null,
    async openFile(rootId, relPath, line) {
        const key = rootId + ':' + relPath
        const existing = get().tabs.find(t => t.key === key)
        if (existing) {
            set({
                activeKey: key,
                pendingJump: line ? {key, line, ts: Date.now()} : null,
            })
            return
        }
        const name = relPath.split('/').pop()
        const image = isImage(name)
        const content = image
            ? ''
            : (await apiGet('/fs/file?rootId=' + rootId + '&path=' + encodeURIComponent(relPath))).content
        const largeFile = !image && isLargeContent(content)
        const tab = {
            key,
            rootId,
            path: relPath,
            name,
            content,
            diskContent: content,
            dirty: false,
            isImage: image,
            language: detectLang(name),
            reloadVersion: 0,
            conflict: null,
            largeFile,
            hydrated: true,
        }
        set(s => ({
            tabs: [...s.tabs, tab],
            activeKey: key,
            pendingJump: line ? {key, line, ts: Date.now()} : null,
        }))
        if (largeFile) notify('大文件（' + name + '）已以只读精简模式打开')
    },
    /** 为从 localStorage 恢复的标签从磁盘加载内容；读取失败的标签自动移除 */
    async hydrateTabs() {
        const pending = get().tabs.filter(t => !t.hydrated)
        for (const tab of pending) {
            if (tab.isImage) {
                set(s => ({
                    tabs: s.tabs.map(t => (t.key === tab.key ? {...t, hydrated: true} : t)),
                }))
                continue
            }
            try {
                const data = await apiGet(
                    '/fs/file?rootId=' + encodeURIComponent(tab.rootId) + '&path=' + encodeURIComponent(tab.path),
                    {silent: true}
                )
                const content = data.content
                set(s => ({
                    tabs: s.tabs.map(t =>
                        t.key === tab.key
                            ? {
                                ...t,
                                content,
                                diskContent: content,
                                dirty: false,
                                conflict: null,
                                largeFile: isLargeContent(content),
                                hydrated: true,
                            }
                            : t
                    ),
                }))
            } catch {
                get().close(tab.key)
            }
        }
    },
    setActive(key) {
        set({activeKey: key})
    },
    updateContent(key, content) {
        set(s => ({
            tabs: s.tabs.map(t => (t.key === key ? {...t, content, dirty: true} : t)),
        }))
    },
    /**
     * 保存文件。默认携带 expectedContent 做乐观并发校验，
     * 冲突时不覆盖磁盘，而是记录 conflict 让用户选择处理方式。
     * @param {string} key 标签 key
     * @param {{force?: boolean}} [options] force=true 表示强制覆盖磁盘
     */
    async save(key, {force = false} = {}) {
        const tab = get().tabs.find(t => t.key === key)
        if (!tab) return {ok: false}
        const sentContent = tab.content
        pendingSaves.set(key, sentContent)
        try {
            await apiPut('/fs/file', {
                rootId: tab.rootId,
                path: tab.path,
                content: sentContent,
                ...(force ? {} : {expectedContent: tab.diskContent}),
            })
            const latest = get().tabs.find(t => t.key === key)
            if (!latest) return {ok: true}
            // 兜底清理：避免 SSE 事件丢失时 pendingSaves 长期残留
            const fallbackTimer = setTimeout(() => {
                if (pendingSaves.get(key) === sentContent) pendingSaves.delete(key)
            }, 5000)
            fallbackTimer?.unref?.()
            set(s => ({
                tabs: s.tabs.map(t =>
                    t.key === key
                        ? {
                            ...t,
                            diskContent: sentContent,
                            dirty: t.content !== sentContent,
                            conflict: null,
                            largeFile: isLargeContent(sentContent),
                        }
                        : t
                ),
            }))
            return {ok: true}
        } catch (e) {
            if (e.status === 409 && e.data?.code === 'FILE_CONFLICT') {
                get().markConflict(key, e.data.diskContent)
                return {ok: false, conflict: true, diskContent: e.data.diskContent}
            }
            throw e
        } finally {
            if (pendingSaves.get(key) === sentContent) pendingSaves.delete(key)
        }
    },
    /** 标记某个标签存在外部修改冲突 */
    markConflict(key, diskContent, deleted = false, source = 'external') {
        set(s => ({
            tabs: s.tabs.map(t => (t.key === key ? {...t, conflict: {diskContent, deleted, source}} : t)),
        }))
    },
    /** 从磁盘内容重载标签（无本地未保存更改时自动执行） */
    reloadFromDisk(key, diskContent) {
        set(s => ({
            tabs: s.tabs.map(t =>
                t.key === key
                    ? {
                        ...t,
                        content: diskContent,
                        diskContent,
                        dirty: false,
                        conflict: null,
                        largeFile: isLargeContent(diskContent),
                        reloadVersion: (t.reloadVersion || 0) + 1,
                    }
                    : t
            ),
        }))
    },
    /** 处理 SSE file-change：无脏数据自动重载，有脏数据标记冲突；source 区分 AI 写盘与外部修改 */
    handleExternalChange(rootId, relPath, source = 'external') {
        if (!relPath) return Promise.resolve({action: 'ignored'})
        const key = rootId + ':' + relPath
        if (inflightChecks.has(key)) return inflightChecks.get(key)
        const task = (async () => {
            const tab = get().tabs.find(t => t.key === key)
            if (!tab) return {action: 'ignored'}

            const pending = pendingSaves.get(key)
            let diskContent = null
            let deleted = false
            try {
                const data = await apiGet(
                    '/fs/file?rootId=' + encodeURIComponent(rootId) + '&path=' + encodeURIComponent(relPath),
                    {silent: true}
                )
                diskContent = data.content
            } catch (e) {
                if (e.status === 400 || e.status === 404) deleted = true
                else return {action: 'ignored'}
            }

            // 自身保存触发的事件：只更新基线，不当作冲突
            if (pending !== undefined && diskContent === pending) {
                pendingSaves.delete(key)
                set(s => ({
                    tabs: s.tabs.map(t =>
                        t.key === key
                            ? {
                                ...t,
                                diskContent: pending,
                                dirty: t.content !== pending,
                                conflict: null,
                                largeFile: isLargeContent(pending),
                            }
                            : t
                    ),
                }))
                return {action: 'self-save'}
            }

            if (tab.isImage) {
                set(s => ({
                    tabs: s.tabs.map(t => (t.key === key ? {...t, reloadVersion: (t.reloadVersion || 0) + 1} : t)),
                }))
                return {action: 'reloaded'}
            }

            // 读磁盘期间用户可能已编辑，使用最新标签状态判断脏标记
            const latest = get().tabs.find(t => t.key === key)
            if (!latest) return {action: 'ignored'}

            if (!deleted && diskContent === latest.diskContent) {
                return {action: 'unchanged'}
            }
            if (deleted && latest.conflict?.deleted) return {action: 'conflict'}

            if (!latest.dirty) {
                if (deleted) {
                    get().close(key)
                    return {action: 'closed'}
                }
                get().reloadFromDisk(key, diskContent)
                if (source === 'ai' && typeof window !== 'undefined') {
                    window.dispatchEvent(
                        new CustomEvent('workbench:notify', {
                            detail: {
                                type: 'info',
                                message: 'AI 已更新此文件：' + latest.name,
                            },
                        })
                    )
                }
                return {action: 'reloaded'}
            }

            get().markConflict(key, diskContent, deleted, source)
            return {action: 'conflict'}
        })().finally(() => inflightChecks.delete(key))
        inflightChecks.set(key, task)
        return task
    },
    /** 页面加载后对已恢复的标签做一次磁盘同步检查 */
    async reconcileAllTabs() {
        const list = get().tabs.map(t => ({rootId: t.rootId, path: t.path}))
        for (const item of list) {
            await get().handleExternalChange(item.rootId, item.path)
        }
    },
    /** 解决冲突：keep-local 用本地内容覆盖磁盘，use-disk 放弃本地修改 */
    async resolveConflict(key, choice) {
        const tab = get().tabs.find(t => t.key === key)
        if (!tab || !tab.conflict) return {ok: false}
        if (choice === 'keep-local') return await get().save(key, {force: true})
        if (choice === 'use-disk') {
            if (tab.conflict.deleted) get().close(key)
            else get().reloadFromDisk(key, tab.conflict.diskContent)
            return {ok: true}
        }
        return {ok: false}
    },
    close(key) {
        get().closeTabs([key])
    },
    /** 批量关闭标签，并在当前激活标签被关闭时切换到右侧最近标签或最后一个 */
    closeTabs(keys) {
        const closing = new Set(keys)
        if (closing.size === 0) return
        set(s => {
            const tabs = s.tabs.filter(t => !closing.has(t.key))
            let activeKey = s.activeKey
            if (closing.has(activeKey)) {
                const idx = s.tabs.findIndex(t => t.key === activeKey)
                const right = s.tabs.slice(idx + 1).find(t => !closing.has(t.key))
                activeKey = (right || tabs[tabs.length - 1])?.key || null
            }
            return {tabs, activeKey}
        })
    },
    /** 按路径关闭已打开的标签（文件/目录被删除时调用） */
    closeByPath(rootId, relPath) {
        const key = rootId + ':' + relPath
        set(s => {
            const tabs = s.tabs.filter(t => t.key !== key && !t.key.startsWith(key + '/'))
            let activeKey = s.activeKey
            if (activeKey === key || activeKey.startsWith(key + '/')) {
                activeKey = tabs[tabs.length - 1]?.key || null
            }
            return {tabs, activeKey}
        })
    },
    /** 同步已打开标签的路径（文件/目录被重命名时调用） */
    renameByPath(rootId, oldRelPath, newRelPath, newName) {
        const oldPrefix = rootId + ':' + oldRelPath
        const newPrefix = rootId + ':' + newRelPath
        const mapKey = key =>
            key === oldPrefix ? newPrefix : key.startsWith(oldPrefix + '/') ? newPrefix + key.slice(oldPrefix.length) : key
        set(s => ({
            tabs: s.tabs.map(t => {
                const nextKey = mapKey(t.key)
                if (nextKey === t.key) return t
                return {
                    ...t,
                    key: nextKey,
                    path: newRelPath + t.path.slice(oldRelPath.length),
                    name: t.key === oldPrefix && newName ? newName : t.name,
                }
            }),
            activeKey: s.activeKey ? mapKey(s.activeKey) : null,
        }))
    },
}))

/** 只持久化标签元数据，避免大文件内容撑爆 localStorage 配额 */
export function serializeEditor() {
    const {tabs, activeKey} = useEditorStore.getState()
    const meta = tabs.map(t => ({
        key: t.key,
        rootId: t.rootId,
        path: t.path,
        name: t.name,
        isImage: !!t.isImage,
        language: t.language,
    }))
    return JSON.stringify({tabs: meta, activeKey})
}

let saveTimer = null

function saveEditor() {
    try {
        localStorage.setItem(TABS_KEY, serializeEditor())
    } catch (e) {
        console.warn('[editorStore] 持久化标签失败：', e)
        if (typeof window !== 'undefined') {
            window.dispatchEvent(
                new CustomEvent('workbench:notify', {
                    detail: {type: 'error', message: '保存标签状态失败：本地存储空间不足'},
                })
            )
        }
    }
}

useEditorStore.subscribe((state, prev) => {
    if (state.tabs === prev.tabs && state.activeKey === prev.activeKey) return
    clearTimeout(saveTimer)
    saveTimer = setTimeout(saveEditor, 100)
})
if (typeof window !== 'undefined') {
    window.addEventListener('beforeunload', saveEditor)
}
