/**
 * AI 破坏性操作提案管理。
 * delete_file 与大幅覆盖先生成待确认提案，用户批准后经 /api/ai/proposals/:id/approve 执行。
 * 提案仅存内存，带 TTL 自动过期，避免误操作与陈旧提案长期驻留。
 */
import crypto from 'crypto'
import {getRoot} from '../workspace.js'
import {applyToolDirect, actionLabel} from './tools.js'

const TTL_MS = 10 * 60 * 1000
const proposals = new Map()

/** 清理过期提案 */
function prune() {
    const now = Date.now()
    for (const [id, p] of proposals) {
        if (now - p.createdAt > TTL_MS) proposals.delete(id)
    }
}

/**
 * 生成行级 diff 摘要（用于前端展示）。
 * @param {string} before 原内容
 * @param {string} after 新内容
 * @returns {string} 最多 60 行的 diff 文本
 */
export function buildDiff(before, after) {
    const a = before.split('\n')
    const b = after.split('\n')
    const lines = []
    const max = Math.max(a.length, b.length)
    for (let i = 0; i < max && lines.length < 60; i++) {
        if (a[i] === b[i]) {
            lines.push('  ' + (a[i] ?? ''))
        } else {
            if (a[i] !== undefined) lines.push('- ' + a[i])
            if (b[i] !== undefined) lines.push('+ ' + b[i])
        }
    }
    if (max > 60) lines.push('…（diff 已截断）')
    return lines.join('\n')
}

/**
 * 创建待确认提案并返回。
 * @param {Object} params 提案信息
 * @returns {Object} 提案对象（含 id）
 */
export function createProposal({name, args, rootId, relPath, reason, diff}) {
    prune()
    const id = crypto.randomBytes(8).toString('hex')
    const proposal = {
        id,
        name,
        args,
        rootId,
        relPath,
        reason,
        diff: diff || '',
        summary: actionLabel(name, {rootId, path: relPath}),
        createdAt: Date.now()
    }
    proposals.set(id, proposal)
    return proposal
}

/** 获取提案（过期返回 null） */
export function getProposal(id) {
    prune()
    return proposals.get(id) || null
}

/** 丢弃提案 */
export function discardProposal(id) {
    return proposals.delete(id)
}

/**
 * 批准并执行提案：重新从 workspace 校验授权与只读约束，防止缓存的旧上下文被滥用。
 * @param {string} id 提案 ID
 * @param {Object} context 对话上下文
 */
export async function approveProposal(id, context) {
    const proposal = getProposal(id)
    if (!proposal) return {ok: false, error: '提案不存在或已过期'}
    const root = await getRoot(proposal.rootId)
    if (!root || root.includeInAI === false || root.readOnly) {
        discardProposal(id)
        return {ok: false, error: '未授权的工作目录或只读目录'}
    }
    const result = await applyToolDirect(
        proposal.name,
        proposal.args,
        [root],
        context
    )
    discardProposal(id)
    return result
}
