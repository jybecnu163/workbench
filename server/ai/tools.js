/**
 * AI 工具定义与执行。
 * 模型通过 Ollama 原生 tool_calls 或文本 JSON 调用这些工具，
 * 所有文件操作最终都受工作目录授权与只读限制约束。
 */
import {
    deleteFile,
    listDir,
    readFile,
    readFileSlice,
    writeFile
} from '../fs-service.js'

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
                    rootId: {type: 'string', description: '工作目录 ID，来自上下文中的 roots'},
                    path: {type: 'string', description: '相对工作目录的路径，空字符串表示根目录'}
                },
                required: ['rootId']
            }
        }
    },
    {
        type: 'function',
        function: {
            name: 'read_file',
            description: '分段读取授权工作目录中的文本文件。大文件请使用 offset/limit 多次读取，返回 nextOffset 和 hasMore。',
            parameters: {
                type: 'object',
                properties: {
                    rootId: {type: 'string', description: '工作目录 ID'},
                    path: {type: 'string', description: '相对工作目录的文件路径'},
                    offset: {type: 'number', description: '起始字符偏移，默认 0'},
                    limit: {type: 'number', description: '本次读取字符数，默认 4000，最大 12000'}
                },
                required: ['rootId', 'path']
            }
        }
    },
    {
        type: 'function',
        function: {
            name: 'write_file',
            description: '在授权工作目录中创建或覆盖文本文件；父目录不存在时会自动创建。修改代码时必须调用此工具写入完整内容，而不是只在对话中给出示例。',
            parameters: {
                type: 'object',
                properties: {
                    rootId: {type: 'string', description: '工作目录 ID'},
                    path: {type: 'string', description: '相对工作目录的文件路径'},
                    content: {type: 'string', description: '要写入的完整文本内容'}
                },
                required: ['rootId', 'path', 'content']
            }
        }
    },
    {
        type: 'function',
        function: {
            name: 'patch_file',
            description: '对大文件做局部替换，无需传完整文件内容。find 必须在文件中唯一匹配，否则拒绝修改。',
            parameters: {
                type: 'object',
                properties: {
                    rootId: {type: 'string', description: '工作目录 ID'},
                    path: {type: 'string', description: '相对工作目录的文件路径'},
                    find: {type: 'string', description: '要替换的原始文本片段，必须唯一'},
                    replace: {type: 'string', description: '替换后的新文本'}
                },
                required: ['rootId', 'path', 'find', 'replace']
            }
        }
    },
    {
        type: 'function',
        function: {
            name: 'delete_file',
            description: '删除授权工作目录中的一个文件（不能删除目录）。',
            parameters: {
                type: 'object',
                properties: {
                    rootId: {type: 'string', description: '工作目录 ID'},
                    path: {type: 'string', description: '相对工作目录的文件路径'}
                },
                required: ['rootId', 'path']
            }
        }
    }
]

/**
 * 生成工具调用在聊天界面显示的简短说明。
 * @param {string} name 工具名
 * @param {Object} args 工具参数
 * @returns {string} 中文摘要
 */
export function actionLabel(name, args) {
    const p = args.path || ''
    if (name === 'list_dir') return '列出目录 ' + (p || '/')
    if (name === 'read_file') return '读取文件 ' + p
    if (name === 'write_file') return '写入文件 ' + p
    if (name === 'patch_file') return '修改文件 ' + p
    if (name === 'delete_file') return '删除文件 ' + p
    return name
}

/**
 * 解析工具调用的目标根目录与相对路径。
 * 模型省略 rootId 或只传文件名时，根据附件文件推断，
 * 避免 AI 因漏传参数而操作失败。
 * @param {Object} args 模型传入的参数
 * @param {Array} roots 已授权的工作目录
 * @param {Array} attachedFiles 当前对话附加的文件
 */
export function resolveTarget(args, roots, attachedFiles) {
    let rootId = args.rootId
    let relPath = typeof args.path === 'string' ? args.path : ''
    const base = relPath.split(/[\\/]/).pop()
    const files = attachedFiles || []
    const matches = (f) =>
        f.path === relPath ||
        f.name === relPath ||
        f.name === base ||
        (relPath && f.path.endsWith('/' + relPath))

    if (!rootId || !roots.some((r) => r.id === rootId)) {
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
        const match = files.find((f) => f.rootId === rootId && matches(f))
        if (match && (!relPath || relPath === match.name || relPath === base)) {
            relPath = match.path
        }
    }
    return {rootId, relPath}
}

/**
 * 执行一个工具调用，统一返回 {ok, ...} 结构。
 * 写操作会检查只读目录；覆盖写入还会阻止明显的内容误删。
 * @param {string} name 工具名
 * @param {Object} args 工具参数
 * @param {Array} roots 已授权工作目录
 * @param {Object} context 对话上下文
 */
export async function executeTool(name, args, roots, context) {
    const {rootId, relPath} = resolveTarget(
        args,
        roots,
        context?.attachedFiles
    )
    const root = roots.find((r) => r.id === rootId)
    if (!root) return {ok: false, error: '未授权的工作目录或缺少 rootId'}
    try {
        if (name === 'list_dir') {
            return {
                ok: true,
                rootId: root.id,
                path: relPath,
                entries: await listDir(root.id, relPath)
            }
        }
        if (name === 'read_file') {
            if (!relPath) throw new Error('缺少 path')
            const slice = await readFileSlice(
                root.id,
                relPath,
                args.offset,
                args.limit
            )
            return {
                ok: true,
                rootId: root.id,
                path: relPath,
                ...slice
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
            return {ok: true, rootId: root.id, path: relPath, patched: true}
        }
        if (name === 'write_file' || name === 'delete_file') {
            if (root.readOnly) throw new Error('该工作目录为只读')
            if (!relPath) throw new Error('缺少 path')
            if (name === 'write_file') {
                if (typeof args.content !== 'string') throw new Error('缺少 content')
                let current = ''
                try {
                    current = await readFile(root.id, relPath)
                } catch {
                }
                // 新内容远小于原文件时拒绝，避免模型把整个文件改成一行注释
                if (current.length > 200 && args.content.length < current.length * 0.3) {
                    throw new Error('新内容远小于原文件，疑似误删；请使用完整内容覆盖或 delete_file 删除')
                }
                await writeFile(root.id, relPath, args.content)
            } else {
                await deleteFile(root.id, relPath)
            }
            return {ok: true, rootId: root.id, path: relPath}
        }
        return {ok: false, rootId: root.id, error: '未知工具: ' + name}
    } catch (e) {
        return {ok: false, rootId: root.id, path: relPath, error: e.message}
    }
}
