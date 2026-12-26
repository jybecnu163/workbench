import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Panel, PanelGroup, PanelResizeHandle } from 'react-resizable-panels'
import LeftPanel from './components/LeftPanel'
import EditorArea from './components/EditorArea'
import AIPanel from './components/AIPanel'
import TerminalPanel from './components/TerminalPanel'
import ToastContainer from './components/ToastContainer'
import CommandPalette from './components/CommandPalette'
import { buildCommands } from './components/commands'
import { useWorkspaceStore } from './store/workspaceStore'
import { useEditorStore } from './store/editorStore'
import { useThemeStore } from './store/themeStore'
import { useAIStore } from './store/aiStore'
import { buildHistoryPrompts } from './components/chatHistory'
import { previewKind } from './editor/preview.js'
import { subscribeEvents } from './api'

// App component that manages the layout and functionality of the workbench
export default function App() {
  const load = useWorkspaceStore(s => s.load)
  const roots = useWorkspaceStore(s => s.roots)
  const workspaces = useWorkspaceStore(s => s.workspaces)
  const switchWorkspace = useWorkspaceStore(s => s.switchWorkspace)
  const theme = useThemeStore(s => s.theme)
  const toggleTheme = useThemeStore(s => s.toggle)
  const messages = useAIStore(s => s.messages)
  const historyPrompts = useMemo(() => buildHistoryPrompts(messages), [messages])
  const leftRef = useRef(null)
  const rightRef = useRef(null)
  const terminalRef = useRef(null)
  const [terminalCollapsed, setTerminalCollapsed] = useState(false)
  const [palette, setPalette] = useState({ open: false, mode: 'commands' })

  useEffect(() => {
    const warn = (action, e) => console.warn('[App] ' + action + ' 失败：', e)
    // Load initial data and subscribe to events that may trigger a reload
    load().catch(e => warn('加载工作区', e))
    useEditorStore
      .getState()
      .hydrateTabs()
      .finally(() =>
        useEditorStore
          .getState()
          .reconcileAllTabs()
          .catch(e => warn('同步标签', e))
      )
    const es = subscribeEvents(
      {
        'root-added': () => load().catch(e => warn('刷新工作区', e)),
        'root-removed': () => load().catch(e => warn('刷新工作区', e)),
        'workspace-renamed': () => load().catch(e => warn('刷新工作区', e)),
        'workspace-switched': () => {
          load().catch(e => warn('切换工作区后刷新', e))
          useEditorStore
            .getState()
            .reconcileAllTabs()
            .catch(e => warn('切换工作区后同步标签', e))
        },
        'file-change': payload => {
          if (payload?.relPath) {
            useEditorStore
              .getState()
              .handleExternalChange(payload.rootId, payload.relPath, payload.source)
              .catch(e => warn('处理外部变更', e))
          }
        },
      },
      {
        // 重连成功后补齐断线期间错过的根目录与标签状态
        onReconnect: () => {
          load().catch(e => warn('重连后刷新工作区', e))
          useEditorStore
            .getState()
            .reconcileAllTabs()
            .catch(e => warn('重连后同步标签', e))
        },
      }
    )
    return () => es.close()
  }, [load])

  useEffect(() => {
    // Handle keyboard shortcuts for toggling panels
    const handler = e => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'b') {
        e.preventDefault()
        toggleLeft()
      }
      if ((e.ctrlKey || e.metaKey) && e.altKey && e.key === 'b') {
        e.preventDefault()
        toggleRight()
      }
      if ((e.ctrlKey || e.metaKey) && e.key === '`') {
        e.preventDefault()
        toggleTerminal()
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'p') {
        e.preventDefault()
        setPalette({ open: true, mode: 'commands' })
      }
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'v') {
        e.preventDefault()
        const { activeKey, tabs, togglePreview } = useEditorStore.getState()
        const tab = tabs.find(t => t.key === activeKey)
        if (tab && previewKind(tab.name || tab.path)) togglePreview(activeKey)
      }
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'h') {
        e.preventDefault()
        useAIStore.getState().setPanelTab('history')
        if (rightRef.current?.isCollapsed()) rightRef.current.expand()
      }
      if (e.key === 'F1') {
        e.preventDefault()
        setPalette({ open: true, mode: 'commands' })
      }
      if (e.key === '?' && !/INPUT|TEXTAREA|SELECT/.test(e.target?.tagName || '')) {
        e.preventDefault()
        setPalette({ open: true, mode: 'help' })
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [])

  // Function to toggle the left panel
  const toggleLeft = () => {
    const p = leftRef.current
    if (!p) return
    if (p.isCollapsed()) p.expand()
    else p.collapse()
  }

  // Function to toggle the right panel
  const toggleRight = () => {
    const p = rightRef.current
    if (!p) return
    if (p.isCollapsed()) p.expand()
    else p.collapse()
  }

  // Function to toggle the bottom terminal panel
  const toggleTerminal = () => {
    const p = terminalRef.current
    if (!p) return
    if (p.isCollapsed()) p.expand()
    else p.collapse()
  }

  const emitLeftTab = tab => window.dispatchEvent(new CustomEvent('workbench:left-tab', { detail: { tab } }))
  const emitTerminalCommand = action =>
    window.dispatchEvent(new CustomEvent('workbench:terminal-command', { detail: { action } }))

  const commands = useMemo(
    () =>
      buildCommands({
        toggleLeft,
        toggleRight,
        toggleTerminal,
        showFiles: () => emitLeftTab('files'),
        showSearch: () => emitLeftTab('search'),
        showGit: () => emitLeftTab('git'),
        save: () => {
          const { activeKey, save } = useEditorStore.getState()
          if (activeKey) save(activeKey).catch(() => {})
        },
        togglePreview: () => {
          const { activeKey, tabs, togglePreview } = useEditorStore.getState()
          const tab = tabs.find(t => t.key === activeKey)
          if (tab && previewKind(tab.name || tab.path)) togglePreview(activeKey)
        },
        newTerminal: () => emitTerminalCommand('new'),
        splitTerminal: () => emitTerminalCommand('split'),
        showHelp: () => setPalette({ open: true, mode: 'help' }),
        showHistory: () => {
          useAIStore.getState().setPanelTab('history')
          if (rightRef.current?.isCollapsed()) rightRef.current.expand()
        },
        historyPrompts,
        jumpToHistory: id => useAIStore.getState().jumpToMessage(id),
        toggleTheme,
        workspaces,
        switchWorkspace: id => switchWorkspace(id).catch(() => {}),
      }),
    [workspaces, switchWorkspace, toggleTheme, historyPrompts]
  )

  // Render the workbench layout
  return (
    <div className="app">
      <div className="top-bar">
        <button onClick={toggleLeft} title="切换左侧 (Ctrl+B)">
          ☰
        </button>
        <div className="app-title">Local Workbench</div>
        <div className="spacer" />
        <button onClick={() => setPalette({ open: true, mode: 'commands' })} title="命令面板 (Ctrl+P)">
          命令
        </button>
        <button onClick={toggleTheme} title={theme === 'dark' ? '切换浅色主题' : '切换深色主题'}>
          {theme === 'dark' ? '☀' : '☾'}
        </button>
        <button onClick={toggleTerminal} title="切换终端 (Ctrl+`)">
          终端
        </button>
        <button onClick={toggleRight} title="切换右侧 (Ctrl+Alt+B)">
          AI
        </button>
      </div>
      <PanelGroup direction="vertical" className="main-panels" autoSaveId="workbench-vertical">
        <Panel defaultSize={72} minSize={30}>
          <PanelGroup direction="horizontal" autoSaveId="workbench-layout">
            <Panel ref={leftRef} collapsible collapsedSize={0} defaultSize={20} minSize={10} maxSize={50}>
              <LeftPanel />
            </Panel>
            <PanelResizeHandle className="resize-handle" />
            <Panel minSize={30}>
              <EditorArea />
            </Panel>
            <PanelResizeHandle className="resize-handle" />
            <Panel ref={rightRef} collapsible collapsedSize={0} defaultSize={28} minSize={15} maxSize={60}>
              <AIPanel />
            </Panel>
          </PanelGroup>
        </Panel>
        <PanelResizeHandle className="resize-handle-horizontal" />
        <Panel
          ref={terminalRef}
          collapsible
          collapsedSize={0}
          defaultSize={28}
          minSize={10}
          maxSize={70}
          onCollapse={() => setTerminalCollapsed(true)}
          onExpand={() => setTerminalCollapsed(false)}
        >
          <TerminalPanel collapsed={terminalCollapsed} onToggle={toggleTerminal} />
        </Panel>
      </PanelGroup>
      <div className="status-bar">
        <span>就绪</span>
        <span className="spacer" />
        <span>目录数：{roots.length}</span>
      </div>
      <ToastContainer />
      <CommandPalette
        commands={commands}
        open={palette.open}
        initialMode={palette.mode}
        onClose={() => setPalette(p => ({ ...p, open: false }))}
      />
    </div>
  )
}
