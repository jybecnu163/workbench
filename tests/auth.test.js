import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import express from 'express'
import { PORT } from '../server/config.js'

const originalCwd = process.cwd()
const originalConfigDir = process.env.WORKBENCH_CONFIG_DIR
let tmp
let token
let authMiddleware
let initAuth
let getToken
let registerHealthRoutesStub

before(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'wb-auth-'))
  process.chdir(tmp)
  process.env.WORKBENCH_CONFIG_DIR = path.join(tmp, 'config')
  const mod = await import('../server/auth.js')
  authMiddleware = mod.authMiddleware
  initAuth = mod.initAuth
  getToken = mod.getToken
  const { registerHealthRoutes } = await import('../server/routes/health.js')
  registerHealthRoutesStub = registerHealthRoutes
  token = await initAuth()
})

after(async () => {
  process.chdir(originalCwd)
  if (originalConfigDir === undefined) delete process.env.WORKBENCH_CONFIG_DIR
  else process.env.WORKBENCH_CONFIG_DIR = originalConfigDir
  await fs.rm(tmp, { recursive: true, force: true })
})

function request(server, pathname, { host, origin, token: tok } = {}) {
  return new Promise((resolve, reject) => {
    const headers = {}
    if (host !== undefined) headers.Host = host
    if (origin !== undefined) headers.Origin = origin
    if (tok !== undefined) headers['X-Workbench-Token'] = tok
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port: server.address().port,
        path: pathname,
        method: 'GET',
        headers,
      },
      res => {
        let body = ''
        res.on('data', c => (body += c))
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }))
      }
    )
    req.on('error', reject)
    req.end()
  })
}

describe('本机鉴权 authMiddleware', () => {
  let server

  before(async () => {
    const app = express()
    app.use(authMiddleware)
    registerHealthRoutesStub(app)
    app.get('/api/*', (req, res) => res.json({ ok: true }))
    server = http.createServer(app)
    await new Promise(r => server.listen(0, '127.0.0.1', r))
  })

  after(async () => {
    await new Promise(r => server.close(r))
  })

  const localHost = '127.0.0.1:' + PORT
  const devOrigin = 'http://localhost:5173'

  it('health 在本机 Host 下返回 token', async () => {
    const res = await request(server, '/api/health', { host: localHost, origin: devOrigin })
    assert.equal(res.status, 200)
    assert.equal(JSON.parse(res.body).token, token)
    assert.equal(res.headers['access-control-allow-origin'], devOrigin)
  })

  it('拒绝伪造 Host（DNS rebinding）', async () => {
    const res = await request(server, '/api/health', { host: 'evil.com:3001' })
    assert.equal(res.status, 403)
  })

  it('拒绝跨站 Origin', async () => {
    const res = await request(server, '/api/health', {
      host: localHost,
      origin: 'http://evil.com',
    })
    assert.equal(res.status, 403)
  })

  it('无 token 访问受保护接口返回 401', async () => {
    const res = await request(server, '/api/fs/tree', { host: localHost })
    assert.equal(res.status, 401)
  })

  it('携带正确 token 访问受保护接口返回 200', async () => {
    const res = await request(server, '/api/fs/tree', {
      host: localHost,
      origin: devOrigin,
      token,
    })
    assert.equal(res.status, 200)
  })

  it('支持查询参数形式传递 token（EventSource/WS）', async () => {
    const res = await request(server, '/api/events?token=' + token, { host: localHost })
    assert.equal(res.status, 200)
  })

  it('token 重启后复用（持久化）', async () => {
    assert.equal(getToken(), token)
    const again = await initAuth()
    assert.equal(again, token)
  })
})
