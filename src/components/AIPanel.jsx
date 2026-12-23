import React, { useState, useRef, useEffect } from 'react'
import { useAIStore } from '../store/aiStore'
import { useWorkspaceStore } from '../store/workspaceStore'
import { useEditorStore } from '../store/editorStore'
import WorkspaceRootsPanel from './WorkspaceRootsPanel'

const formatSize = (bytes) => {
  if (!bytes) return ''
  const gb = bytes / 1024 / 1024 / 1024
  return gb >= 1
    ? gb.toFixed(1) + ' GB'
    : Math.round(bytes / 1024 / 1024) + ' MB'
}

export default function AIPanel() {
  const tab = useAIStore((s) => s.panelTab)
  const setTab = useAIStore((s) => s.setPanelTab)
  const messages = useAIStore((s) => s.messages)
  const streaming = useAIStore((s) => s.streaming)
  const status = useAIStore((s) => s.status)
  const send = useAIStore((s) => s.send)
  const models = useAIStore((s) => s.models)
  const model = useAIStore((s) => s.model)
  const modelsError = useAIStore((s) => s.modelsError)
  const loadingModels = useAIStore((s) => s.loadingModels)
  const loadModels = useAIStore((s) => s.loadModels)
  const setModel = useAIStore((s) => s.setModel)
  const attachedFiles = useAIStore((s) => s.attachedFiles)
  const removeAttachedFile = useAIStore((s) => s.removeAttachedFile)
  const clearMessages = useAIStore((s) => s.clearMessages)
  const proposals = useAIStore((s) => s.proposals)
  const approveProposal = useAIStore((s) => s.approveProposal)
  const discardProposal = useAIStore((s) => s.discardProposal)
  const [modelMenuOpen, setModelMenuOpen] = useState(false)
  const modelRef = useRef(null)
  const roots = useWorkspaceStore((s) => s.roots)
  const editorTabs = useEditorStore((s) => s.tabs)
  const activeKey = useEditorStore((s) => s.activeKey)
  const [input, setInput] = useState('')
  const listRef = useRef(null)

  useEffect(() => {
    loadModels()
  }, [loadModels])

  useEffect(() => {
    if (!modelMenuOpen) return
    const onDown = (e) => {
      if (modelRef.current && !modelRef.current.contains(e.target)) {
        setModelMenuOpen(false)
      }
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [modelMenuOpen])

  useEffect(() => {
    if (listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight
    }
  }, [messages])

  const buildContext = () => {
    const activeTab = editorTabs.find((t) => t.key === activeKey)
    return {
      roots: roots.map((r) => ({
        id: r.id,
        name: r.name,
        includeInAI: r.includeInAI,
        readOnly: r.readOnly
      })),
      activeFile: activeTab
        ? { rootId: activeTab.rootId, path: activeTab.path }
        : null,
      attachedFiles: attachedFiles.map((f) => ({
        rootId: f.rootId,
        path: f.path,
        name: f.name
      }))
    }
  }

  const handleSend = () => {
    if (!input.trim() || streaming) return
    send(input.trim(), buildContext())
    setInput('')
  }

  return (
    <div className="ai-panel">
      <div className="tool-window-header ai-header">
        <div className="ai-tabs">
          <button
            className={tab === 'chat' ? 'active' : ''}
            onClick={() => setTab('chat')}
          >
            AI 对话
          </button>
          <button
            className={tab === 'roots' ? 'active' : ''}
            onClick={() => setTab('roots')}
          >
            工作目录
          </button>
        </div>
        {tab === 'chat' && (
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
          <div className="chat-list" ref={listRef}>
            {messages.length === 0 && (
              <div className="empty-hint">
                向 AI 描述你的需求，或询问当前文件的代码
              </div>
            )}
            {messages.map((m, i) => (
              <div key={i} className={'chat-msg ' + m.role}>
                <div className="msg-role">
                  {m.role === 'user'
                    ? '你'
                    : m.role === 'tool'
                    ? '工具'
                    : m.role === 'thinking'
                    ? '思考'
                    : 'AI'}
                </div>
                <div className="msg-content">
                  {m.content ||
                    (streaming && m.role === 'assistant' ? '…' : '')}
                </div>
              </div>
            ))}
          </div>
          {proposals.length > 0 && (
            <div className="ai-proposals">
              {proposals.map((p) => (
                <div key={p.id} className="ai-proposal">
                  <div className="ai-proposal-title">
                    ⚠ 需要确认：{p.reason || p.name}
                  </div>
                  <div className="ai-proposal-path">
                    {p.summary || (p.rootId + ':' + p.relPath)}
                  </div>
                  {p.diff && <pre className="ai-proposal-diff">{p.diff}</pre>}
                  <div className="ai-proposal-actions">
                    <button
                      className="primary"
                      onClick={() => approveProposal(p.id, buildContext())}
                    >
                      确认执行
                    </button>
                    <button onClick={() => discardProposal(p.id)}>取消</button>
                  </div>
                </div>
              ))}
            </div>
          )}
          <div className="chat-input-area">
            {attachedFiles.length > 0 && (
              <div className="attached-files">
                {attachedFiles.map((f) => (
                  <span key={f.key} className="attached-file" title={f.path}>
                    📄 {f.name}
                    <button
                      onClick={() => removeAttachedFile(f.key)}
                      title="从对话中移除"
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            )}
            {status && <div className="ai-status">{status}</div>}
            <textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  handleSend()
                }
              }}
              placeholder="输入消息，Enter 发送，Shift+Enter 换行"
              rows={3}
            />
            <div className="chat-input-actions">
              <div className="ai-model-selector" ref={modelRef}>
                <button
                  className="ai-model-button"
                  onClick={() => setModelMenuOpen((v) => !v)}
                  title="选择本地模型"
                >
                  <span className="ai-model-dot" />
                  <span className="ai-model-name">
                    {model || (loadingModels ? '加载模型…' : '选择模型')}
                  </span>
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
                      models.map((m) => (
                        <button
                          key={m.name}
                          className={
                            'ai-model-item' + (m.name === model ? ' active' : '')
                          }
                          onClick={() => {
                            setModel(m.name)
                            setModelMenuOpen(false)
                          }}
                        >
                          <span className="ai-model-check">
                            {m.name === model ? '✓' : ''}
                          </span>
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
              <button onClick={handleSend} disabled={streaming || !input.trim()}>
                {streaming ? '生成中…' : '发送'}
              </button>
            </div>
          </div>
        </>
      ) : (
        <WorkspaceRootsPanel />
      )}
    </div>
  )
}
