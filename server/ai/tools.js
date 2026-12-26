// @ts-check
/**
 * AI 工具定义与执行。
 * 模型通过 Ollama 原生 tool_calls 或文本 JSON 调用这些工具，
 * 所有文件操作最终都受工作目录授权与只读限制约束。
 */

/**
 * @typedef {{id: string, path: string, name?: string, readOnly?: boolean, includeInAI?: boolean}} AuthRoot
 * @typedef {Record<string, any>} ToolArgs
 * @typedef {{rootId: string, path: string, name?: string}} AttachedFile
 * @typedef {{attachedFiles?: AttachedFile[]}} ToolContext
 */
import { deleteFile, listDir, readFile, readFileSlice, writeFile } from '../fs-service.js'
import { createProposal } from './proposals.js'
import { computeDiffHunks, buildDiff } from './diff.js'
import { markAiWrite } from './write-source.js'
import { runCommand, validateCommand } from './run-command.js'
import { findFilesForOpen } from './open-file.js'

/** 暴露给 Ollama 的函数签名（JSON Schema 描述） */
export const TOOLS = [
    {
        type: 'function',
        function: {
            name: 'list_dir',
            description: '列出某个授权工作目录下指定子目录中的文件和文件夹。path 为空表示工作目录根目录。',
            parameters: {
                type: 'object',
                properties: {
                    rootId: { type: 'string', description: '工作目录 ID，来自上下文中的 roots' },
                    path: { type: 'string', description: '相对工作目录的路径，空字符串表示根目录' },
                },
                required: ['rootId'],
            },
        },
    },
    {
        type: 'function',
        function: {
            name: 'read_file',
            description:
                '分段读取授权工作目录中的文本文件。大文件请使用 offset/limit 多次读取，返回 nextOffset 和 hasMore。',
            parameters: {
                type: 'object',
                properties: {
                    rootId: { type: 'string', description: '工作目录 ID' },
                    path: { type: 'string', description: '相对工作目录的文件路径' },
                    offset: { type: 'number', description: '起始字符偏移，默认 0' },
                    limit: { type: 'number', description: '本次读取字符数，默认 4000，最大 12000' },
                },
                required: ['rootId', 'path'],
            },
        },
    },
    {
        type: 'function',
        function: {
            name: 'write_file',
            description:
                '在授权工作目录中创建或覆盖文本文件；父目录不存在时会自动创建。修改代码时必须调用此工具写入完整内容，而不是只在对话中给出示例。',
            parameters: {
                type: 'object',
                properties: {
                    rootId: { type: 'string', description: '工作目录 ID' },
                    path: { type: 'string', description: '相对工作目录的文件路径' },
                    content: { type: 'string', description: '要写入的完整文本内容' },
                },
                required: ['rootId', 'path', 'content'],
            },
        },
    },
    {
        type: 'function',
        function: {
            name: 'patch_file',
            description: '对大文件做局部替换，无需传完整文件内容。find 必须在文件中唯一匹配，否则拒绝修改。',
            parameters: {
                type: 'object',
                properties: {
                    rootId: { type: 'string', description: '工作目录 ID' },
                    path: { type: 'string', description: '相对工作目录的文件路径' },
                    find: { type: 'string', description: '要替换的原始文本片段，必须唯一' },
                    replace: { type: 'string', description: '替换后的新文本' },
                },
                required: ['rootId', 'path', 'find', 'replace'],
            },
        },
    },
    {
        type: 'function',
        function: {
            name: 'delete_file',
            description: '删除授权工作目录中的一个文件（不能删除目录）。',
            parameters: {
                type: 'object',
                properties: {
                    rootId: { type: 'string', description: '工作目录 ID' },
                    path: { type: 'string', description: '相对工作目录的文件路径' },
                },
                required: ['rootId', 'path'],
            },
        },
    },
    {
        type: 'function',
        function: {
            name: 'run_command',
            description:
                '在授权工作目录内执行一条受控的开发命令（如测试、构建、lint、git 只读查询）。命令需用户确认后才会执行，禁止 shell 元字符与危险命令。',
            parameters: {
                type: 'object',
                properties: {
                    rootId: { type: 'string', description: '工作目录 ID' },
                    command: { type: 'string', description: '要执行的命令字符串，如 npm test' },
                },
                required: ['rootId', 'command'],
            },
        },
    },
    {
        type: 'function',
        function: {
            name: 'open_file',
            description:
                '按文件名或相对路径片段在授权工作目录中查找文件并在编辑器中打开。命中单个文件时直接打开；命中多个文件时在对话区显示候选列表供用户选择。',
            parameters: {
                type: 'object',
                properties: {
                    query: { type: 'string', description: '文件名或相对路径片段，如 chatScroll.js 或 server/ai/chat' },
                    rootId: { type: 'string', description: '可选，限定在某个工作目录内查找' },
                    line: { type: 'number', description: '可选，打开后跳转到的行号' },
                },
                required: ['query'],
            },
        },
    },
]

