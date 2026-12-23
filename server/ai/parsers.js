/**
 * 模型输出解析。
 * 除原生 tool_calls 外，还兼容模型把工具调用或完整文件写成纯文本/代码块的情况。
 */

/**
 * 将工具参数统一解析为对象。
 * @param {*} value 字符串 JSON 或对象
 * @returns {Object} 参数对象
 */
export function parseArgs(value) {
    if (!value) return {}
    if (typeof value === 'object') return value
    try {
        return JSON.parse(value)
    } catch {
        return {}
    }
}

/**
 * 扫描文本中顶层的花括号对象，正确处理字符串与转义。
 * @param {string} text 模型输出文本
 * @returns {string[]} 原始 JSON 对象字符串
 */
function extractJsonObjects(text) {
    const objects = []
    let depth = 0
    let start = -1
    let inString = false
    let escaped = false
    for (let i = 0; i < text.length; i++) {
        const ch = text[i]
        if (inString) {
            if (escaped) escaped = false
            else if (ch === '\\') escaped = true
            else if (ch === '"') inString = false
            continue
        }
        if (ch === '"') {
            inString = true
        } else if (ch === '{') {
            if (depth === 0) start = i
            depth++
        } else if (ch === '}') {
            depth--
            if (depth === 0 && start !== -1) {
                objects.push(text.slice(start, i + 1))
                start = -1
            }
        }
    }
    return objects
}

/**
 * 宽松解析工具 JSON：标准 JSON 解析失败时，用正则提取字段，
 * 兼容模型在字符串中直接输出未转义换行的情况。
 * @param {string} raw 原始 JSON 片段
 * @returns {Object|null} 解析后的工具对象
 */
function parseLooseToolObject(raw) {
    try {
        return JSON.parse(raw)
    } catch {
    }
    const name = raw.match(/"(?:name|tool)"\s*:\s*"([^"]+)"/)?.[1]
    if (!name) return null
    const get = (key) => {
        const m = raw.match(
            new RegExp('"' + key + '"\\s*:\\s*"((?:\\\\.|[^"\\\\])*)"', 's')
        )
        if (!m) return undefined
        try {
            return JSON.parse(
                '"' + m[1].replace(/\n/g, '\\n').replace(/\r/g, '\\r') + '"'
            )
        } catch {
            return m[1]
        }
    }
    return {
        name,
        arguments: {
            rootId: get('rootId'),
            path: get('path'),
            content: get('content'),
            find: get('find'),
            replace: get('replace')
        }
    }
}

/**
 * 从纯文本中提取工具调用，作为原生 tool_calls 的兜底。
 * @param {string} content 模型输出文本
 * @returns {Array} 规范化后的工具调用列表
 */
export function parseTextToolCalls(content) {
    const calls = []
    const known = [
        'list_dir',
        'read_file',
        'write_file',
        'patch_file',
        'delete_file'
    ]
    for (const raw of extractJsonObjects(content)) {
        const obj = parseLooseToolObject(raw)
        if (!obj) continue
        const name = obj.name || obj.tool || obj.function?.name
        const args =
            obj.arguments || obj.args || obj.parameters || obj.function?.arguments
        if (
            typeof name === 'string' &&
            known.includes(name) &&
            args &&
            typeof args === 'object'
        ) {
            calls.push({
                id: 'text_' + calls.length,
                function: {name, arguments: args}
            })
        }
    }
    return calls
}

/**
 * 提取模型输出中最大的代码块。
 * 当模型只输出完整文件而不是调用工具时，用该内容兜底写入附件文件。
 * @param {string} text 模型输出文本
 * @returns {string} 代码块内容（已 trim）
 */
export function extractCodeBlock(text) {
    const blocks = [...text.matchAll(/```(?:[a-zA-Z0-9_-]+)?\s*\n([\s\S]*?)```/g)]
    if (!blocks.length) return ''
    return blocks.sort((a, b) => b[1].length - a[1].length)[0][1].trim()
}
