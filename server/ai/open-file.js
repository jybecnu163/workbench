// @ts-check
/**
 * AI 查找并打开文件：在授权根目录的文件索引上按路径/文件名匹配，
 * 单命中直接打开，多命中返回候选列表供用户在对话区选择。
 */
import { listIndex } from '../fs-service.js'

export const MAX_OPEN_CANDIDATES = 20

const OPEN_INTENT =
    /^.*?(?:找到并打开|查找并打开|帮我打开|请打开|找一下|打开(?:文件|一下)?|找到|查找|定位到?|open(?:\s+(?:the\s+)?file)?|find(?:\s+and\s+open)?|locate)\s*[:：]?\s*(.+)/i

const CLAUSE_CUT = /(?:相关|并|的文件|文件|有哪些|列表|给我|一下|[，,；;])/i
const VAGUE_QUERY = /^(?:这个|那个|该文件|对应文件|文件|it|this|that|the\s+file|file)(?:\s|$)/i

/**
 * 从用户文本中提取查找意图与查询词。
 * @param {string} text 用户消息
 * @returns {string} 查询词；无明确查找意图或过于笼统时返回空串
 */
export function extractOpenQuery(text) {
    const s = String(text || '').trim()
    const m = s.match(OPEN_INTENT)
    if (!m) return ''
    let q = m[1].replace(/^(?:的|一下|给我|文件|该|到)?\s*/i, '')
    const cut = q.search(CLAUSE_CUT)
    if (cut !== -1) q = q.slice(0, cut)
    q = q.replace(/^[的\s:：]+|[。！？!?.,，;；\s]+$/g, '').trim()
    if (!q || q.length < 2 || VAGUE_QUERY.test(q)) return ''
    return q
}

/**
 * 归一化路径：统一分隔符、去掉前导 ./ 与 /、转小写。
 * @param {string} p 路径或查询词
 * @returns {string}
 */
export function normalizePath(p) {
    return String(p || '')
        .replace(/\\/g, '/')
        .replace(/^\.\//, '')
        .replace(/^\/+/, '')
        .toLowerCase()
}

/**
 * 计算文件路径与查询词的匹配分（0 表示不匹配，分数越高越优先）。
 * @param {string} filePath 相对路径
 * @param {string} query 查询词
 * @returns {number}
 */
export function scoreMatch(filePath, query) {
    const fp = normalizePath(filePath)
    const q = normalizePath(query).trim()
    if (!q || !fp) return 0
    const base = fp.split('/').pop() || ''
    if (fp === q) return 100
    if (base === q) return 90
    if (fp.endsWith('/' + q)) return 85
    if (base.startsWith(q)) return 70
    if (fp.includes(q)) return 60
    const qSegs = q.split('/').filter(Boolean)
    const fSegs = fp.split('/').filter(Boolean)
    if (qSegs.length > 1) {
        let cursor = 0
        for (const qs of qSegs) {
            const idx = fSegs.findIndex((seg, k) => k >= cursor && seg.includes(qs))
            if (idx === -1) return 0
            cursor = idx + 1
        }
        return 50
    }
    return 0
}

/**
 * 在多个根目录的文件索引中查找匹配文件，按相关度排序并限制数量。
 * @param {Array<{rootId: string, rootName?: string, files: string[]}>} indexes 根目录索引
 * @param {string} query 查询词
 * @param {number} [limit] 最大候选数
 * @returns {Array<{rootId: string, rootName?: string, path: string, name: string, score: number}>}
 */
export function matchFilesInIndexes(indexes, query, limit = MAX_OPEN_CANDIDATES) {
    const q = normalizePath(query)
    if (!q) return []
    const scored = []
    for (const idx of indexes || []) {
        for (const p of idx.files || []) {
            const score = scoreMatch(p, q)
            if (!score) continue
            scored.push({
                rootId: idx.rootId,
                rootName: idx.rootName,
                path: p,
                name: p.split('/').pop(),
                score,
            })
        }
    }
    scored.sort((a, b) => b.score - a.score || a.path.length - b.path.length || a.path.localeCompare(b.path))
    return scored.slice(0, limit)
}

/**
 * 在授权根目录内查找匹配文件（复用 listIndex 的 ignore 与符号链接保护）。
 * @param {Array<{id: string, name?: string}>} roots 授权根目录
 * @param {string} query 查询词
 * @param {number} [limit] 最大候选数
 */
export async function findFilesForOpen(roots, query, limit = MAX_OPEN_CANDIDATES) {
    if (!normalizePath(query)) return []
    const indexes = await Promise.all(
        (roots || []).map(async r => {
            let files = []
            try {
                files = (await listIndex(r.id)).files
            } catch {}
            return { rootId: r.id, rootName: r.name, files }
        })
    )
    return matchFilesInIndexes(indexes, query, limit)
}
