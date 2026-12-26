/**
 * 提示词构建。
 * 负责把工作目录授权信息、附件文件预览和操作规则拼进模型上下文。
 */
import { listDir, readFileSlice } from '../fs-service.js'
import { gitChanges, gitDiff, gitSummary } from '../git-actions.js'

const DIR_NOTE_LIMIT = 4000
const DIR_MAX_ENTRIES = 60

/**
 * 构建系统提示词。
 * 明确告知模型：有附件时必须操作附件，大文件用分段读取与局部补丁。
 * @param {Object} context 前端传来的对话上下文
 * @param {Array} roots 已授权的工作目录
 * @returns {string} 系统提示词
 */
export function buildSystemPrompt(context, roots) {
    const rootList = roots.length
        ? roots.map(r => '- ' + r.name + ' (rootId: ' + r.id + (r.readOnly ? ', 只读' : '') + ')').join('\n')
        : '- （当前没有授权的工作目录）'
    const activeFile = context?.activeFile
        ? '\n当前打开文件: ' + context.activeFile.path + ' (rootId: ' + context.activeFile.rootId + ')'
        : ''
    const files = (context?.attachedFiles || []).slice(0, 5)
    const attachedText = files.length
        ? '\n当前对话的附件文件（也是用户请求的操作目标）：\n' +
          files.map(f => '- ' + (f.name || f.path) + ' (rootId: ' + f.rootId + ', path: ' + f.path + ')').join('\n')
        : ''
    return (
        'You are a coding assistant with local file tools. ' +
        'When the user asks about files or code, use the provided tools to inspect or modify files instead of guessing. ' +
        'If files are attached, they are the target of the user request: you MUST call read_file/write_file/delete_file to operate on them. ' +
        'CRITICAL: When the user asks to create, add, write, or generate files (including "create a file in each directory"), you MUST call write_file for EVERY file. ' +
        'NEVER just print file contents in your reply or claim that a file has been created/written/saved — printing a code block does NOT create a file on disk. ' +
        'Write operations produce a confirmation proposal for the user; after calling write_file, tell the user a proposal was generated and awaits confirmation, NOT that the file is already created. ' +
        'Never reply with a generic example or ask the user to provide the file when an attached file is present. ' +
        'For large files, use read_file with offset/limit to read in chunks and use patch_file for local edits instead of sending the whole file. ' +
        'When modifying small files, write the complete updated file content with write_file. ' +
        'When operating on an attached file, use the rootId and path exactly as listed for that file. ' +
        'Always use a rootId from the authorized roots below and a path relative to that root. ' +
        'Never access paths outside these roots. ' +
        'You may call run_command to run a restricted development command (e.g. tests, lint, git read-only queries) inside an authorized root; it requires explicit user confirmation and only an allowlist of safe commands is permitted. ' +
        'When the user asks to find and open a file, call open_file with a filename or path fragment; a single match opens directly in the editor, multiple matches show a clickable candidate list in chat. ' +
        'Authorized roots:\n' +
        rootList +
        activeFile +
        attachedText
    )
}

/**
 * 构建附件文件预览，追加到最后一轮用户消息中。
 * 只读取前 1500 字符，避免小模型上下文超限；
 * 完整内容让模型自行调用 read_file 分段读取。
 * @param {Object} context 对话上下文
 * @param {Array} roots 已授权工作目录
 * @returns {Promise<string>} 追加到用户消息后的说明文本
 */
export async function buildAttachmentNote(context, roots) {
    const files = (context?.attachedFiles || []).slice(0, 3)
    if (!files.length) return ''
    const parts = []
    for (const f of files) {
        if (!roots.some(r => r.id === f.rootId)) continue
        let content
        try {
            const slice = await readFileSlice(f.rootId, f.path, 0, 1500)
            content =
                slice.content +
                (slice.hasMore ? '\n...[仅预览前 1500 字符，完整内容请调用 read_file 工具分段读取]' : '')
        } catch (e) {
            content = '[读取失败: ' + e.message + ']'
        }
        parts.push(
            '【附件文件】' +
                (f.name || f.path) +
                ' (rootId: ' +
                f.rootId +
                ', path: ' +
                f.path +
                ')\n```\n' +
                content +
                '\n```'
        )
    }
    if (!parts.length) return ''
    return (
        '\n\n以下是已附加文件的预览，用户请求就是针对这些文件。请直接调用工具读取和修改，不要要求用户提供内容，也不要只回复示例代码。大文件请用 read_file 的 offset/limit 分段读取，用 patch_file 做局部修改。\n\n' +
        parts.join('\n\n')
    )
}

