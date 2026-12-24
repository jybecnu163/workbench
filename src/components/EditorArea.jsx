import React, {useCallback, useEffect, useRef, useState} from 'react'
import {EditorView} from '@codemirror/view'
import {ChangeSet} from '@codemirror/state'
import {useEditorStore} from '../store/editorStore'
import {useThemeStore} from '../store/themeStore'
import {createEditor} from '../editor/setup'
import {minimalChanges} from '../editor/diff.js'
import ConflictDialog from './ConflictDialog'
import {formatContent} from "../editor/format.js";

export default function EditorArea() {
    const tabs = useEditorStore(s => s.tabs)
    const activeKey = useEditorStore(s => s.activeKey)
    const setActive = useEditorStore(s => s.setActive)
    const close = useEditorStore(s => s.close)
    const closeTabs = useEditorStore(s => s.closeTabs)
    const save = useEditorStore(s => s.save)
    const updateContent = useEditorStore(s => s.updateContent)
    const activeTab = tabs.find(t => t.key === activeKey)
    const [menu, setMenu] = useState(null)

    useEffect(() => {
        if (!menu) return
        const closeMenu = () => setMenu(null)
        const onKey = e => {
            if (e.key === 'Escape') setMenu(null)
        }
        window.addEventListener('mousedown', closeMenu)
        window.addEventListener('keydown', onKey)
        return () => {
            window.removeEventListener('mousedown', closeMenu)
            window.removeEventListener('keydown', onKey)
        }
    }, [menu])

    const menuIndex = menu ? tabs.findIndex(t => t.key === menu.key) : -1

    const runMenuAction = action => {
        const key = menu?.key
        const idx = menuIndex
        setMenu(null)
        if (idx < 0) return
        if (action === 'close') closeTabs([key])
        else if (action === 'close-others') {
            closeTabs(tabs.filter(t => t.key !== key).map(t => t.key))
        } else if (action === 'close-all') {
            closeTabs(tabs.map(t => t.key))
        } else if (action === 'close-left') {
            closeTabs(tabs.slice(0, idx).map(t => t.key))
        } else if (action === 'close-right') {
            closeTabs(tabs.slice(idx + 1).map(t => t.key))
        }
    }

    const menuItems = [
        {label: '关闭', action: 'close', disabled: false},
        {label: '关闭所有', action: 'close-all', disabled: false},
        {label: '关闭其他', action: 'close-others', disabled: tabs.length <= 1},
        {sep: true},
        {label: '关闭左侧', action: 'close-left', disabled: menuIndex <= 0},
        {
            label: '关闭右侧',
            action: 'close-right',
            disabled: menuIndex < 0 || menuIndex >= tabs.length - 1,
        },
    ]

    return (
        <div className="editor-area">
            <div className="tab-bar">
                {tabs.map(tab => (
                    <div
                        key={tab.key}
                        className={'tab' + (tab.key === activeKey ? ' active' : '')}
                        onClick={() => setActive(tab.key)}
                        onContextMenu={e => {
                            e.preventDefault()
                            setActive(tab.key)
                            setMenu({
                                key: tab.key,
                                x: Math.min(e.clientX, window.innerWidth - 170),
                                y: Math.min(e.clientY, window.innerHeight - 190),
                            })
                        }}
                        title={tab.path + '（右键更多关闭操作）'}
                    >
                        <span className="tab-name">{tab.name}</span>
                        {tab.dirty && <span className="dirty-dot">●</span>}
                        <span
                            className="tab-close"
                            onClick={e => {
                                e.stopPropagation()
                                close(tab.key)
                            }}
                        >
              ×
            </span>
                    </div>
                ))}
            </div>
            {activeTab ? (
                activeTab.isImage ? (
                    <ImageViewer tab={activeTab}/>
                ) : (
                    <CodeEditor
                        key={activeTab.key}
                        tab={activeTab}
                        onChange={c => updateContent(activeTab.key, c)}
                        onSave={() => {
                            if (activeTab.largeFile && !activeTab.dirty) return
                            save(activeTab.key).catch(e => console.warn('[EditorArea] 保存失败：', e))
                        }}
                    />
                )
            ) : (
                <div className="editor-empty">
                    <div className="welcome">
                        <h2>Local Workbench</h2>
                        <p>从左侧选择文件开始编辑</p>
                    </div>
                </div>
            )}
            {menu && menuIndex >= 0 && (
                <div className="tab-context-menu" style={{left: menu.x, top: menu.y}}
                     onMouseDown={e => e.stopPropagation()}>
                    {menuItems.map((item, i) =>
                        item.sep ? (
                            <div className="tree-menu-sep" key={'sep' + i}/>
                        ) : (
                            <button key={item.action} disabled={item.disabled}
                                    onClick={() => runMenuAction(item.action)}>
                                {item.label}
                            </button>
                        )
                    )}
                </div>
            )}
            <ConflictDialog/>
        </div>
    )
}

/** 图片预览：以二进制流加载并显示原始尺寸信息 */
function ImageViewer({tab}) {
    const src =
        '/api/fs/image?rootId=' +
        encodeURIComponent(tab.rootId) +
        '&path=' +
        encodeURIComponent(tab.path) +
        '&v=' +
        (tab.reloadVersion || 0)
    return (
        <div className="image-viewer">
            <div className="image-toolbar">
                <span>{tab.name}</span>
                <a href={src} target="_blank" rel="noreferrer">
                    新窗口打开
                </a>
            </div>
            <div className="image-stage">
                <img src={src} alt={tab.name}/>
            </div>
        </div>
    )
}

