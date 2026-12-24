/**
 * 跨文件搜索与替换路由。
 */
import {replaceAll, replaceOne, searchFiles} from '../search-service.js'

/**
 * 注册搜索相关接口。
 * @param {Object} app Express 应用
 */
export function registerSearchRoutes(app) {
    /** 跨文件搜索，结果按文件分组；客户端断开时中止扫描 */
    app.post('/api/fs/search', async (req, res) => {
        try {
            const result = await searchFiles(req.body || {}, () =>
                req.aborted || res.writableEnded
            )
            if (!res.writableEnded && !req.aborted) res.json(result)
        } catch (e) {
            if (!res.writableEnded) res.status(400).json({error: e.message})
        }
    })

    /** 单条替换或全部替换 */
    app.post('/api/fs/replace', async (req, res) => {
        try {
            const body = req.body || {}
            if (body.mode === 'one') {
                res.json(await replaceOne(body))
            } else {
                res.json(await replaceAll(body))
            }
        } catch (e) {
            res.status(400).json({error: e.message})
        }
    })
}