function formatSize(bytes) {
    if (!bytes) return '0B'
    if (bytes < 1024) return bytes + 'B'
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + 'KB'
    return (bytes / 1024 / 1024).toFixed(1) + 'MB'
}

/**
 * 构建目录树摘要（两级：路径 + 文件列表 + 大小），不读取文件内容。
 * @param {Object} context 对话上下文
 * @param {Array} roots 已授权工作目录
 * @returns {Promise<string>} 追加到用户消息后的目录摘要
 */
export async function buildDirNote(context, roots) {
    const dirs = (context?.attachedDirs || []).slice(0, 5)
    if (!dirs.length) return ''
    const parts = []
    let used = 0
    for (const d of dirs) {
        if (!roots.some(r => r.id === d.rootId)) continue
        const rel = d.path || ''
        const lines = ['【目录摘要】' + (rel || '/') + ' (rootId: ' + d.rootId + ')']
        let count = 0
        let truncated = false
        try {
            const first = await listDir(d.rootId, rel)
            for (const entry of first) {
                if (count >= DIR_MAX_ENTRIES || used + lines.join('\n').length >= DIR_NOTE_LIMIT) {
                    truncated = true
                    break
                }
                const p = rel ? rel + '/' + entry.name : entry.name
                lines.push(
                    '  ' +
                        (entry.type === 'dir' ? '📁 ' : '📄 ') +
                        entry.name +
                        (entry.size ? ' (' + formatSize(entry.size) + ')' : '')
                )
                count++
                if (entry.type === 'dir') {
                    let sub
                    try {
                        sub = await listDir(d.rootId, p)
                    } catch {
                        continue
                    }
                    for (const child of sub) {
                        if (count >= DIR_MAX_ENTRIES || used + lines.join('\n').length >= DIR_NOTE_LIMIT) {
                            truncated = true
                            break
                        }
                        lines.push(
                            '    ' +
                                (child.type === 'dir' ? '📁 ' : '📄 ') +
                                child.name +
                                (child.size ? ' (' + formatSize(child.size) + ')' : '')
                        )
                        count++
                    }
                }
                if (truncated) break
            }
        } catch (e) {
            lines.push('  [读取失败: ' + e.message + ']')
        }
        if (truncated) lines.push('  ...[目录摘要已截断，完整内容请调用 list_dir 工具]')
        const text = lines.join('\n')
        used += text.length
        parts.push(text)
    }
    if (!parts.length) return ''
    return '\n\n以下是用户引用的目录结构摘要（仅路径与大小，不含文件内容）：\n\n' + parts.join('\n\n')
}

const ROOT_DOC_FILES = ['package.json', 'README.md', 'readme.md']
const ROOT_DOC_LIMIT = 1500

/**
 * 构建 `@root` 引用工作区的项目文档摘要（package.json / README.md 前若干字符）。
 * @param {Object} context 对话上下文
 * @param {Array} roots 已授权工作目录
 * @returns {Promise<string>} 追加到用户消息后的项目概览
 */
export async function buildRootNote(context, roots) {
    const priority = Array.isArray(context?.priorityRoots) ? context.priorityRoots : []
    if (!priority.length) return ''
    const parts = []
    for (const id of priority.slice(0, 3)) {
        const root = roots.find(r => r.id === id)
        if (!root) continue
        const docs = []
        for (const name of ROOT_DOC_FILES) {
            let slice
            try {
                slice = await readFileSlice(id, name, 0, ROOT_DOC_LIMIT)
            } catch {
                continue
            }
            docs.push('[' + name + ']\n' + slice.content + (slice.hasMore ? '\n...[已截断]' : ''))
        }
        if (docs.length) {
            parts.push('【项目概览】' + root.name + ' (rootId: ' + id + ')\n' + docs.join('\n\n'))
        }
    }
    if (!parts.length) return ''
    return '\n\n以下是用户引用工作区的项目配置文件摘要：\n\n' + parts.join('\n\n')
}

