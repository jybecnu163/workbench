import React, { useState, useCallback, useEffect, useRef } from 'react'
import TerminalSession from './TerminalSession'
import { addSession, ensureSplit, removeSession } from './terminalSessions'
import { useThemeStore } from '../store/themeStore'
import { useTerminalStore } from '../store/terminalStore'

const STATUS_LABEL = {
  connecting: '连接中',
  error: '错误',
  closed: '已退出',
}

/** 底部终端面板：支持多会话标签、左右分屏与折叠保持连接 */
export default function TerminalPanel({ collapsed, onToggle }) {
  const [sessions, setSessions] = useState(() => [{ id: 1, name: '终端 1' }])
  const [activeId, setActiveId] = useState(1)
  const [splitId, setSplitId] = useState(null)
  const [statuses, setStatuses] = useState({})
  const [cwds, setCwds] = useState({})
  const [restartKeys, setRestartKeys] = useState({})
  const [clearSignals, setClearSignals] = useState({})
  const theme = useThemeStore(s => s.theme)

  const handleStatus = useCallback((id, status) => {
    setStatuses(prev => (prev[id] === status ? prev : { ...prev, [id]: status }))
  }, [])
  const setStoreSessions = useTerminalStore(s => s.setSessions)
  const setStoreCwd = useTerminalStore(s => s.setCwd)
  const handleCwd = useCallback(
    (id, cwd) => {
      setCwds(prev => (prev[id] === cwd ? prev : { ...prev, [id]: cwd }))
      setStoreCwd(id, cwd)
    },
    [setStoreCwd]
  )

  useEffect(() => {
    setStoreSessions(sessions.map(s => ({ id: s.id, name: s.name, cwd: cwds[s.id] || '' })))
  }, [sessions, cwds, setStoreSessions])

  const createSession = () => {
    const created = addSession(sessions)
    setSessions(created.sessions)
    setActiveId(created.id)
  }

  const closeSession = id => {
    const res = removeSession(sessions, activeId, splitId, id)
    setSessions(res.sessions)
    setActiveId(res.activeId)
    setSplitId(res.splitId)
    setStatuses(prev => {
      const next = { ...prev }
      delete next[id]
      return next
    })
    setCwds(prev => {
      const next = { ...prev }
      delete next[id]
      return next
    })
  }

  const toggleSplit = () => {
    if (splitId) {
      setSplitId(null)
      return
    }
    const res = ensureSplit(sessions, null)
    setSessions(res.sessions)
    setSplitId(res.splitId)
  }

  const restart = id => setRestartKeys(prev => ({ ...prev, [id]: (prev[id] || 0) + 1 }))
  const clear = id => setClearSignals(prev => ({ ...prev, [id]: (prev[id] || 0) + 1 }))

  const commandsRef = useRef({})
  commandsRef.current = { createSession, toggleSplit }
  useEffect(() => {
    const onCommand = e => {
      const action = e.detail?.action
      if (action === 'new') commandsRef.current.createSession()
      else if (action === 'split') commandsRef.current.toggleSplit()
    }
    window.addEventListener('workbench:terminal-command', onCommand)
    return () => window.removeEventListener('workbench:terminal-command', onCommand)
  }, [])

  const renderSession = id => (
    <TerminalSession
      key={id}
      sessionId={id}
      visible={!collapsed}
      theme={theme}
      restartKey={restartKeys[id] || 0}
      clearSignal={clearSignals[id] || 0}
      onCwd={handleCwd}
      onStatus={handleStatus}
    />
  )

  const currentCwd = cwds[activeId] || ''
  const currentStatus = statuses[activeId]

  return (
    <div className="terminal-panel">
      <div className="terminal-header">
        <div className="terminal-tabs">
          {sessions.map(s => (
            <div
              key={s.id}
              className={'terminal-tab' + (s.id === activeId ? ' active' : '')}
              onClick={() => {
                if (s.id === splitId) setSplitId(activeId)
                setActiveId(s.id)
              }}
              title={cwds[s.id] || s.name}
            >
              <span className={'terminal-dot status-' + (statuses[s.id] || 'connecting')} />
              <span>{s.name}</span>
              {statuses[s.id] && STATUS_LABEL[statuses[s.id]] && (
                <span className="terminal-tab-status">{STATUS_LABEL[statuses[s.id]]}</span>
              )}
              <button
                className="terminal-tab-close"
                title="关闭会话"
                onClick={e => {
                  e.stopPropagation()
                  closeSession(s.id)
                }}
              >
                ×
              </button>
            </div>
          ))}
          <button className="terminal-tab-add" onClick={createSession} title="新建终端会话">
            +
          </button>
        </div>
        {currentCwd && (
          <span className="terminal-cwd" title={currentCwd}>
            {currentCwd}
          </span>
        )}
        <div className="terminal-actions">
          <button className={splitId ? 'active' : ''} onClick={toggleSplit} title="左右分屏">
            分屏
          </button>
          <button onClick={() => restart(activeId)} title="重启当前会话">
            重启
          </button>
          <button onClick={() => clear(activeId)} title="清屏">
            清屏
          </button>
          <button onClick={onToggle} title="收起终端">
            ×
          </button>
        </div>
      </div>
      <div className={'terminal-bodies' + (splitId ? ' split' : '')}>
        <div className="terminal-pane">{renderSession(activeId)}</div>
        {splitId && (
          <div className="terminal-pane">
            <div className="terminal-split-bar">
              <select value={splitId} onChange={e => setSplitId(Number(e.target.value))}>
                {sessions
                  .filter(s => s.id !== activeId)
                  .map(s => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
              </select>
              <button onClick={() => restart(splitId)} title="重启右侧会话">
                重启
              </button>
              <button onClick={() => clear(splitId)} title="清屏">
                清屏
              </button>
              <button onClick={() => setSplitId(null)} title="关闭分屏">
                ×
              </button>
            </div>
            {renderSession(splitId)}
          </div>
        )}
      </div>
      {currentStatus && STATUS_LABEL[currentStatus] && <span className="sr-only">{STATUS_LABEL[currentStatus]}</span>}
    </div>
  )
}
