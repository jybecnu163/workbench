/**
 * Git 状态与版本控制路由。
 * 返回每个工作目录中文件对应的 Git 状态类别供文件树着色，并提供 diff/暂存/提交接口。
 */
import { getWorkspace, getRoot } from '../workspace.js'
import { gitStatusForRoot } from '../git-service.js'
import { gitChanges, gitCommit, gitDiff, gitRestore, gitStage, gitUnstage } from '../git-actions.js'

/**
 * 注册 Git 相关接口。
 * @param {Object} app Express 应用
 */
export function registerGitRoutes(app) {
    app.get('/api/git/status', async (req, res) => {
        try {
            const workspace = await getWorkspace()
            // 并行查询所有工作目录，减少等待时间
            const entries = await Promise.all(
                workspace.roots.map(async root => [root.id, await gitStatusForRoot(root)])
            )
            res.json(Object.fromEntries(entries))
        } catch (e) {
            res.status(500).json({ error: e.message })
        }
    })

    async function withRoot(rootId, fn, res) {
        try {
            const root = await getRoot(rootId)
            if (!root) return res.status(400).json({ error: '未授权的工作目录' })
            res.json(await fn(root))
        } catch (e) {
            res.status(400).json({ error: e.message })
        }
    }

    app.get('/api/git/changes', (req, res) => withRoot(req.query.rootId, () => gitChanges(req.query.rootId), res))

    app.get('/api/git/diff', (req, res) =>
        withRoot(req.query.rootId, () => gitDiff(req.query.rootId, req.query.path || '', req.query.staged === '1'), res)
    )

    app.post('/api/git/stage', (req, res) =>
        withRoot(req.body?.rootId, () => gitStage(req.body.rootId, req.body?.paths), res)
    )

    app.post('/api/git/unstage', (req, res) =>
        withRoot(req.body?.rootId, () => gitUnstage(req.body.rootId, req.body?.paths), res)
    )

    app.post('/api/git/restore', (req, res) =>
        withRoot(req.body?.rootId, () => gitRestore(req.body.rootId, req.body?.paths), res)
    )

    app.post('/api/git/commit', (req, res) =>
        withRoot(req.body?.rootId, () => gitCommit(req.body.rootId, req.body?.message), res)
    )
}
