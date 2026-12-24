/**
 * AI 破坏性操作提案管理。
 * delete_file 与大幅覆盖先生成待确认提案，用户批准后经 /api/ai/proposals/:id/approve 执行。
 * 提案仅存内存，带 TTL 自动过期，避免误操作与陈旧提案长期驻留。
 */
import crypto from 'crypto'
import { readFile, writeFile } from '../fs-service.js'
import { getRoot } from '../workspace.js'
import { applyToolDirect, actionLabel } from './tools.js'
import { applySelectedHunks, buildDiff } from './diff.js'
import { markAiWrite } from './write-source.js'

export { buildDiff }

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
 * 创建待确认提案并返回。
 * @param {Object} params 提案信息
 * @returns {Object} 提案对象（含 id）
 */
export function createProposal({ name, args, rootId, relPath, reason, diff, hunks, before }) {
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
        hunks: hunks || [],
        before,
        summary: actionLabel(name, { rootId, path: relPath }),
        createdAt: Date.now(),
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
export async function approveProposal(id, context, selectedHunkIds) {
    const proposal = getProposal(id)
    if (!proposal) return { ok: false, error: '提案不存在或已过期' }
    const root = await getRoot(proposal.rootId)
    if (!root || root.includeInAI === false || root.readOnly) {
        discardProposal(id)
        return { ok: false, error: '未授权的工作目录或只读目录' }
    }
    const isWrite = proposal.name === 'write_file' || proposal.name === 'patch_file'
    let result
    try {
        // 写盘前重新确认磁盘内容未被人工改动，避免静默覆盖
        let current = ''
        if (isWrite) {
            try {
                current = await readFile(root.id, proposal.relPath)
            } catch {}
        }
        if (isWrite && current !== proposal.before) {
            result = { ok: false, error: '文件已被外部修改，提案已作废，请重新生成' }
        } else if (isWrite && Array.isArray(selectedHunkIds)) {
            const content = applySelectedHunks(proposal.before, proposal.hunks, selectedHunkIds)
            await writeFile(root.id, proposal.relPath, content)
            markAiWrite(root.id, proposal.relPath)
            result = { ok: true, appliedHunks: selectedHunkIds.length }
        } else {
            result = await applyToolDirect(proposal.name, proposal.args, [root], context)
        }
    } catch (e) {
        result = { ok: false, error: e.message }
    }
    discardProposal(id)
    return result
}
