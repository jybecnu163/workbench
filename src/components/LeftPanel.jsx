import React, { useState, useEffect } from 'react'
import FileTree from './FileTree'
import SearchPanel from './SearchPanel'

/**
 * 左侧面板：在「项目目录树」与「全局搜索」之间切换。
 * Ctrl+Shift+F 可直接切到搜索面板。
 */
export default function LeftPanel() {
    const [tab, setTab] = useState('files')

    useEffect(() => {
        const handler = (e) => {
            if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'f') {
                e.preventDefault()
                setTab('search')
            }
        }
        window.addEventListener('keydown', handler)
        return () => window.removeEventListener('keydown', handler)
    }, [])

    return (
        <div className="left-panel">
            <div className="left-tabs">
                <button
                    className={tab === 'files' ? 'active' : ''}
                    onClick={() => setTab('files')}
                >
                    项目
                </button>
                <button
                    className={tab === 'search' ? 'active' : ''}
                    onClick={() => setTab('search')}
                    title="全局搜索 (Ctrl+Shift+F)"
                >
                    搜索
                </button>
            </div>
            {tab === 'files' ? <FileTree /> : <SearchPanel />}
        </div>
    )
}