function CodeEditor({tab, onChange, onSave}) {
    const containerRef = useRef(null)
    const viewRef = useRef(null)
    const onChangeRef = useRef(onChange)
    onChangeRef.current = onChange
    // 外部磁盘重载时同步 CodeMirror 文档，但不触发本地内容变更回调
    const applyingExternalRef = useRef(false)
    const lastReloadRef = useRef(tab.reloadVersion || 0)
    const pendingJump = useEditorStore(s => s.pendingJump)
    const [allowLargeEdit, setAllowLargeEdit] = useState(false)
    const theme = useThemeStore(s => s.theme)
    const readOnly = !!tab.largeFile && !allowLargeEdit

    useEffect(() => {
        setAllowLargeEdit(false)
    }, [tab.key])

    useEffect(() => {
        if (!containerRef.current) return
        const view = createEditor(containerRef.current, {
            content: tab.content,
            language: tab.language,
            large: !!tab.largeFile,
            readOnly,
            theme,
            onChange: c => {
                if (!applyingExternalRef.current) onChangeRef.current(c)
            },
        })
        viewRef.current = view
        lastReloadRef.current = tab.reloadVersion || 0
        return () => {
            view.destroy()
            viewRef.current = null
        }
    }, [tab.key, tab.largeFile, readOnly, theme])

    useEffect(() => {
        const view = viewRef.current
        const version = tab.reloadVersion || 0
        if (!view || version === lastReloadRef.current) return
        lastReloadRef.current = version
        const oldText = view.state.doc.toString()
        if (oldText === tab.content) return
        // 用最小 diff 应用外部变更，并映射光标/选区，避免全文替换造成跳变
        const change = minimalChanges(oldText, tab.content)
        const set = ChangeSet.of([change], oldText.length)
        const main = view.state.selection.main
        const anchor = set.map(main.anchor, 1)
        const head = set.map(main.head, 1)
        applyingExternalRef.current = true
        try {
            view.dispatch({
                changes: set,
                selection: {anchor, head},
            })
        } finally {
            applyingExternalRef.current = false
        }
    }, [tab.reloadVersion, tab.content])

    useEffect(() => {
        const handler = e => {
            if ((e.ctrlKey || e.metaKey) && e.key === 's') {
                e.preventDefault()
                onSave()
            }
        }
        window.addEventListener('keydown', handler)
        return () => window.removeEventListener('keydown', handler)
    }, [onSave])

    useEffect(() => {
        if (!pendingJump || pendingJump.key !== tab.key || !viewRef.current) return
        const line = Math.min(pendingJump.line, viewRef.current.state.doc.lines)
        const pos = viewRef.current.state.doc.line(line).from
        viewRef.current.dispatch({
            selection: {anchor: pos},
            effects: EditorView.scrollIntoView(pos, {y: 'center'}),
        })
        viewRef.current.focus()
    }, [pendingJump, tab.key])

    // 新增：格式化状态
    const [formatting, setFormatting] = useState(false)
    const [formatError, setFormatError] = useState('')

    // 新增：格式化处理
    const handleFormat = useCallback(async () => {
        const view = viewRef.current
        if (!view || formatting || readOnly) return
        setFormatError('')
        setFormatting(true)
        try {
            const oldText = view.state.doc.toString()
            const formatted = await formatContent({
                content: oldText,
                language: tab.language,
                indent: 2,
            })
            if (formatted === oldText) return
            // 全量替换，保留原光标位置并 clamp 到新文本长度内
            const main = view.state.selection.main
            const anchor = Math.min(main.anchor, formatted.length)
            const head = Math.min(main.head, formatted.length)
            view.dispatch({
                changes: {from: 0, to: oldText.length, insert: formatted},
                selection: {anchor, head},
            })
            // 不需要手动调 onChange：updateListener 会触发，进而 updateContent 标脏
        } catch (e) {
            setFormatError(e?.message || '格式化失败')
        } finally {
            setFormatting(false)
        }
    }, [formatting, readOnly, tab.language])

    // 新增：快捷键 Shift+Alt+F（VS Code 约定）
    useEffect(() => {
        const handler = e => {
            if (e.shiftKey && e.altKey && e.key.toLowerCase() === 'f') {
                e.preventDefault()
                handleFormat().then(r => console.log(r))
            }
        }
        window.addEventListener('keydown', handler)
        return () => window.removeEventListener('keydown', handler)
    }, [handleFormat])

    // 新增：切换标签时清掉上一次的错误提示
    useEffect(() => {
        setFormatError('')
    }, [tab.key])

    return (
        <>
            {tab.largeFile && (
                <div className="large-file-banner">
          <span>
            大文件（&gt; 1MB）：
              {readOnly ? '已以只读精简模式打开，避免卡顿' : '已启用可编辑模式，操作可能较慢'}
          </span>
                    <button onClick={() => setAllowLargeEdit(v => !v)}>{readOnly ? '仍要编辑' : '恢复只读'}</button>
                </div>
            )}
            {/* 新增：编辑器工具栏 */}
            <div className="editor-toolbar">
                <button
                    onClick={handleFormat}
                    disabled={readOnly || formatting}
                    title="格式化当前文件（Shift+Alt+F）"
                >
                    {formatting ? '格式化中…' : '格式化'}
                </button>
                <span className="editor-toolbar-hint">Shift+Alt+F</span>
                {formatError && <span className="format-error">{formatError}</span>}
            </div>
            <div ref={containerRef} className="code-editor"/>
        </>
    )
}
