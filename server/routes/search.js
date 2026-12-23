/**
 * 跨文件搜索与替换路由。
 */
import {replaceAll, replaceOne, searchFiles} from '../search-service.js'

/**
 * 注册搜索相关接口。
 * @param {Object} app Express 应用
 */
export function registerSearchRoutes(app) {
    /** 跨文件搜索，结果按文件分组 */
    app.post('/api/fs/search', async (req, res) => {
        try {
            res.json(await searchFiles(req.body || {}))
        } catch (e) {
            res.status(400).json({error: e.message})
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
