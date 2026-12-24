/**
 * 后端入口：装配 Express 应用、注册路由、启动文件监听与服务。
 * 具体业务逻辑均拆分到 config / routes / services 子模块中。
 */
import express from 'express'
import path from 'path'
import { fileURLToPath } from 'url'
import { existsSync } from 'fs'
import { PORT } from './config.js'
import { initAuth, authMiddleware } from './auth.js'
import { requestLogger } from './logger.js'
import { installShutdownHandlers, registerCleanup } from './shutdown.js'
import { getWorkspace } from './workspace.js'
import { watchAll } from './watcher.js'
import { registerHealthRoutes } from './routes/health.js'
import { registerGitRoutes } from './routes/git.js'
import { registerWorkspaceRoutes } from './routes/workspace.js'
import { registerFsRoutes } from './routes/fs.js'
import { registerSearchRoutes } from './routes/search.js'
import { registerEventRoutes } from './routes/events.js'
import { registerAiRoutes } from './routes/ai.js'
import { registerTerminalWs } from './routes/terminal.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const app = express()

// 请求日志（含被鉴权拒绝的请求）与本机鉴权，并解析较大 JSON 请求体（AI 写入文件需要）
app.use(requestLogger)
app.use(authMiddleware)
app.use(express.json({ limit: '10mb' }))

// 按模块注册 API 路由
registerHealthRoutes(app)
registerGitRoutes(app)
registerWorkspaceRoutes(app)
registerFsRoutes(app)
registerSearchRoutes(app)
registerEventRoutes(app)
registerAiRoutes(app)

// 生产模式：若存在构建产物，则托管静态资源并兜底返回 index.html
const distDir = path.resolve(__dirname, '../dist')
if (existsSync(distDir)) {
    app.use(express.static(distDir))
    app.use((req, res) => {
        if (req.path.startsWith('/api')) {
            return res.status(404).json({ error: 'Not found' })
        }
        res.sendFile(path.join(distDir, 'index.html'))
    })
}

// 初始化鉴权 token，启动服务，挂载本地终端 WebSocket，并根据工作目录配置启动文件监听
await initAuth()
const server = app.listen(PORT, '127.0.0.1', async () => {
    console.log('[server] http://127.0.0.1:' + PORT)
    const ws = await getWorkspace()
    watchAll(ws.roots)
    console.log('[server] watching ' + ws.roots.length + ' root(s)')
})
registerTerminalWs(server)
installShutdownHandlers()
// 最后关闭 HTTP server，确保监听句柄在退出前释放
registerCleanup(
    () =>
        new Promise(resolve => {
            if (!server.listening) return resolve()
            server.close(() => resolve())
            // 强制断开 SSE 等长连接，避免 server.close 无限等待
            server.closeIdleConnections?.()
            server.closeAllConnections?.()
        })
)
