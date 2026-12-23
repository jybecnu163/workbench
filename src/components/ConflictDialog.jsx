import React, { useState, useEffect } from 'react'
import { useEditorStore } from '../store/editorStore'

/**
 * 计算两个文本的行级差异（LCS），返回 [{type:' '|'-'|'+', text}]。
 * 超大文件退化为整体替换展示，避免 O(n*m) 内存开销。
 */
function lineDiff(localText, diskText) {
  const a = (localText || '').split('\n')
  const b = (diskText || '').split('\n')
  const n = a.length
  const m = b.length
  if (n * m > 4_000_000) {
    return [
      ...a.map((text) => ({ type: '-', text })),
      ...b.map((text) => ({ type: '+', text }))
    ]
  }
  const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1))
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] =
        a[i] === b[j]
          ? dp[i + 1][j + 1] + 1
          : Math.max(dp[i + 1][j], dp[i][j + 1])
    }
  }
  const rows = []
  let i = 0
  let j = 0
  while (i < n || j < m) {
    if (i < n && j < m && a[i] === b[j]) {
      rows.push({ type: ' ', text: a[i] })
      i++
      j++
    } else if (j < m && (i === n || dp[i][j + 1] >= dp[i + 1][j])) {
      rows.push({ type: '+', text: b[j] })
      j++
    } else {
      rows.push({ type: '-', text: a[i] })
      i++
    }
  }
  return rows
}

/** 折叠连续未变更的行，仅保留变更处上下若干行上下文 */
function collapseContext(rows, context = 3) {
  const keep = new Set()
  rows.forEach((r, idx) => {
    if (r.type !== ' ') keep.add(idx)
  })
  for (const idx of [...keep]) {
    for (let k = idx - context; k <= idx + context; k++) {
      if (k >= 0 && k < rows.length) keep.add(k)
    }
  }
  const out = []
  let skipping = false
  rows.forEach((r, idx) => {
    if (keep.has(idx)) {
      out.push(r)
      skipping = false
    } else if (!skipping) {
      out.push({ type: '…', text: '' })
      skipping = true
    }
  })
  return out
}

/**
 * 外部修改冲突弹窗：本地有未保存更改且磁盘内容变化时显示，
 * 提供「覆盖磁盘」「放弃本地」「查看差异」三种处理方式。
 */
export default function ConflictDialog() {
  const tabs = useEditorStore((s) => s.tabs)
  const activeKey = useEditorStore((s) => s.activeKey)
  const resolveConflict = useEditorStore((s) => s.resolveConflict)
  const [showDiff, setShowDiff] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const candidates = tabs.filter((t) => t.conflict)
  const currentKey =
    (candidates.find((t) => t.key === activeKey) || candidates[0])?.key || null
  useEffect(() => {
    setShowDiff(false)
    setError('')
  }, [currentKey])
  const tab =
    candidates.find((t) => t.key === activeKey) || candidates[0] || null

  if (!tab || !tab.conflict) return null

  const { diskContent, deleted, source } = tab.conflict
  const byAi = source === 'ai'
  const diffRows = showDiff
    ? collapseContext(lineDiff(tab.content, deleted ? '' : diskContent))
    : []

  const choose = async (choice) => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const result = await resolveConflict(tab.key, choice)
      if (result && result.ok === false && !result.conflict) {
        setError('操作失败，请重试')
      } else {
        setShowDiff(false)
      }
    } catch (e) {
      setError(e.message || '操作失败')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="conflict-backdrop">
      <div className="conflict-dialog">
        <div className="conflict-title">
          {deleted ? '文件已被外部删除' : '文件已被外部修改'}
        </div>
        <div className="conflict-desc">
          {byAi ? (
            <>
              <strong>{tab.name}</strong> 已被 AI 修改，而当前标签有你未保存的更改。
              请选择保留哪一方的修改：
            </>
          ) : (
            <>
              <strong>{tab.name}</strong> 在磁盘上已发生变化，而当前标签有未保存的更改。
              请选择处理方式：
            </>
          )}
        </div>
        {error && <div className="conflict-error">{error}</div>}
        {showDiff ? (
          <div className="conflict-diff">
            <div className="conflict-diff-legend">
              <span className="diff-minus">− 本地未保存</span>
              <span className="diff-plus">+ 磁盘最新</span>
            </div>
            <div className="conflict-diff-body">
              {diffRows.map((row, idx) => (
                <div
                  key={idx}
                  className={
                    'diff-line' +
                    (row.type === '-'
                      ? ' diff-del'
                      : row.type === '+'
                        ? ' diff-add'
                        : row.type === '…'
                          ? ' diff-skip'
                          : '')
                  }
                >
                  <span className="diff-sign">{row.type}</span>
                  <span className="diff-text">{row.text || ' '}</span>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className="conflict-actions">
            <button
              className="primary"
              disabled={busy}
              onClick={() => choose('keep-local')}
            >
              {deleted ? '覆盖磁盘（重新创建文件）' : '覆盖磁盘（保留本地修改）'}
            </button>
            <button
              className="danger"
              disabled={busy}
              onClick={() => choose('use-disk')}
            >
              {deleted ? '放弃本地（关闭标签）' : '放弃本地（加载磁盘内容）'}
            </button>
            <button disabled={busy} onClick={() => setShowDiff(true)}>
              查看差异
            </button>
          </div>
        )}
        {showDiff && (
          <div className="conflict-actions">
            <button
              className="primary"
              disabled={busy}
              onClick={() => choose('keep-local')}
            >
              {deleted ? '覆盖磁盘（重新创建文件）' : '覆盖磁盘（保留本地修改）'}
            </button>
            <button
              className="danger"
              disabled={busy}
              onClick={() => choose('use-disk')}
            >
              {deleted ? '放弃本地（关闭标签）' : '放弃本地（加载磁盘内容）'}
            </button>
            <button disabled={busy} onClick={() => setShowDiff(false)}>
              返回
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