/**
 * 生成工具调用在聊天界面显示的简短说明。
 * @param {string} name 工具名
 * @param {ToolArgs} args 工具参数
 * @returns {string} 中文摘要
 */
export function actionLabel(name, args) {
    const p = args.path || ''
    if (name === 'list_dir') return '列出目录 ' + (p || '/')
    if (name === 'read_file') return '读取文件 ' + p
    if (name === 'write_file') return '写入文件 ' + p
    if (name === 'patch_file') return '修改文件 ' + p
    if (name === 'delete_file') return '删除文件 ' + p
    if (name === 'run_command') return '执行命令 ' + (args.command || '')
    if (name === 'open_file') return '查找并打开文件 ' + (args.query || '')
    return name
}

/**
 * 解析工具调用的目标根目录与相对路径。
 * 模型省略 rootId 或只传文件名时，根据附件文件推断，
 * 避免 AI 因漏传参数而操作失败。
 * @param {Object} args 模型传入的参数
 * @param {AuthRoot[]} roots 已授权的工作目录
 * @param {AttachedFile[]} attachedFiles 当前对话附加的文件
 */
export function resolveTarget(args, roots, attachedFiles) {
    let rootId = args.rootId
    let relPath = typeof args.path === 'string' ? args.path : ''
    const base = relPath.split(/[\\/]/).pop()
    const files = attachedFiles || []
    const matches = f =>
        f.path === relPath || f.name === relPath || f.name === base || (relPath && f.path.endsWith('/' + relPath))

    if (!rootId || !roots.some(r => r.id === rootId)) {
        const match = files.find(matches) || (files.length === 1 ? files[0] : null)
        if (match) {
            rootId = match.rootId
            if (!relPath || relPath === match.name || relPath === base) {
                relPath = match.path
            }
        } else if (!rootId && roots.length === 1) {
            rootId = roots[0].id
        }
    } else {
        const match = files.find(f => f.rootId === rootId && matches(f))
        if (match && (!relPath || relPath === match.name || relPath === base)) {
            relPath = match.path
        }
    }
    return { rootId, relPath }
}

/**
 * 直接执行工具（不做确认拦截），供提案批准流程调用。
 * @param {string} name 工具名
 * @param {ToolArgs} args 工具参数
 * @param {AuthRoot[]} roots 已授权工作目录
 * @param {ToolContext} context 对话上下文
 */
export async function applyToolDirect(name, args, roots, context) {
    const { rootId, relPath } = resolveTarget(args, roots, context?.attachedFiles)
    const root = roots.find(r => r.id === rootId)
    if (!root) return { ok: false, error: '未授权的工作目录或缺少 rootId' }
    try {
        if (name === 'list_dir') {
            return {
                ok: true,
                rootId: root.id,
                path: relPath,
                entries: await listDir(root.id, relPath),
            }
        }
        if (name === 'read_file') {
            if (!relPath) throw new Error('缺少 path')
            const slice = await readFileSlice(root.id, relPath, args.offset, args.limit)
            return {
                ok: true,
                rootId: root.id,
                path: relPath,
                ...slice,
            }
        }
        if (name === 'patch_file') {
            if (root.readOnly) throw new Error('该工作目录为只读')
            if (!relPath) throw new Error('缺少 path')
            if (typeof args.find !== 'string' || !args.find) {
                throw new Error('缺少 find')
            }
            if (typeof args.replace !== 'string') throw new Error('缺少 replace')
            const content = await readFile(root.id, relPath)
            const first = content.indexOf(args.find)
            if (first === -1) throw new Error('find 未匹配到内容')
            if (content.indexOf(args.find, first + 1) !== -1) {
                throw new Error('find 匹配到多处，请提供更唯一的片段')
            }
            await writeFile(
                root.id,
                relPath,
                content.slice(0, first) + args.replace + content.slice(first + args.find.length)
            )
            markAiWrite(root.id, relPath)
            return { ok: true, rootId: root.id, path: relPath, patched: true }
        }
        if (name === 'run_command') {
            if (root.readOnly) throw new Error('该工作目录为只读')
            if (typeof args.command !== 'string') throw new Error('缺少 command')
            return await runCommand(root, args.command)
        }
        if (name === 'write_file' || name === 'delete_file') {
            if (root.readOnly) throw new Error('该工作目录为只读')
            if (!relPath) throw new Error('缺少 path')
            if (name === 'write_file') {
                if (typeof args.content !== 'string') throw new Error('缺少 content')
                let current = ''
                try {
                    current = await readFile(root.id, relPath)
                } catch {}
                // 新内容远小于原文件时拒绝，避免模型把整个文件改成一行注释
                if (current.length > 200 && args.content.length < current.length * 0.3) {
                    throw new Error('新内容远小于原文件，疑似误删；请使用完整内容覆盖或 delete_file 删除')
                }
                await writeFile(root.id, relPath, args.content)
            } else {
                await deleteFile(root.id, relPath)
            }
            markAiWrite(root.id, relPath)
            return { ok: true, rootId: root.id, path: relPath }
        }
        return { ok: false, rootId: root.id, error: '未知工具: ' + name }
    } catch (e) {
        return { ok: false, rootId: root.id, path: relPath, error: e.message }
    }
}

