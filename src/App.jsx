import React, { useEffect, useRef, useState } from 'react'
import { Panel, PanelGroup, PanelResizeHandle } from 'react-resizable-panels'
import LeftPanel from './components/LeftPanel'
import EditorArea from './components/EditorArea'
import AIPanel from './components/AIPanel'
import TerminalPanel from './components/TerminalPanel'
import { useWorkspaceStore } from './store/workspaceStore'
import { useEditorStore } from './store/editorStore'
import { subscribeEvents } from './api'

// App component that manages the layout and functionality of the workbench
export default function App() {
  const load = useWorkspaceStore((s) => s.load)
  const roots = useWorkspaceStore((s) => s.roots)
  const leftRef = useRef(null)
  const rightRef = useRef(null)
  const terminalRef = useRef(null)
  const [terminalCollapsed, setTerminalCollapsed] = useState(false)

  useEffect(() => {
    // Load initial data and subscribe to events that may trigger a reload
    load().catch(() => {})
    useEditorStore
      .getState()
      .hydrateTabs()
      .finally(() => useEditorStore.getState().reconcileAllTabs().catch(() => {}))
    const es = subscribeEvents(
      {
        'root-added': () => load(),
        'root-removed': () => load(),
        'file-change': (payload) => {
          if (payload?.relPath) {
            useEditorStore
              .getState()
              .handleExternalChange(payload.rootId, payload.relPath, payload.source)
              .catch(() => {})
          }
        }
      },
      {
        // 重连成功后补齐断线期间错过的根目录与标签状态
        onReconnect: () => {
          load().catch(() => {})
          useEditorStore.getState().reconcileAllTabs().catch(() => {})
        }
      }
    )
    return () => es.close()
  }, [load])

  useEffect(() => {
    // Handle keyboard shortcuts for toggling panels
    const handler = (e) => {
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

  // Render the workbench layout
  return (
    <div className="app">
      <div className="top-bar">
        <button onClick={toggleLeft} title="切换左侧 (Ctrl+B)">
          ☰
        </button>
        <div className="app-title">Local Workbench</div>
        <div className="spacer" />
        <button onClick={toggleTerminal} title="切换终端 (Ctrl+`)">
          终端
        </button>
        <button onClick={toggleRight} title="切换右侧 (Ctrl+Alt+B)">
          AI
        </button>
      </div>
      <PanelGroup
        direction="vertical"
        className="main-panels"
        autoSaveId="workbench-vertical"
      >
        <Panel defaultSize={72} minSize={30}>
          <PanelGroup
            direction="horizontal"
            autoSaveId="workbench-layout"
          >
            <Panel
              ref={leftRef}
              collapsible
              collapsedSize={0}
              defaultSize={20}
              minSize={10}
              maxSize={50}
            >
              <LeftPanel />
            </Panel>
            <PanelResizeHandle className="resize-handle" />
            <Panel minSize={30}>
              <EditorArea />
            </Panel>
            <PanelResizeHandle className="resize-handle" />
            <Panel
              ref={rightRef}
              collapsible
              collapsedSize={0}
              defaultSize={28}
              minSize={15}
              maxSize={60}
            >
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
          <TerminalPanel
            collapsed={terminalCollapsed}
            onToggle={toggleTerminal}
          />
        </Panel>
      </PanelGroup>
      <div className="status-bar">
        <span>就绪</span>
        <span className="spacer" />
        <span>目录数：{roots.length}</span>
      </div>
    </div>
  )
}
