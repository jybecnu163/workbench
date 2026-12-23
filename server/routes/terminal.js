/**
 * 本地终端 WebSocket 路由。
 * 仅接受来自 127.0.0.1 的连接，与文件 API 的安全边界一致；
 * 终端进程以当前用户身份运行，不拼接用户命令，避免命令注入。
 */
import {WebSocketServer} from 'ws'
import {spawnTerminal} from '../pty-service.js'
import {saveTerminalState} from '../terminal-state.js'

/** 只接受本机回环地址连接 */
function isLocalAddress(addr) {
    return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1'
}

/** 仅允许浏览器本地开发/生产页面发起连接 */
function isLocalOrigin(origin) {
    if (!origin) return true
    try {
        const host = new URL(origin).hostname
        return host === 'localhost' || host === '127.0.0.1' || host === '[::1]'
    } catch {
        return false
    }
}

/**
 * 将终端 WebSocket 服务挂载到现有 HTTP server。
 * @param {Object} server Node HTTP server
 * @returns {WebSocketServer} WebSocket 服务实例
 */
export function registerTerminalWs(server) {
    const wss = new WebSocketServer({noServer: true, maxPayload: 256 * 1024})

    server.on('upgrade', (req, socket, head) => {
        let url
        try {
            url = new URL(req.url, 'http://127.0.0.1')
        } catch {
            return
        }
        if (url.pathname !== '/api/terminal/ws') return
        if (!isLocalAddress(req.socket.remoteAddress) || !isLocalOrigin(req.headers.origin)) {
            socket.destroy()
            return
        }
        wss.handleUpgrade(req, socket, head, (ws) => {
            wss.emit('connection', ws, req)
        })
    })

    wss.on('connection', async (ws, req) => {
        const url = new URL(req.url, 'http://127.0.0.1')
        let session
        try {
            session = await spawnTerminal({
                cols: Number(url.searchParams.get('cols')) || 80,
                rows: Number(url.searchParams.get('rows')) || 24
            })
        } catch (e) {
            send(ws, {type: 'error', message: '启动终端失败: ' + e.message})
            ws.close()
            return
        }
        const {proc, cwd, hook} = session

        let closed = false
        send(ws, {type: 'cwd', cwd})
        // 等 shell 提示符就绪后再注入 OSC 7 hook，避免与启动输出交错
        const hookTimer = hook
            ? setTimeout(() => {
                  if (!closed) proc.write(hook)
              }, 150)
            : null
        const onData = (data) => send(ws, {type: 'output', data})
        const onExit = (code) => send(ws, {type: 'exit', code})
        const dataSub = proc.onData(onData)
        const exitSub = proc.onExit(onExit)

        ws.on('message', (raw) => {
            let msg
            try {
                msg = JSON.parse(raw.toString())
            } catch {
                return
            }
            if (msg.type === 'input' && typeof msg.data === 'string') {
                proc.write(msg.data)
            } else if (msg.type === 'resize') {
                const cols = Math.max(20, Math.min(400, Number(msg.cols) || 80))
                const rows = Math.max(5, Math.min(200, Number(msg.rows) || 24))
                proc.resize(cols, rows)
                saveTerminalState({cols, rows}).catch(() => {})
            } else if (
                msg.type === 'cwd' &&
                typeof msg.cwd === 'string' &&
                msg.cwd.length < 1024
            ) {
                saveTerminalState({cwd: msg.cwd}).catch(() => {})
            }
        })

        const cleanup = () => {
            if (closed) return
            closed = true
            if (hookTimer) clearTimeout(hookTimer)
            dataSub.dispose()
            exitSub.dispose()
            if (proc.pid) proc.kill()
        }
        ws.on('close', cleanup)
        ws.on('error', cleanup)
    })

    return wss
}

function send(ws, payload) {
    if (ws.readyState === 1) ws.send(JSON.stringify(payload))
}