/**
 * 为写操作生成带分块 diff 的待确认提案，不直接落盘。
 * @returns {Promise<Object|null>} 提案对象或 null
 */
async function writeProposal(name, args, root, relPath) {
    if (!['delete_file', 'write_file', 'patch_file'].includes(name)) return null
    let current = ''
    try {
        current = await readFile(root.id, relPath)
    } catch {}
    let after = ''
    let reason = ''
    if (name === 'delete_file') {
        reason = '删除文件'
    } else if (name === 'write_file') {
        if (typeof args.content !== 'string') return null
        after = args.content
        reason = '写入文件'
    } else {
        if (typeof args.find !== 'string' || !args.find || typeof args.replace !== 'string') return null
        const first = current.indexOf(args.find)
        if (first === -1 || current.indexOf(args.find, first + 1) !== -1) return null
        after = current.slice(0, first) + args.replace + current.slice(first + args.find.length)
        reason = '修改文件'
    }
    const hunks = computeDiffHunks(current, after)
    return createProposal({
        name,
        args,
        rootId: root.id,
        relPath,
        reason,
        diff: buildDiff(current, after),
        hunks,
        before: current,
    })
}

/**
 * 执行一个工具调用，统一返回 {ok, ...} 结构。
 * 写操作（write_file / patch_file / delete_file）不直接落盘，返回 pendingProposal 供用户逐块确认。
 * @param {string} name 工具名
 * @param {ToolArgs} args 工具参数
 * @param {AuthRoot[]} roots 已授权工作目录
 * @param {ToolContext} context 对话上下文
 */
export async function executeTool(name, args, roots, context) {
    const { rootId, relPath } = resolveTarget(args, roots, context?.attachedFiles)
    const root = roots.find(r => r.id === rootId)
    if (!root) return { ok: false, error: '未授权的工作目录或缺少 rootId' }
    if (
        root.readOnly &&
        (name === 'write_file' || name === 'patch_file' || name === 'delete_file' || name === 'run_command')
    ) {
        return { ok: false, rootId: root.id, path: relPath, error: '该工作目录为只读' }
    }
    try {
        // 文件查找跨授权根目录，无需解析单一 target，直接返回单命中或候选列表
        if (name === 'open_file') {
            const query = typeof args.query === 'string' ? args.query.trim() : ''
            if (!query) return { ok: false, error: '缺少 query' }
            const scope =
                args.rootId && roots.some(r => r.id === args.rootId) ? roots.filter(r => r.id === args.rootId) : roots
            const matches = await findFilesForOpen(scope, query)
            if (!matches.length) return { ok: false, error: '未找到匹配文件：' + query }
            return {
                ok: true,
                matches: matches.map(m => ({
                    rootId: m.rootId,
                    rootName: m.rootName,
                    path: m.path,
                    name: m.name,
                })),
            }
        }
        // 命令执行必须先经白名单校验并生成待确认提案，禁止直接运行
        if (name === 'run_command') {
            const command = typeof args.command === 'string' ? args.command : ''
            validateCommand(command, root)
            const proposal = createProposal({
                name,
                args: { rootId: root.id, command },
                rootId: root.id,
                relPath: '',
                reason: '执行命令',
                diff: '$ ' + command + '\n（工作目录：' + root.name + '）',
            })
            return { ok: false, pendingProposal: true, proposal, rootId: root.id }
        }
        if (relPath && (name === 'delete_file' || name === 'write_file' || name === 'patch_file')) {
            const proposal = await writeProposal(name, args, root, relPath)
            if (proposal) {
                return {
                    ok: false,
                    pendingProposal: true,
                    proposal,
                    rootId: root.id,
                    path: relPath,
                }
            }
        }
        return await applyToolDirect(name, args, roots, context)
    } catch (e) {
        return { ok: false, rootId: root.id, path: relPath, error: e.message }
    }
}
