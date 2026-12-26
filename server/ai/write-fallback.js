/**
 * 模型未调用写工具时的兜底解析。
 * 从「文件路径标注 + 代码块」文本中提取待创建的文件，生成 write_file 提案，
 * 防止模型只在对话里打印文件内容并声称已创建。
 */

/** 清理 markdown 装饰，提取可能的文件相对路径 */
function cleanPathLabel(line) {
    let s = String(line || '').trim()
    // 去掉标题井号、列表符号、粗体、行内代码
    s = s.replace(/\*\*/g, '').replace(/`/g, '')
    s = s.replace(/^#{1,6}\s*/, '').replace(/^[-*+]\s*/, '')
    // 去掉中文/英文前缀标签
    s = s.replace(/^(?:文件|路径|创建|写入|新建|保存|生成|file|path|create|write)\s*[:：]\s*/i, '')
    s = s.trim()
    // 去掉行尾的说明（冒号/破折号之后）
    s = s.split(/[:：\s—–-]+/)[0]
    // 禁止绝对路径与 URL
    if (/^[a-zA-Z]+:\/\//.test(s) || s.startsWith('/') || s.startsWith('\\')) return ''
    // 必须是合法相对路径且带扩展名或包含目录分隔符
    if (!/^[\w./\\-]+\.[A-Za-z0-9]+$/.test(s) && !/^[\w.-]+\/[\w./-]+$/.test(s)) return ''
    if (s.length > 200 || s.includes('..')) return ''
    return s.replace(/\\/g, '/')
}

/** 从代码块围栏的 info string 中提取路径，如 ```js:src/a.js 或 ```js title="src/a.js" */
function pathFromFence(info) {
    const m = String(info || '').match(/(?:^|[:\s])(?:title=|file=)?["']?([\w.\-/]+\.[A-Za-z0-9]+)["']?/)
    if (!m) return ''
    const p = m[1].replace(/\\/g, '/')
    if (p.includes('..') || p.startsWith('/')) return ''
    return p
}

/**
 * 解析文本中「路径标注 + 紧随代码块」的配对。
 * 支持 `### src/a.js` + 代码块、`**src/a.js**` + 代码块、```` ```js:src/a.js ```` 等常见格式。
 * @param {string} text 模型输出文本
 * @returns {Array<{path: string, content: string}>}
 */
export function parsePathLabeledBlocks(text) {
    const lines = String(text || '').split(/\r?\n/)
    const blocks = []
    let pendingPath = ''
    let fence = null
    let info = ''
    let buf = []

    for (const line of lines) {
        const fenceMatch = line.match(/^\s*(`{3,}|~{3,})(.*)$/)
        if (!fence) {
            if (fenceMatch) {
                fence = fenceMatch[1]
                info = fenceMatch[2].trim()
                buf = []
            } else {
                const trimmed = line.trim()
                if (trimmed && !trimmed.startsWith('|')) {
                    const p = cleanPathLabel(trimmed)
                    if (p) pendingPath = p
                }
            }
            continue
        }
        // 处于代码块内部
        if (fenceMatch && fenceMatch[1][0] === fence[0] && fenceMatch[1].length >= fence.length) {
            const content = buf.join('\n').trim()
            const path = pathFromFence(info) || pendingPath
            if (path && content) blocks.push({ path, content })
            fence = null
            info = ''
            pendingPath = ''
            buf = []
        } else {
            buf.push(line)
        }
    }
    return blocks
}

/**
 * 判断文本是否包含「已创建/已写入」等完成声明（用于检测虚假落盘）。
 * @param {string} text
 * @returns {boolean}
 */
export function claimsFileWritten(text) {
    return /已(?:创建|写入|保存|生成|新增|完成)|创建(?:成功|完成)|写入(?:成功|完成)|文件已/i.test(String(text || ''))
}
