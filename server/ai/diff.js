/**
 * 行级 diff 分块与逐块应用。
 * 供 AI 写盘提案生成可逐块接受/拒绝的差异视图。
 */

const MAX_LCS_CELLS = 4_000_000

/**
 * 生成行级编辑序列（context/del/add）。
 * 大文件退化为按位置对齐，避免 O(N*M) 动态规划内存暴涨。
 * @param {string[]} a 原文件行
 * @param {string[]} b 新文件行
 * @returns {Array<{type: 'context'|'del'|'add', text: string, oldLine: number, newLine: number}>}
 */
function buildOps(a, b) {
    const ops = []
    if (a.length * b.length > MAX_LCS_CELLS) {
        const max = Math.max(a.length, b.length)
        let oldLine = 1
        let newLine = 1
        for (let i = 0; i < max; i++) {
            if (a[i] === b[i]) {
                ops.push({
                    type: 'context',
                    text: a[i],
                    oldLine: oldLine++,
                    newLine: newLine++,
                })
            } else {
                if (a[i] !== undefined) ops.push({ type: 'del', text: a[i], oldLine: oldLine++, newLine })
                if (b[i] !== undefined) ops.push({ type: 'add', text: b[i], oldLine, newLine: newLine++ })
            }
        }
        return ops
    }
    const dp = Array.from({ length: a.length + 1 }, () => new Uint32Array(b.length + 1))
    for (let i = a.length - 1; i >= 0; i--) {
        for (let j = b.length - 1; j >= 0; j--) {
            dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1])
        }
    }
    let i = 0
    let j = 0
    let oldLine = 1
    let newLine = 1
    while (i < a.length || j < b.length) {
        if (i < a.length && j < b.length && a[i] === b[j]) {
            ops.push({
                type: 'context',
                text: a[i],
                oldLine: oldLine++,
                newLine: newLine++,
            })
            i++
            j++
        } else if (i < a.length && (j >= b.length || dp[i + 1][j] >= dp[i][j + 1])) {
            ops.push({ type: 'del', text: a[i], oldLine: oldLine++, newLine })
            i++
        } else {
            ops.push({ type: 'add', text: b[j], oldLine, newLine: newLine++ })
            j++
        }
    }
    return ops
}

/**
 * 计算带上下文的 diff 分块。
 * @param {string} before 原内容
 * @param {string} after 新内容
 * @param {number} [contextLines=3] 每块前后保留的上下文行数
 * @returns {Array<{id: string, oldStart: number, oldCount: number, lines: Array<{type: string, text: string}>}>}
 */
export function computeDiffHunks(before, after, contextLines = 3) {
    const ops = buildOps(String(before ?? '').split('\n'), String(after ?? '').split('\n'))
    const changes = ops.map((op, idx) => (op.type === 'context' ? -1 : idx)).filter(idx => idx >= 0)
    if (!changes.length) return []
    const ranges = []
    for (const idx of changes) {
        const start = Math.max(0, idx - contextLines)
        const end = Math.min(ops.length - 1, idx + contextLines)
        const last = ranges[ranges.length - 1]
        if (last && start <= last[1] + 1) last[1] = Math.max(last[1], end)
        else ranges.push([start, end])
    }
    return ranges.map(([s, e], n) => {
        const slice = ops.slice(s, e + 1)
        const firstOld = slice.find(op => op.type !== 'add')?.oldLine
        const prevOld =
            s > 0
                ? ops
                      .slice(0, s)
                      .reverse()
                      .find(op => op.type !== 'add')?.oldLine
                : undefined
        return {
            id: 'h' + (n + 1),
            oldStart: firstOld ?? (prevOld !== undefined ? prevOld + 1 : 1),
            oldCount: slice.filter(op => op.type !== 'add').length,
            lines: slice.map(({ type, text }) => ({ type, text })),
        }
    })
}

/**
 * 仅应用选中的 diff 分块，返回合成后的文件内容。
 * @param {string} before 原内容
 * @param {Array} hunks computeDiffHunks 的结果
 * @param {string[]} selectedIds 要应用的分块 ID
 * @returns {string}
 */
export function applySelectedHunks(before, hunks, selectedIds) {
    const selected = new Set(selectedIds || [])
    const lines = String(before ?? '').split('\n')
    const chosen = (hunks || [])
        .filter(h => selected.has(h.id))
        .slice()
        .sort((a, b) => b.oldStart - a.oldStart)
    for (const hunk of chosen) {
        const replacement = hunk.lines.filter(l => l.type !== 'del').map(l => l.text)
        lines.splice(Math.max(0, hunk.oldStart - 1), hunk.oldCount, ...replacement)
    }
    return lines.join('\n')
}

/**
 * 生成最多 60 行的文本 diff 摘要（兼容旧展示）。
 */
export function buildDiff(before, after) {
    const hunks = computeDiffHunks(before, after, 0)
    const lines = []
    for (const h of hunks) {
        for (const l of h.lines) {
            if (lines.length >= 60) {
                lines.push('…（diff 已截断）')
                return lines.join('\n')
            }
            lines.push((l.type === 'add' ? '+ ' : l.type === 'del' ? '- ' : '  ') + l.text)
        }
    }
    return lines.join('\n')
}
