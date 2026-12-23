/**
 * Git 状态路由。
 * 返回每个工作目录中文件对应的 Git 状态类别，供文件树着色。
 */
import {getWorkspace} from '../workspace.js'
import {gitStatusForRoot} from '../git-service.js'

/**
 * 注册 /api/git/status 接口。
 * @param {Object} app Express 应用
 */
export function registerGitRoutes(app) {
    app.get('/api/git/status', async (req, res) => {
        try {
            const workspace = await getWorkspace()
            // 并行查询所有工作目录，减少等待时间
            const entries = await Promise.all(
                workspace.roots.map(async (root) => [
                    root.id,
                    await gitStatusForRoot(root)
                ])
            )
            res.json(Object.fromEntries(entries))
        } catch (e) {
            res.status(500).json({error: e.message})
        }
    })
}
