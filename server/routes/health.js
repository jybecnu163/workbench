/**
 * 健康检查路由。
 * 用于确认后端服务是否正常运行，并向本机白名单页面下发鉴权 token。
 */
import { getToken } from '../auth.js'

export function registerHealthRoutes(app) {
    app.get('/api/health', (req, res) => res.json({ ok: true, token: getToken() }))
}
