/**
 * 工作目录管理路由。
 * 负责目录的增删改查，并在增删时同步文件监听与 SSE 广播。
 */
import { addRoot, getWorkspace, removeRoot, updateRoot } from '../workspace.js'
import { events, unwatchRoot, watchRoot } from '../watcher.js'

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
            events.emit('root-removed', { id: req.params.id })
            res.json({ ok: true })
        } catch (e) {
            res.status(400).json({ error: e.message })
        }
    })
}
