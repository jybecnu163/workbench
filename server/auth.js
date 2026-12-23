/**
 * 本机 API 鉴权与 Host/CORS 防护。
 * 三层防护：Host 白名单（阻断 DNS rebinding）+ Origin/CORS 收紧（阻断跨站）
 * + 随机 token（纵深防御，仅本机白名单可通过 /api/health 获取）。
 */
import crypto from 'crypto'
import fs from 'fs/promises'
import path from 'path'
import {PORT} from './config.js'

const TOKEN_FILE = path.resolve(process.cwd(), 'data', 'auth-token')
let token = ''

/** 生成本机 token 并持久化，重启后复用，避免前端会话失效 */
export async function initAuth() {
    try {
        token = (await fs.readFile(TOKEN_FILE, 'utf-8')).trim()
    } catch {
    }
    if (!token) {
        token = crypto.randomBytes(24).toString('hex')
        await fs.mkdir(path.dirname(TOKEN_FILE), {recursive: true})
        await fs.writeFile(TOKEN_FILE, token, {mode: 0o600})
    }
    return token
}

/** 获取当前 token，供 /api/health 下发 */
export function getToken() {
    return token
}

function allowedHost(host) {
    if (!host) return false
    const h = host.toLowerCase()
    return (
        h === '127.0.0.1:' + PORT ||
        h === 'localhost:' + PORT ||
        h === '[::1]:' + PORT
    )
}

function allowedOrigin(origin) {
    if (!origin) return true
    return (
        origin === 'http://127.0.0.1:' + PORT ||
        origin === 'http://localhost:' + PORT ||
        origin === 'http://localhost:5173' ||
        origin === 'http://127.0.0.1:5173'
    )
}

/**
 * Express 中间件：校验 Host/Origin，设置精确 CORS 头，并校验 token。
 * /api/health 例外（用于前端 bootstrap 获取 token），但仍受 Host/Origin 校验。
 */
export function authMiddleware(req, res, next) {
    if (!allowedHost(req.headers.host)) {
        return res.status(403).json({error: 'Forbidden host'})
    }
    const origin = req.headers.origin
    if (!allowedOrigin(origin)) {
        return res.status(403).json({error: 'Forbidden origin'})
    }
    if (origin) {
        res.setHeader('Access-Control-Allow-Origin', origin)
        res.setHeader('Vary', 'Origin')
        res.setHeader(
            'Access-Control-Allow-Headers',
            'Content-Type, X-Workbench-Token'
        )
        res.setHeader(
            'Access-Control-Allow-Methods',
            'GET, POST, PUT, PATCH, DELETE, OPTIONS'
        )
    }
    if (req.method === 'OPTIONS') return res.status(204).end()

    if (req.path === '/api/health') return next()

    const provided =
        req.headers['x-workbench-token'] ||
        new URL(req.url, 'http://127.0.0.1').searchParams.get('token')
    if (!token || provided !== token) {
        return res.status(401).json({error: 'Unauthorized'})
    }
    next()
}

/**
 * WebSocket 升级校验，供终端路由复用。
 * @returns {boolean} 是否允许建立连接
 */
export function authorizeUpgrade(req, socket) {
    if (!allowedHost(req.headers.host) || !allowedOrigin(req.headers.origin)) {
        socket.destroy()
        return false
    }
    let url
    try {
        url = new URL(req.url, 'http://127.0.0.1')
    } catch {
        socket.destroy()
        return false
    }
    if (!token || url.searchParams.get('token') !== token) {
        socket.destroy()
        return false
    }
    return true
}