const GIT_NOTE_LIMIT = 5000

/**
 * 构建 `@git` 变更摘要或 `@git:<file>` 单文件 diff。
 * @param {Object} context 对话上下文（context.git = {rootId, scope, path?}）
 * @param {Array} roots 已授权工作目录
 * @returns {Promise<string>} 追加到用户消息后的 Git 上下文
 */
export async function buildGitNote(context, roots) {
    const g = context?.git
    if (!g || !roots.some(r => r.id === g.rootId)) return ''
    const parts = []
    try {
        const summary = await gitSummary(g.rootId)
        const changes = await gitChanges(g.rootId)
        const all = [
            ...changes.staged.map(x => '  [暂存 ' + x.status + '] ' + x.path),
            ...changes.unstaged.map(x => '  [未暂存 ' + x.status + '] ' + x.path),
            ...changes.untracked.map(x => '  [未跟踪] ' + x.path),
        ]
        const count = all.length
        const header = [
            '【Git 变更】rootId: ' + g.rootId + '，分支: ' + summary.branch + '，最近提交: ' + summary.lastCommit,
        ]
        header.push('变更文件数: ' + count)
        if (count && count <= 40) header.push(...all)
        else if (count > 40)
            header.push('  ...[变更较多，仅显示前 40 条，完整列表请用 git status]', ...all.slice(0, 40))
        parts.push(header.join('\n'))
        if (g.scope === 'file' && g.path) {
            const diff = await gitDiff(g.rootId, g.path)
            const text = diff.length > GIT_NOTE_LIMIT ? diff.slice(0, GIT_NOTE_LIMIT) + '\n...[diff 已截断]' : diff
            parts.push('【文件 diff】' + g.path + '\n' + (text.trim() || '(无 diff 输出)'))
        }
    } catch (e) {
        return '【Git 上下文不可用】' + e.message
    }
    return '\n\n以下是用户引用的 Git 变更上下文：\n\n' + parts.join('\n\n')
}

const SEARCH_NOTE_LIMIT = 4000

/**
 * 构建 `@search` 搜索命中上下文（文件 + 行号 + 文本）。
 * @param {Object} context 对话上下文（context.searchHits = {query, hits}）
 * @param {Array} roots 已授权工作目录
 * @returns {string} 追加到用户消息后的命中摘要
 */
export function buildSearchNote(context, roots) {
    const s = context?.searchHits
    if (!s || !Array.isArray(s.hits) || !s.hits.length) return ''
    const allowed = new Set(roots.map(r => r.id))
    const lines = ['【搜索命中】"' + (s.query || '') + '"']
    let used = 0
    let shown = 0
    for (const h of s.hits) {
        if (h.rootId && !allowed.has(h.rootId)) continue
        const line =
            '  ' +
            h.path +
            ':' +
            h.line +
            ': ' +
            String(h.text || '')
                .trim()
                .slice(0, 300)
        if (used + line.length > SEARCH_NOTE_LIMIT) {
            lines.push('  ...[命中摘要已截断，完整结果请调用 search 工具]')
            break
        }
        lines.push(line)
        used += line.length
        shown++
    }
    if (!shown) return ''
    return '\n\n以下是用户引用的最近一次搜索命中（共 ' + shown + ' 条）：\n\n' + lines.join('\n')
}

/**
 * 构建 `@terminal` 终端输出尾部上下文（前端已脱敏与截断）。
 * @param {Object} context 对话上下文（context.terminalTail = {label, text}）
 * @returns {string} 追加到用户消息后的终端输出
 */
export function buildTerminalNote(context) {
    const t = context?.terminalTail
    if (!t || !String(t.text || '').trim()) return ''
    const limit = 6000
    let text = String(t.text)
    if (text.length > limit) text = text.slice(-limit) + '\n...[终端输出已截断]'
    return '\n\n以下是用户引用的终端输出（' + (t.label || '终端') + ' 最近输出）：\n\n```text\n' + text + '\n```'
}
