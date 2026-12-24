/**
 * AI 路由。
 * 对外暴露模型列表查询与流式对话接口。
 */
import { chatStream, listModels } from '../ai/index.js'
import { approveProposal, discardProposal } from '../ai/proposals.js'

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
            let aborted = false
            res.on('close', () => {
                aborted = true
            })
            await chatStream(req.body, res, () => aborted || req.aborted || res.writableEnded)
        } catch (e) {
            res.status(500).json({ error: e.message })
        }
    })

    /** 批准并待确认提案（重新校验授权与只读约束后执行） */
    app.post('/api/ai/proposals/:id/approve', async (req, res) => {
        try {
            const result = await approveProposal(req.params.id, req.body?.context, req.body?.selectedHunkIds)
            if (!result.ok && /不存在|未授权|只读/.test(result.error || '')) {
                return res.status(400).json(result)
            }
            res.json(result)
        } catch (e) {
            res.status(500).json({ error: e.message })
        }
    })

    /** 丢弃待确认提案 */
    app.post('/api/ai/proposals/:id/discard', (req, res) => {
        res.json({ ok: discardProposal(req.params.id) })
    })
}
