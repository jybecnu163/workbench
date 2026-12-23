/**
 * AI 路由。
 * 对外暴露模型列表查询与流式对话接口。
 */
import {chatStream, listModels} from '../ai/index.js'

/**
 * 注册 AI 相关接口。
 * @param {Object} app Express 应用
 */
export function registerAiRoutes(app) {
    /** 获取 Ollama 本地模型列表 */
    app.get('/api/ai/models', async (req, res) => {
        res.json(await listModels())
    })

    /** 流式对话：思考、回答与工具事件都通过 SSE 返回 */
    app.post('/api/ai/chat', async (req, res) => {
        try {
            await chatStream(req.body, res)
        } catch (e) {
            res.status(500).json({error: e.message})
        }
    })
}
