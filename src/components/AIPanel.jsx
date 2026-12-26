import React, { useState, useRef, useEffect, useMemo } from 'react'
import { useAIStore } from '../store/aiStore'
import { useWorkspaceStore } from '../store/workspaceStore'
import { useEditorStore } from '../store/editorStore'
import { useSearchStore } from '../store/searchStore'
import { useTerminalStore } from '../store/terminalStore'
import { getTerminalTail } from './terminalTail'
import WorkspaceRootsPanel from './WorkspaceRootsPanel'
import ProposalDialog from './ProposalDialog'
import InputCompleter from './InputCompleter'
import { detectTrigger, matchSlashCommands } from './slashCommands'
import { buildMentionCandidates, removeToken, extractRunCommand } from './mentions'
import { shouldFollowBottom } from './chatScroll'
import { buildHistoryPrompts, filterHistoryPrompts, formatHistoryTime, messageAnchor } from './chatHistory'

const formatSize = bytes => {
  if (!bytes) return ''
  const gb = bytes / 1024 / 1024 / 1024
  return gb >= 1 ? gb.toFixed(1) + ' GB' : Math.round(bytes / 1024 / 1024) + ' MB'
}

export default function AIPanel() {
  const tab = useAIStore(s => s.panelTab)
  const setTab = useAIStore(s => s.setPanelTab)
  const messages = useAIStore(s => s.messages)
  const streaming = useAIStore(s => s.streaming)
  const status = useAIStore(s => s.status)
  const send = useAIStore(s => s.send)
  const stop = useAIStore(s => s.stop)
  const models = useAIStore(s => s.models)
  const model = useAIStore(s => s.model)
  const modelsError = useAIStore(s => s.modelsError)
  const loadingModels = useAIStore(s => s.loadingModels)
  const loadModels = useAIStore(s => s.loadModels)
  const setModel = useAIStore(s => s.setModel)
  const attachedFiles = useAIStore(s => s.attachedFiles)
  const attachFile = useAIStore(s => s.attachFile)
  const removeAttachedFile = useAIStore(s => s.removeAttachedFile)
  const attachedRefs = useAIStore(s => s.attachedRefs)
  const attachRef = useAIStore(s => s.attachRef)
  const removeRef = useAIStore(s => s.removeRef)
  const clearMessages = useAIStore(s => s.clearMessages)
  const proposals = useAIStore(s => s.proposals)
  const approveProposal = useAIStore(s => s.approveProposal)
  const discardProposal = useAIStore(s => s.discardProposal)
  const focusMessageId = useAIStore(s => s.focusMessageId)
  const focusSeq = useAIStore(s => s.focusSeq)
  const jumpToMessage = useAIStore(s => s.jumpToMessage)
  const [modelMenuOpen, setModelMenuOpen] = useState(false)
  const modelRef = useRef(null)
  const roots = useWorkspaceStore(s => s.roots)
  const treeCache = useWorkspaceStore(s => s.treeCache)
  const mentionIndex = useWorkspaceStore(s => s.mentionIndex)
  const loadMentionIndex = useWorkspaceStore(s => s.loadMentionIndex)
  const editorTabs = useEditorStore(s => s.tabs)
  const searchState = useSearchStore()
  const terminalSessions = useTerminalStore(s => s.sessions)
  const activeKey = useEditorStore(s => s.activeKey)
  const openFile = useEditorStore(s => s.openFile)
  const [pickedFile, setPickedFile] = useState('')
  const [input, setInput] = useState('')
  const [completion, setCompletion] = useState(null)
  const listRef = useRef(null)
  const textareaRef = useRef(null)
  const followBottomRef = useRef(true)
  const [showJumpBottom, setShowJumpBottom] = useState(false)
  const [historyQuery, setHistoryQuery] = useState('')
  const [historyActive, setHistoryActive] = useState(0)
  const [focusedId, setFocusedId] = useState('')
  const historyPrompts = useMemo(() => buildHistoryPrompts(messages), [messages])
  const historyItems = useMemo(() => filterHistoryPrompts(historyPrompts, historyQuery), [historyPrompts, historyQuery])

  useEffect(() => {
    loadModels()
  }, [loadModels])

  useEffect(() => {
    if (!modelMenuOpen) return
    const onDown = e => {
      if (modelRef.current && !modelRef.current.contains(e.target)) {
        setModelMenuOpen(false)
      }
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [modelMenuOpen])

  useEffect(() => {
    const el = listRef.current
    if (el && followBottomRef.current) {
      el.scrollTop = el.scrollHeight
    }
  }, [messages])

  useEffect(() => {
    if (tab !== 'chat' || !followBottomRef.current) return
    const el = listRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [tab])

  useEffect(() => {
    if (!focusSeq || !focusMessageId || tab !== 'chat') return
    const el = listRef.current
    if (!el) return
    const target = Array.from(el.querySelectorAll('[data-msg-id]')).find(
      n => n.getAttribute('data-msg-id') === focusMessageId
    )
    if (!target) return
    followBottomRef.current = false
    setFocusedId(focusMessageId)
    const top = target.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop - 16
    el.scrollTop = Math.max(0, top)
    setShowJumpBottom(!shouldFollowBottom(el))
    const timer = setTimeout(() => setFocusedId(''), 2400)
    return () => clearTimeout(timer)
  }, [focusSeq, focusMessageId, tab])

  const handleListScroll = () => {
    const el = listRef.current
    if (!el) return
    const atBottom = shouldFollowBottom(el)
    followBottomRef.current = atBottom
    setShowJumpBottom(!atBottom)
  }

  const jumpToBottom = () => {
    const el = listRef.current
    followBottomRef.current = true
    setShowJumpBottom(false)
    if (el) el.scrollTop = el.scrollHeight
  }

  const jumpToHistory = item => {
    if (item) jumpToMessage(item.id)
  }

  const reusePrompt = item => {
    if (!item) return
    setTab('chat')
    setInput(item.content)
    setCompletion(null)
    requestAnimationFrame(() => textareaRef.current?.focus())
  }

  const handleHistoryKeyDown = e => {
    if (e.key === 'ArrowDown' && historyItems.length) {
      e.preventDefault()
      setHistoryActive(i => Math.min(historyItems.length - 1, i + 1))
    } else if (e.key === 'ArrowUp' && historyItems.length) {
      e.preventDefault()
      setHistoryActive(i => Math.max(0, i - 1))
    } else if (e.key === 'Enter' && historyItems.length) {
      e.preventDefault()
      jumpToHistory(historyItems[historyActive] || historyItems[0])
    } else if (e.key === 'Escape') {
      e.preventDefault()
      setTab('chat')
    }
  }

  const buildContext = () => {
    const activeTab = editorTabs.find(t => t.key === activeKey)
    return {
      roots: roots.map(r => ({
        id: r.id,
        name: r.name,
        includeInAI: r.includeInAI,
        readOnly: r.readOnly,
      })),
      activeFile: activeTab ? { rootId: activeTab.rootId, path: activeTab.path } : null,
      attachedFiles: attachedFiles.map(f => ({
        rootId: f.rootId,
        path: f.path,
        name: f.name,
      })),
      attachedDirs: attachedRefs.filter(r => r.type === 'dir').map(r => ({ rootId: r.rootId, path: r.path })),
      priorityRoots: attachedRefs.filter(r => r.type === 'root').map(r => r.rootId),
      git: attachedRefs.find(r => r.type === 'git')?.git || null,
      searchHits: attachedRefs.find(r => r.type === 'search')
        ? {
            query: attachedRefs.find(r => r.type === 'search').lastQuery,
            hits: attachedRefs.find(r => r.type === 'search').hits,
          }
        : null,
      terminalTail: attachedRefs.find(r => r.type === 'terminal')
        ? {
            label: attachedRefs.find(r => r.type === 'terminal').tailLabel,
            text: attachedRefs.find(r => r.type === 'terminal').tail,
          }
        : null,
    }
  }

  const buildContextForInput = text => {
    const ctx = buildContext()
    return {
      ...ctx,
      runCommand: extractRunCommand(text, { roots, activeRootId: ctx.activeFile?.rootId }),
    }
  }

  const handleSend = () => {
    if (!input.trim() || streaming) return
    const text = input.trim()
    followBottomRef.current = true
    setShowJumpBottom(false)
    send(text, buildContextForInput(text))
    setInput('')
    setCompletion(null)
  }

  useEffect(() => {
    if (completion?.kind !== '@') return
    for (const r of roots) {
      if (!mentionIndex[r.id]) loadMentionIndex(r.id).catch(() => {})
    }
  }, [completion?.kind, roots, mentionIndex, loadMentionIndex])

  const completionItems = completion
    ? completion.kind === '/'
      ? matchSlashCommands(completion.query)
      : buildMentionCandidates(completion.query, {
          editorTabs,
          treeCache,
          mentionIndex,
          roots,
          searchState,
          terminalSessions,
        })
    : []

  const handleInputChange = e => {
    const value = e.target.value
    setInput(value)
    const trig = detectTrigger(value, e.target.selectionStart ?? value.length)
    setCompletion(trig ? { ...trig, active: 0 } : null)
  }

  const applyCompletionItem = item => {
    if (!completion || !item) return
    const caret = completion.start + 1 + completion.query.length
    if (completion.kind === '/') {
      const next = input.slice(0, completion.start) + item.template + input.slice(caret)
      setInput(next)
      setCompletion(null)
      const pos = completion.start + item.template.length
      requestAnimationFrame(() => {
        const el = textareaRef.current
        if (el) {
          el.focus()
          el.setSelectionRange(pos, pos)
        }
      })
      return
    }
    // '@' 引用：插入 token 并同步附加引用
    const next = input.slice(0, completion.start) + item.token + ' ' + input.slice(caret)
    setInput(next)
    setCompletion(null)
    if (item.chip?.type === 'file') attachFile(item.chip)
    else if (item.chip?.type === 'terminal') {
      const tail = getTerminalTail(item.chip.sessionId)
      attachRef({ ...item.chip, tail, tailLabel: item.title })
    } else if (item.chip) attachRef(item.chip)
    const pos = completion.start + item.token.length + 1
    requestAnimationFrame(() => {
      const el = textareaRef.current
      if (el) {
        el.focus()
        el.setSelectionRange(pos, pos)
      }
    })
  }

  const removeAttachedFileWithToken = f => {
    removeAttachedFile(f.key)
    setInput(t => removeToken(t, f.token || '@' + f.name))
  }

  const removeRefWithToken = r => {
    removeRef(r.key)
    setInput(t => removeToken(t, r.token))
  }

  const handleInputKeyDown = e => {
    if (completion && completionItems.length > 0) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        const delta = e.key === 'ArrowDown' ? 1 : -1
        setCompletion(c => ({ ...c, active: (c.active + delta + completionItems.length) % completionItems.length }))
        return
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault()
        applyCompletionItem(completionItems[completion.active] || completionItems[0])
        return
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        setCompletion(null)
        return
      }
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      handleSend()
    }
  }

  return (
    <div className="ai-panel">
      <div className="tool-window-header ai-header">
        <div className="ai-tabs">
          <button className={tab === 'chat' ? 'active' : ''} onClick={() => setTab('chat')}>
            AI 对话
          </button>
          <button className={tab === 'history' ? 'active' : ''} onClick={() => setTab('history')}>
            历史提问{historyPrompts.length ? ' (' + historyPrompts.length + ')' : ''}
          </button>
          <button className={tab === 'roots' ? 'active' : ''} onClick={() => setTab('roots')}>
            工作目录
          </button>
        </div>
        {(tab === 'chat' || tab === 'history') && (
          <button
            className="ai-clear"
            disabled={messages.length === 0}
            onClick={() => {
              if (confirm('清空当前对话历史？此操作不可恢复')) clearMessages()
            }}
            title="清空对话历史"
          >
            清空
          </button>
        )}
      </div>
      {tab === 'chat' ? (
        <>
          <div className="chat-list-wrap">
            <div className="chat-list" ref={listRef} onScroll={handleListScroll}>
              {messages.length === 0 && <div className="empty-hint">向 AI 描述你的需求，或询问当前文件的代码</div>}
              {messages.map((m, i) =>
                m.role === 'file-picker' ? (
                  <div key={m.id || i} className="file-picker">
                    <div className="msg-role">AI</div>
                    <div className="file-picker-title">{m.title}</div>
                    <div className="file-picker-list">
                      {(m.files || []).map(f => {
                        const key = f.rootId + ':' + f.path
                        return (
                          <button
                            key={key}
                            className={'file-picker-item' + (pickedFile === key ? ' picked' : '')}
                            onClick={() => {
                              setPickedFile(key)
                              openFile(f.rootId, f.path).catch(() => {})
                            }}
                            title={f.rootName ? f.rootName + ' / ' + f.path : f.path}
                          >
                            <span className="file-picker-icon">📄</span>
                            <span className="file-picker-name">{f.name}</span>
                            <span className="file-picker-path">
                              {f.rootName ? f.rootName + ' / ' : ''}
                              {f.path}
                            </span>
                            {pickedFile === key && <span className="file-picker-check">✓</span>}
                          </button>
                        )
                      })}
                    </div>
                  </div>
                ) : (
                  <div
                    key={m.id || i}
                    data-msg-id={messageAnchor(m, i)}
                    className={'chat-msg ' + m.role + (focusedId === messageAnchor(m, i) ? ' focused' : '')}
                  >
                    <div className="msg-role">
                      {m.role === 'user' ? '你' : m.role === 'tool' ? '工具' : m.role === 'thinking' ? '思考' : 'AI'}
                    </div>
                    <div className="msg-content">{m.content || (streaming && m.role === 'assistant' ? '…' : '')}</div>
                  </div>
                )
              )}
            </div>
            {showJumpBottom && (
              <button className="chat-jump-bottom" onClick={jumpToBottom} title="回到底部">
                ↓ 回到底部
              </button>
            )}
          </div>
          <ProposalDialog
            proposals={proposals}
            onApprove={(id, selectedHunkIds) => approveProposal(id, buildContext(), selectedHunkIds)}
            onDiscard={discardProposal}
          />
          <div className="chat-input-area">
            {(attachedFiles.length > 0 || attachedRefs.length > 0) && (
              <div className="attached-files">
                {attachedFiles.map(f => (
                  <span key={f.key} className="attached-file" title={f.path}>
                    {f.icon || '📄'} {f.name}
                    <button onClick={() => removeAttachedFileWithToken(f)} title="从对话中移除">
                      ×
                    </button>
                  </span>
                ))}
                {attachedRefs.map(r => (
                  <span key={r.key} className="attached-file" title={r.desc || r.label}>
                    {r.icon || '🔗'} {r.label}
                    <button onClick={() => removeRefWithToken(r)} title="从对话中移除">
                      ×
                    </button>
                  </span>
                ))}
              </div>
            )}
            {status && <div className="ai-status">{status}</div>}
            <div className="chat-input-completer-wrap">
              <InputCompleter
                items={completionItems.map(c => ({ id: c.id, title: c.title, desc: c.desc, icon: c.icon }))}
                active={completion?.active || 0}
                onSelect={item => applyCompletionItem(completionItems.find(c => c.id === item.id))}
                onHover={i => setCompletion(c => (c ? { ...c, active: i } : c))}
                onMouseDown={e => e.preventDefault()}
                emptyHint={completion?.kind === '@' ? '输入文件名片段以引用文件' : undefined}
              />
              <textarea
                ref={textareaRef}
                value={input}
                onChange={handleInputChange}
                onKeyDown={handleInputKeyDown}
                placeholder="输入消息，Enter 发送，/ 斜杠命令，@ 引用文件（Shift+Enter 换行）"
                rows={3}
              />
            </div>
            <div className="chat-input-actions">
              <div className="ai-model-selector" ref={modelRef}>
                <button className="ai-model-button" onClick={() => setModelMenuOpen(v => !v)} title="选择本地模型">
                  <span className="ai-model-dot" />
                  <span className="ai-model-name">{model || (loadingModels ? '加载模型…' : '选择模型')}</span>
                  <span className="ai-model-caret">▾</span>
                </button>
                {modelMenuOpen && (
                  <div className="ai-model-menu">
                    <div className="ai-model-menu-title">
                      <span>本地模型 · Ollama</span>
                      <button onClick={loadModels} title="刷新模型列表">
                        ↻
                      </button>
                    </div>
                    {models.length > 0 ? (
                      models.map(m => (
                        <button
                          key={m.name}
                          className={'ai-model-item' + (m.name === model ? ' active' : '')}
                          onClick={() => {
                            setModel(m.name)
                            setModelMenuOpen(false)
                          }}
                        >
                          <span className="ai-model-check">{m.name === model ? '✓' : ''}</span>
                          <span className="ai-model-item-name">{m.name}</span>
                          <span className="ai-model-size">{formatSize(m.size)}</span>
                        </button>
                      ))
                    ) : (
                      <div className="ai-model-empty">
                        {loadingModels
                          ? '正在读取 Ollama 模型…'
                          : modelsError || '未检测到本地模型，请先执行 ollama pull'}
                      </div>
                    )}
                  </div>
                )}
              </div>
              {streaming && (
                <button className="ai-stop-button" onClick={stop}>
                  ■ 停止生成
                </button>
              )}
              <button onClick={handleSend} disabled={streaming || !input.trim()}>
                {streaming ? '生成中…' : '发送'}
              </button>
            </div>
          </div>
        </>
      ) : tab === 'history' ? (
        <div className="chat-history">
          <div className="chat-history-search">
            <input
              value={historyQuery}
              onChange={e => {
                setHistoryQuery(e.target.value)
                setHistoryActive(0)
              }}
              onKeyDown={handleHistoryKeyDown}
              placeholder="搜索历史提问…"
            />
            <span className="chat-history-count">{historyItems.length} 条</span>
          </div>
          <div className="chat-history-list">
            {historyItems.map((p, i) => (
              <div
                key={p.id}
                className={'chat-history-item' + (i === historyActive ? ' active' : '')}
                onMouseEnter={() => setHistoryActive(i)}
                onClick={() => jumpToHistory(p)}
                title={p.content}
              >
                <span className="chat-history-index">#{p.index + 1}</span>
                <div className="chat-history-body">
                  <div className="chat-history-text">{p.preview}</div>
                  <div className="chat-history-meta">{formatHistoryTime(p.ts)}</div>
                </div>
                <button
                  className="chat-history-reuse"
                  title="填入输入框"
                  onClick={e => {
                    e.stopPropagation()
                    reusePrompt(p)
                  }}
                >
                  ↺
                </button>
              </div>
            ))}
            {historyItems.length === 0 && (
              <div className="empty-hint">{historyPrompts.length ? '无匹配的历史提问' : '暂无历史提问'}</div>
            )}
          </div>
          <div className="palette-footer">↑↓ 选择 · Enter 跳转 · Esc 返回对话</div>
        </div>
      ) : (
        <WorkspaceRootsPanel />
      )}
    </div>
  )
}
