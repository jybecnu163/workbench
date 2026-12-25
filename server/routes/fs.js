/**
 * 文件服务路由。
 * 对外暴露目录浏览、目录树、文件读写与删除接口。
 */
import { createReadStream } from 'fs'
import path from 'path'
import {
    browseDir,
    createDir,
    deleteFile,
    deletePath,
    FileConflictError,
    listDir,
    listIndex,
    readFile,
    renamePath,
    resolveFilePath,
    writeFile,
} from '../fs-service.js'
import { openTerminal } from '../terminal-service.js'

/** 常见图片扩展名到 MIME 类型的映射 */
const IMAGE_MIME = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
    '.bmp': 'image/bmp',
    '.ico': 'image/x-icon',
    '.svg': 'image/svg+xml',
    '.avif': 'image/avif',
}

/**
 * 注册文件相关接口。
 * @param {Object} app Express 应用
 */
export function registerFsRoutes(app) {
    /** 浏览任意目录（用于添加工作目录弹窗） */
    app.get('/api/fs/browse', async (req, res) => {
        try {
            res.json(await browseDir(req.query.path))
        } catch (e) {
            res.status(400).json({ error: e.message })
        }
    })

    /** 列出授权工作目录下的子目录/文件 */
    app.get('/api/fs/tree', async (req, res) => {
        try {
            res.json(await listDir(req.query.rootId, req.query.path || ''))
        } catch (e) {
            res.status(400).json({ error: e.message })
        }
    })

    /** 列出授权工作目录的全部文件与目录相对路径（供 @ 引用补全） */
    app.get('/api/fs/index', async (req, res) => {
        try {
            res.json(await listIndex(req.query.rootId))
        } catch (e) {
            res.status(400).json({ error: e.message })
        }
    })

    /** 读取文件内容 */
    app.get('/api/fs/file', async (req, res) => {
        try {
            const content = await readFile(req.query.rootId, req.query.path)
            res.json({ content })
        } catch (e) {
            res.status(400).json({ error: e.message })
        }
    })

    /** 读取图片文件，以二进制流返回并设置正确的 Content-Type */
    app.get('/api/fs/image', async (req, res) => {
        try {
            const full = await resolveFilePath(req.query.rootId, req.query.path)
            const ext = path.extname(full).toLowerCase()
            res.setHeader('Content-Type', IMAGE_MIME[ext] || 'application/octet-stream')
            createReadStream(full).pipe(res)
        } catch (e) {
            res.status(400).json({ error: e.message })
        }
    })

    /** 创建或覆盖文件；带 expectedContent 时执行保存冲突检测 */
    app.put('/api/fs/file', async (req, res) => {
        try {
            await writeFile(req.body.rootId, req.body.path, req.body.content, req.body.expectedContent)
            res.json({ ok: true })
        } catch (e) {
            if (e instanceof FileConflictError) {
                return res.status(409).json({
                    error: e.message,
                    code: e.code,
                    diskContent: e.diskContent,
                })
            }
            res.status(400).json({ error: e.message })
        }
    })

    /** 删除文件 */
    app.delete('/api/fs/file', async (req, res) => {
        try {
            await deleteFile(req.body.rootId, req.body.path)
            res.json({ ok: true })
        } catch (e) {
            res.status(400).json({ error: e.message })
        }
    })

    /** 创建目录（含多级父目录） */
    app.post('/api/fs/dir', async (req, res) => {
        try {
            await createDir(req.body.rootId, req.body.path)
            res.json({ ok: true })
        } catch (e) {
            res.status(400).json({ error: e.message })
        }
    })

    /** 重命名或移动文件/目录 */
    app.post('/api/fs/rename', async (req, res) => {
        try {
            await renamePath(req.body.rootId, req.body.path, req.body.newPath)
            res.json({ ok: true })
        } catch (e) {
            res.status(400).json({ error: e.message })
        }
    })

    /** 删除文件或目录（目录递归删除） */
    app.delete('/api/fs/path', async (req, res) => {
        try {
            await deletePath(req.body.rootId, req.body.path)
            res.json({ ok: true })
        } catch (e) {
            res.status(400).json({ error: e.message })
        }
    })

    /** 获取文件/目录的规范化绝对路径（供复制路径使用） */
    app.get('/api/fs/absolute', async (req, res) => {
        try {
            const absolute = await resolveFilePath(req.query.rootId, req.query.path || '')
            res.json({ absolute })
        } catch (e) {
            res.status(400).json({ error: e.message })
        }
    })

    /** 在系统终端中打开指定目录 */
    app.post('/api/fs/open-terminal', async (req, res) => {
        try {
            await openTerminal(req.body.rootId, req.body.path || '')
            res.json({ ok: true })
        } catch (e) {
            res.status(400).json({ error: e.message })
        }
    })
}
