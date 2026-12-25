/**
 * SSE 事件路由。
 * 把工作目录的文件变化、新增、删除事件推送给前端，前端据此刷新状态。
 */
import { events } from '../watcher.js'
import { registerCleanup } from '../shutdown.js'

/** 活跃的 SSE 响应集合，退出时统一关闭 */
const clients = new Set()
registerCleanup(() => {
    for (const res of clients) {
        try {
            res.end()
        } catch {}
    }
    clients.clear()
})

/**
 * 注册 /api/events 接口。
 * @param {Object} app Express 应用
 */
export function registerEventRoutes(app) {
    app.get('/api/events', (req, res) => {
        res.setHeader('Content-Type', 'text/event-stream')
        res.setHeader('Cache-Control', 'no-cache')
        res.setHeader('Connection', 'keep-alive')
        if (res.flushHeaders) res.flushHeaders()

        // 每个事件对应一个 SSE event 名，前端按名字分别监听
        const onFileChange = data => res.write('event: file-change\ndata: ' + JSON.stringify(data) + '\n\n')
        const onRootAdded = data => res.write('event: root-added\ndata: ' + JSON.stringify(data) + '\n\n')
        const onRootRemoved = data => res.write('event: root-removed\ndata: ' + JSON.stringify(data) + '\n\n')

        events.on('file-change', onFileChange)
        events.on('root-added', onRootAdded)
        events.on('root-removed', onRootRemoved)
        clients.add(res)

        // 定期发送注释行，避免代理或浏览器长时间空闲断开连接
        const ping = setInterval(() => res.write(': ping\n\n'), 30000)

        const onGitChange = data => res.write('event: git-change\ndata: ' + JSON.stringify(data) + '\n\n')

        events.on('git-change', onGitChange)

        // 连接关闭时务必解绑监听，防止内存泄漏
        req.on('close', () => {
            events.off('git-change', onGitChange)
            clearInterval(ping)
            clients.delete(res)
            events.off('file-change', onFileChange)
            events.off('root-added', onRootAdded)
            events.off('root-removed', onRootRemoved)
        })
    })
}
