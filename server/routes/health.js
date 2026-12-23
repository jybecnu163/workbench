/**
 * 健康检查路由。
 * 用于确认后端服务是否正常运行。
 */
export function registerHealthRoutes(app) {
    app.get('/api/health', (req, res) => res.json({ok: true}))
}
