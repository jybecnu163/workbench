import React, { useState, useEffect, useCallback } from 'react'
import { apiGet, apiPost } from '../api'
import { useWorkspaceStore } from '../store/workspaceStore'

export default function GitPanel() {
  const roots = useWorkspaceStore(s => s.roots)
  const loadGitStatus = useWorkspaceStore(s => s.loadGitStatus)
  const invalidateTree = useWorkspaceStore(s => s.invalidateTree)
  const [rootId, setRootId] = useState('')
  const [changes, setChanges] = useState({ staged: [], unstaged: [], untracked: [] })
  const [selected, setSelected] = useState(null)
  const [diff, setDiff] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!rootId && roots.length) setRootId(roots[0].id)
    if (rootId && !roots.some(r => r.id === rootId)) setRootId(roots[0]?.id || '')
  }, [roots, rootId])

  const refresh = useCallback(async () => {
    if (!rootId) return
    const data = await apiGet('/api/git/changes?rootId=' + encodeURIComponent(rootId))
    setChanges(data)
    loadGitStatus().catch(() => {})
    invalidateTree(rootId, '')
  }, [rootId, loadGitStatus, invalidateTree])

  useEffect(() => {
    refresh().catch(e => console.warn('[GitPanel] 加载变更失败：', e))
  }, [refresh])

  useEffect(() => {
    if (!rootId || !selected) {
      setDiff('')
      return
    }
    apiGet(
      '/api/git/diff?rootId=' +
        encodeURIComponent(rootId) +
        '&path=' +
        encodeURIComponent(selected.path) +
        '&staged=' +
        (selected.staged ? '1' : '0')
    )
      .then(res => setDiff(res.diff || ''))
      .catch(e => console.warn('[GitPanel] 加载 diff 失败：', e))
  }, [rootId, selected])

  const run = async (url, body) => {
    setBusy(true)
    try {
      await apiPost(url, body)
      setSelected(null)
      await refresh()
    } catch (e) {
      console.warn('[GitPanel] 操作失败：', e)
    } finally {
      setBusy(false)
    }
  }

  const renderItem = (item, staged) => (
    <div key={(staged ? 'S:' : 'W:') + item.path} className="git-change-item">
      <span className="git-change-status" title={item.status}>
        {item.status}
      </span>
      <span className="git-change-path" title={item.path} onClick={() => setSelected({ path: item.path, staged })}>
        {item.path}
      </span>
      <span className="git-change-actions">
        {!staged && (
          <button disabled={busy} title="暂存" onClick={() => run('/api/git/stage', { rootId, paths: [item.path] })}>
            +
          </button>
        )}
        {staged && (
          <button
            disabled={busy}
            title="取消暂存"
            onClick={() => run('/api/git/unstage', { rootId, paths: [item.path] })}
          >
            −
          </button>
        )}
        {!staged && (
          <button
            disabled={busy}
            title="丢弃改动"
            onClick={() => run('/api/git/restore', { rootId, paths: [item.path] })}
          >
            ↺
          </button>
        )}
      </span>
    </div>
  )

  const total = changes.staged.length + changes.unstaged.length + changes.untracked.length
  return (
    <div className="git-panel">
      <div className="git-toolbar">
        <select value={rootId} onChange={e => setRootId(e.target.value)}>
          {roots.map(r => (
            <option key={r.id} value={r.id}>
              {r.name}
            </option>
          ))}
        </select>
        <span className="git-count">{total} 项变更</span>
      </div>
      <div className="git-change-list">
        {changes.staged.length > 0 && (
          <>
            <div className="git-group-title">已暂存</div>
            {changes.staged.map(item => renderItem(item, true))}
          </>
        )}
        {changes.unstaged.length > 0 && (
          <>
            <div className="git-group-title">未暂存</div>
            {changes.unstaged.map(item => renderItem(item, false))}
          </>
        )}
        {changes.untracked.length > 0 && (
          <>
            <div className="git-group-title">未跟踪</div>
            {changes.untracked.map(item => renderItem(item, false))}
          </>
        )}
        {total === 0 && <div className="git-empty">暂无变更</div>}
      </div>
      {selected && (
        <div className="git-diff-box">
          <div className="git-diff-title">diff · {selected.path}</div>
          <pre className="git-diff-content">{diff || '（无差异，可能是二进制文件或未跟踪文件）'}</pre>
        </div>
      )}
      <div className="git-commit-box">
        <textarea value={message} onChange={e => setMessage(e.target.value)} placeholder="提交说明" rows={2} />
        <button
          disabled={busy || !changes.staged.length || !message.trim()}
          onClick={() => run('/api/git/commit', { rootId, message })}
        >
          提交 {changes.staged.length} 项
        </button>
      </div>
    </div>
  )
}
