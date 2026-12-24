import React, { useState } from 'react'
import { useWorkspaceStore } from '../store/workspaceStore'
import { apiGet } from '../api'

const joinBrowsePath = (base, name) => {
  if (/^[A-Za-z]:[\\/]?$/.test(base)) {
    return base.replace(/[\\/]?$/, '\\') + name
  }
  return base.replace(/[\\/]+$/, '') + '/' + name
}

export default function WorkspaceRootsPanel() {
  const roots = useWorkspaceStore(s => s.roots)
  const workspaces = useWorkspaceStore(s => s.workspaces)
  const activeWorkspaceId = useWorkspaceStore(s => s.activeWorkspaceId)
  const switchWorkspace = useWorkspaceStore(s => s.switchWorkspace)
  const createWorkspace = useWorkspaceStore(s => s.createWorkspace)
  const renameWorkspace = useWorkspaceStore(s => s.renameWorkspace)
  const deleteWorkspace = useWorkspaceStore(s => s.deleteWorkspace)
  const addRoot = useWorkspaceStore(s => s.addRoot)
  const updateRoot = useWorkspaceStore(s => s.updateRoot)
  const removeRoot = useWorkspaceStore(s => s.removeRoot)
  const [showAdd, setShowAdd] = useState(false)
  const [browsePath, setBrowsePath] = useState('')
  const [browseResult, setBrowseResult] = useState(null)
  const [error, setError] = useState('')

  const handleBrowse = async path => {
    try {
      setError('')
      const res = await apiGet('/fs/browse?path=' + encodeURIComponent(path || ''))
      setBrowseResult(res)
      setBrowsePath(res.path)
    } catch (e) {
      setError(e.message)
    }
  }

  const handleConfirmAdd = async () => {
    if (!browseResult) return
    try {
      await addRoot({
        path: browseResult.path,
        name: browsePath.split(/[\\/]/).pop() || browsePath,
      })
      setShowAdd(false)
      setBrowseResult(null)
    } catch (e) {
      setError(e.message)
    }
  }

  const openAdd = () => {
    setShowAdd(true)
    setBrowseResult(null)
    handleBrowse('')
  }

  return (
    <div className="roots-panel">
      <div className="workspace-switcher">
        <select
          value={activeWorkspaceId || ''}
          onChange={e => switchWorkspace(e.target.value).catch(err => setError(err.message))}
        >
          {workspaces.map(w => (
            <option key={w.id} value={w.id}>
              {w.name}（{w.rootCount}）
            </option>
          ))}
        </select>
        <button
          title="新建工作区"
          onClick={() => {
            const name = prompt('新工作区名称', '工作区 ' + (workspaces.length + 1))
            if (name !== null) createWorkspace(name).catch(err => setError(err.message))
          }}
        >
          +
        </button>
        <button
          title="重命名当前工作区"
          onClick={() => {
            const current = workspaces.find(w => w.id === activeWorkspaceId)
            const name = prompt('重命名工作区', current?.name || '')
            if (name !== null) renameWorkspace(activeWorkspaceId, name).catch(err => setError(err.message))
          }}
        >
          ✎
        </button>
        <button
          title="删除当前工作区"
          disabled={workspaces.length <= 1}
          onClick={() => {
            if (confirm('删除当前工作区？不会删除磁盘文件'))
              deleteWorkspace(activeWorkspaceId).catch(err => setError(err.message))
          }}
        >
          ×
        </button>
      </div>
      <div className="roots-header">
        <span>工作目录（{roots.length}）</span>
        <button onClick={openAdd}>+ 添加</button>
      </div>
      {showAdd && (
        <div className="add-root-form">
          <div className="browse-path">{browsePath || '选择目录'}</div>
          {browseResult?.drives?.length > 0 && (
            <div className="drive-list">
              <span className="drive-label">磁盘</span>
              {browseResult.drives.map(drive => (
                <button
                  key={drive}
                  className={'drive-item' + (browsePath.toLowerCase() === drive.toLowerCase() ? ' active' : '')}
                  onClick={() => handleBrowse(drive)}
                >
                  {drive}
                </button>
              ))}
            </div>
          )}
          <button
            onClick={() => handleBrowse(browseResult?.parent || '')}
            disabled={!browseResult || browseResult.isRoot}
          >
            .. 上级
          </button>
          {browseResult && (
            <div className="dir-list">
              {browseResult.dirs.map(d => (
                <div key={d} className="dir-item" onClick={() => handleBrowse(joinBrowsePath(browsePath, d))}>
                  📁 {d}
                </div>
              ))}
              {browseResult.dirs.length === 0 && <div className="empty-hint">无子目录</div>}
            </div>
          )}
          <div className="form-actions">
            <button onClick={handleConfirmAdd} disabled={!browseResult}>
              确认添加当前目录
            </button>
            <button onClick={() => setShowAdd(false)}>取消</button>
          </div>
          {error && <div className="error">{error}</div>}
        </div>
      )}
      <div className="roots-list">
        {roots.map(root => (
          <div key={root.id} className="root-item">
            <div className="root-item-main">
              <div className="root-name">{root.name}</div>
              <div className="root-path">{root.path}</div>
            </div>
            <div className="root-item-actions">
              <label>
                <input
                  type="checkbox"
                  checked={root.includeInAI}
                  onChange={e =>
                    updateRoot(root.id, {
                      includeInAI: e.target.checked,
                    })
                  }
                />
                AI 上下文
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={root.readOnly}
                  onChange={e => updateRoot(root.id, { readOnly: e.target.checked })}
                />
                只读
              </label>
              <button
                onClick={() => {
                  if (confirm('移除此工作目录？不会删除磁盘文件')) removeRoot(root.id)
                }}
              >
                移除
              </button>
            </div>
          </div>
        ))}
        {roots.length === 0 && <div className="empty-hint">尚未添加工作目录</div>}
      </div>
    </div>
  )
}
