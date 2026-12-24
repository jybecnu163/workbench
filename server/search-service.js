/**
 * 跨文件搜索与替换服务。
 * 使用 fast-glob 收集候选文件，流式逐行扫描，支持大小写、全词、正则与路径筛选。
 * 替换操作遵循工作目录只读限制与路径安全校验。
 */
import fs from 'fs/promises'
import { createReadStream } from 'fs'
import readline from 'readline'
import path from 'path'
import fg from 'fast-glob'
import { getRoot, getWorkspace } from './workspace.js'
import { resolveSafe } from './path-guard.js'

const MAX_FILE_SIZE = 5 * 1024 * 1024
const MAX_MATCHES = 2000
const MAX_CANDIDATES = 20000

/** 转义正则特殊字符，用于普通文本搜索 */
function escapeRegExp(str) {
    return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * 根据搜索选项构造匹配正则。
 * @param {Object} options 搜索选项
 * @param {string} options.query 搜索关键词
 * @param {boolean} options.caseSensitive 是否区分大小写
 * @param {boolean} options.wholeWord 是否全词匹配
 * @param {boolean} options.regex 是否按正则解析
 * @returns {RegExp|null} 匹配正则，关键词为空或正则非法时返回 null
 */
export function buildMatcher({ query, caseSensitive, wholeWord, regex }) {
    if (typeof query !== 'string' || !query) return null
    let source = regex ? query : escapeRegExp(query)
    if (wholeWord) {
        // 使用单词边界断言，兼容以下划线/字母数字组成的标识符
        source = '(?<![\\w$])(?:' + source + ')(?![\\w$])'
    }
    const flags = 'g' + (caseSensitive ? '' : 'i')
    try {
        return new RegExp(source, flags)
    } catch {
        return null
    }
}

/**
 * 把用户填写的路径筛选规整为 fast-glob 的 include 模式。
 * @param {string} glob 路径/glob 表达式
 * @returns {string[]} 模式列表
 */
function includePatterns(glob) {
    if (!glob || !glob.trim()) return ['**/*']
    return glob
        .split(',')
        .map(s => s.trim())
        .filter(Boolean)
        .map(p => (p.includes('/') || p.includes('*') ? p : '**/' + p))
}

/**
 * 收集所有工作目录下符合筛选条件的文本文件，带候选数量上限与中止检查。
 * @param {Array} roots 工作目录列表
 * @param {string} glob 路径筛选
 * @param {Function} [isAborted] 中止检查回调
 * @returns {Promise<{files: Array, truncated: boolean, aborted: boolean}>}
 */
async function collectFiles(roots, glob, isAborted) {
    const files = []
    let truncated = false
    let aborted = false
    for (const root of roots) {
        if (isAborted && isAborted()) {
            aborted = true
            break
        }
        // 复用工作目录的 ignore 列表，排除 node_modules/.git/dist 等
        const ignore = (root.ignore || []).flatMap(name => ['**/' + name + '/**', name + '/**'])
        const entries = await fg(includePatterns(glob), {
            cwd: root.path,
            onlyFiles: true,
            dot: false,
            followSymbolicLinks: false,
            ignore,
            suppressErrors: true,
            unique: true,
        })
        for (const rel of entries) {
            if (isAborted && isAborted()) {
                aborted = true
                break
            }
            if (files.length >= MAX_CANDIDATES) {
                truncated = true
                break
            }
            files.push({
                root,
                relPath: rel.split(path.sep).join('/'),
            })
        }
        if (truncated || aborted) break
    }
    return { files, truncated, aborted }
}

/**
 * 判断文件是否可当作文本读取（大小限制 + 二进制检测）。
 * @param {string} full 绝对路径
 */
async function readText(full) {
    const stat = await fs.stat(full)
    if (stat.size > MAX_FILE_SIZE) return null
    const content = await fs.readFile(full, 'utf-8')
    // 含有 NUL 字节通常意味着二进制文件
    if (content.includes('\0')) return null
    return content
}

/**
 * 流式逐行扫描单个文件，收集命中行。
 * @param {string} full 绝对路径
 * @param {RegExp} matcher 匹配正则
 * @param {number} remaining 剩余可收集命中数
 */
async function matchesInFile(full, matcher, remaining, isAborted) {
    const stat = await fs.stat(full)
    if (stat.size > MAX_FILE_SIZE) return []
    const matches = []
    const stream = createReadStream(full, { encoding: 'utf-8' })
    const rl = readline.createInterface({
        input: stream,
        crlfDelay: Infinity,
    })
    let lineNo = 0
    try {
        for await (const text of rl) {
            if (isAborted && isAborted()) return matches
            lineNo++
            // 含 NUL 视为二进制，停止扫描
            if (text.includes('\0')) return []
            matcher.lastIndex = 0
            let m
            while ((m = matcher.exec(text)) !== null) {
                matches.push({
                    line: lineNo,
                    column: m.index,
                    endColumn: m.index + m[0].length,
                    text,
                })
                if (m[0].length === 0) matcher.lastIndex++
                if (matches.length >= remaining) break
            }
            if (matches.length >= remaining) break
        }
    } finally {
        rl.close()
        stream.destroy()
    }
    return matches
}

/**
 * 跨文件搜索，结果按文件分组。
 * @param {Object} params 搜索参数
 * @param {Function} [isAborted] 中止检查回调，返回 true 时立即停止扫描
 * @returns {Promise<Object>} 分组结果、总命中数、是否截断/中止
 */
export async function searchFiles(params, isAborted) {
    const matcher = buildMatcher(params)
    if (!matcher) {
        return {
            files: [],
            totalMatches: 0,
            truncated: false,
            filesSearched: 0,
            candidatesTruncated: false,
            aborted: false,
        }
    }
    const workspace = await getWorkspace()
    const roots =
        Array.isArray(params.roots) && params.roots.length
            ? workspace.roots.filter(r => params.roots.includes(r.id))
            : workspace.roots
    const {
        files: candidates,
        truncated: candidatesTruncated,
        aborted: collectAborted,
    } = await collectFiles(roots, params.glob, isAborted)
    if (collectAborted) {
        return {
            files: [],
            totalMatches: 0,
            truncated: true,
            filesSearched: 0,
            candidatesTruncated,
            aborted: true,
        }
    }

    const files = []
    let totalMatches = 0
    let scanned = 0
    let truncated = candidatesTruncated
    for (const { root, relPath } of candidates) {
        if (isAborted && isAborted()) {
            return {
                files,
                totalMatches,
                truncated: true,
                filesSearched: scanned,
                candidatesTruncated,
                aborted: true,
            }
        }
        if (totalMatches >= MAX_MATCHES) {
            truncated = true
            break
        }
        let full
        try {
            full = await resolveSafe(root.path, relPath)
        } catch {
            continue
        }
        scanned++
        let matches
        try {
            matches = await matchesInFile(full, matcher, MAX_MATCHES - totalMatches, isAborted)
        } catch {
            continue
        }
        if (matches.length) {
            files.push({
                rootId: root.id,
                rootName: root.name,
                path: relPath,
                matches,
            })
            totalMatches += matches.length
            if (totalMatches >= MAX_MATCHES) truncated = true
        }
        if (isAborted && isAborted()) {
            return {
                files,
                totalMatches,
                truncated: true,
                filesSearched: scanned,
                candidatesTruncated,
                aborted: true,
            }
        }
    }
    return {
        files,
        totalMatches,
        truncated,
        filesSearched: scanned,
        candidatesTruncated,
        aborted: false,
    }
}

/**
 * 定位并替换单条命中。
 * @param {Object} params 含 rootId、path、line、column 与替换选项
 */
export async function replaceOne(params) {
    const { rootId, path: relPath, line, column, replacement = '' } = params
    const root = await getRoot(rootId)
    if (!root) throw new Error('Root not found')
    if (root.readOnly) throw new Error('Root is read-only')
    const matcher = buildMatcher(params)
    if (!matcher) throw new Error('Invalid search query')
    const full = await resolveSafe(root.path, relPath)
    const content = await readText(full)
    if (content === null) throw new Error('File is binary or too large')

    const lines = content.split(/\r?\n/)
    const eol = content.includes('\r\n') ? '\r\n' : '\n'
    const idx = Number(line) - 1
    const col = Number(column)
    if (idx < 0 || idx >= lines.length) throw new Error('Line out of range')
    const target = lines[idx]

    // 找到该行中起始列精确匹配的那一处，避免误替换同行的其它命中
    matcher.lastIndex = 0
    let m
    let found = null
    while ((m = matcher.exec(target)) !== null) {
        if (m.index === col) {
            found = m
            break
        }
        if (m[0].length === 0) matcher.lastIndex++
    }
    if (!found) throw new Error('Match not found')

    // 用无 g 标志的正则计算替换文本，保留 $1 等捕获组引用
    const single = new RegExp(matcher.source, matcher.flags.replace('g', ''))
    const replacedText = found[0].replace(single, replacement)
    lines[idx] = target.slice(0, col) + replacedText + target.slice(col + found[0].length)
    await fs.writeFile(full, lines.join(eol), 'utf-8')
    return { ok: true, replaced: 1 }
}

/**
 * 按照当前搜索条件替换所有命中。
 * @param {Object} params 搜索选项 + replacement
 */
export async function replaceAll(params) {
    const matcher = buildMatcher(params)
    if (!matcher) throw new Error('Invalid search query')
    const workspace = await getWorkspace()
    const roots =
        Array.isArray(params.roots) && params.roots.length
            ? workspace.roots.filter(r => params.roots.includes(r.id))
            : workspace.roots
    const { files: candidates } = await collectFiles(roots, params.glob)
    const replacement = params.replacement == null ? '' : String(params.replacement)
    let filesChanged = 0
    let replacements = 0

    for (const { root, relPath } of candidates) {
        if (root.readOnly) continue
        let full
        try {
            full = await resolveSafe(root.path, relPath)
        } catch {
            continue
        }
        let content
        try {
            content = await readText(full)
        } catch {
            continue
        }
        if (content === null) continue

        const count = (content.match(matcher) || []).length
        if (!count) continue
        matcher.lastIndex = 0
        const next = content.replace(matcher, replacement)
        await fs.writeFile(full, next, 'utf-8')
        filesChanged++
        replacements += count
    }
    return { ok: true, filesChanged, replacements }
}
