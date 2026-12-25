/**
 * 工作目录与多工作区管理路由。
 * 负责目录的增删改查、工作区切换，并在变更时同步文件监听与 SSE 广播。
 */
import {
    addRoot,
    createWorkspace,
    deleteWorkspace,
    getWorkspace,
    removeRoot,
    renameWorkspace,
    switchWorkspace,
    updateRoot,
} from '../workspace.js'
import { events, unwatchRoot, watchRoot, watchGitMeta, unwatchGitMeta } from '../watcher.js'

/** 对比切换前后的根目录集合，同步文件监听 */
function syncWatchers(before, after) {
    const beforeIds = new Set(before.roots.map(r => r.id))
    const afterIds = new Set(after.roots.map(r => r.id))
    for (const r of before.roots) if (!afterIds.has(r.id)) unwatchRoot(r.id)
    for (const r of after.roots) if (!beforeIds.has(r.id)) watchRoot(r)
}

/**
 * 注册工作目录相关接口。
 * @param {Object} app Express 应用
 */
export function registerWorkspaceRoutes(app) {
    /** 获取完整工作区配置 */
    app.get('/api/workspace', async (req, res) => {
        try {
            res.json(await getWorkspace())
        } catch (e) {
            res.status(500).json({ error: e.message })
        }
    })

    /** 新增工作目录：写配置 + 启动监听 + 广播事件 */
    app.post('/api/workspace/roots', async (req, res) => {
        try {
            const root = await addRoot(req.body)
            watchRoot(root)
            watchGitMeta(root)
            events.emit('root-added', root)
            res.json(root)
        } catch (e) {
            res.status(400).json({ error: e.message })
        }
    })

    /** 更新工作目录属性 */
    app.patch('/api/workspace/roots/:id', async (req, res) => {
        try {
            res.json(await updateRoot(req.params.id, req.body))
        } catch (e) {
            res.status(400).json({ error: e.message })
        }
    })

    /** 删除工作目录：停止监听 + 广播事件 */
    app.delete('/api/workspace/roots/:id', async (req, res) => {
        try {
            await removeRoot(req.params.id)
            unwatchRoot(req.params.id)
            unwatchGitMeta(req.params.id)
            events.emit('root-removed', { id: req.params.id })
            res.json({ ok: true })
        } catch (e) {
            res.status(400).json({ error: e.message })
        }
    })

    /** 切换工作区：同步监听与前端状态 */
    app.post('/api/workspace/switch', async (req, res) => {
        try {
            const before = await getWorkspace()
            const after = await switchWorkspace(req.body?.id)
            syncWatchers(before, after)
            events.emit('workspace-switched', after)
            res.json(after)
        } catch (e) {
            res.status(400).json({ error: e.message })
        }
    })

    /** 新建并切换到工作区 */
    app.post('/api/workspace/create', async (req, res) => {
        try {
            const before = await getWorkspace()
            const after = await createWorkspace(req.body?.name)
            syncWatchers(before, after)
            events.emit('workspace-switched', after)
            res.json(after)
        } catch (e) {
            res.status(400).json({ error: e.message })
        }
    })

    /** 重命名工作区 */
    app.post('/api/workspace/rename', async (req, res) => {
        try {
            const result = await renameWorkspace(req.body?.id, req.body?.name)
            events.emit('workspace-renamed', result)
            res.json(result)
        } catch (e) {
            res.status(400).json({ error: e.message })
        }
    })

    /** 删除工作区 */
    app.post('/api/workspace/delete', async (req, res) => {
        try {
            const before = await getWorkspace()
            const after = await deleteWorkspace(req.body?.id)
            syncWatchers(before, after)
            events.emit('workspace-switched', after)
            res.json(after)
        } catch (e) {
            res.status(400).json({ error: e.message })
        }
    })
}
