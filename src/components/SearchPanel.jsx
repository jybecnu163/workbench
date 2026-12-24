import React, { useState, useEffect, useRef } from 'react'
import { apiPost } from '../api'
import { useEditorStore } from '../store/editorStore'

/**
 * 跨文件搜索面板：支持大小写、全词、正则、路径筛选，
 * 结果按文件分组并高亮命中，支持单条替换与全部替换。
 */
export default function SearchPanel() {
    const [query, setQuery] = useState('')
    const [caseSensitive, setCaseSensitive] = useState(false)
    const [wholeWord, setWholeWord] = useState(false)
    const [regex, setRegex] = useState(false)
    const [glob, setGlob] = useState('')
    const [replaceOpen, setReplaceOpen] = useState(false)
    const [replacement, setReplacement] = useState('')
    const [results, setResults] = useState({files: [], totalMatches: 0, truncated: false})
    const [searching, setSearching] = useState(false)
    const [error, setError] = useState('')
    const [notice, setNotice] = useState('')
    const [collapsed, setCollapsed] = useState({})
    const inputRef = useRef(null)
    const abortRef = useRef(null)
    const openFile = useEditorStore((s) => s.openFile)

    useEffect(() => {
        inputRef.current?.focus()
    }, [])

    /** 组装通用搜索参数 */
    const buildParams = () => ({
        query,
        caseSensitive,
        wholeWord,
        regex,
        glob: glob.trim()
    })

    /** 执行搜索 */
    const doSearch = async () => {
        if (!query) {
            setResults({files: [], totalMatches: 0, truncated: false})
            setError('')
            return
        }
        // 取消上一次未完成的搜索，避免慢请求堆积与过期结果覆盖
        if (abortRef.current) abortRef.current.abort()
        const controller = new AbortController()
        abortRef.current = controller
        setSearching(true)
        setError('')
        setNotice('')
        try {
            const data = await apiPost('/fs/search', buildParams(), controller.signal)
            if (controller.signal.aborted) return
            setResults(data)
            setCollapsed({})
        } catch (e) {
            if (e.name === 'AbortError') return
            setError(e.message)
            setResults({files: [], totalMatches: 0, truncated: false})
        } finally {
            if (abortRef.current === controller) setSearching(false)
        }
    }

    useEffect(() => {
        if (!query) {
            if (abortRef.current) abortRef.current.abort()
            setResults({files: [], totalMatches: 0, truncated: false})
            return
        }
        const timer = setTimeout(doSearch, 250)
        return () => {
            clearTimeout(timer)
            if (abortRef.current) abortRef.current.abort()
        }
    }, [query, caseSensitive, wholeWord, regex, glob])

    /** 点击命中结果：打开文件并跳到对应行 */
    const openMatch = (file, match) => {
        openFile(file.rootId, file.path, match.line).catch(() => {})
    }

    /** 替换单条命中后重新搜索 */
    const handleReplaceOne = async (file, match) => {
        try {
            await apiPost('/fs/replace', {
                mode: 'one',
                ...buildParams(),
                rootId: file.rootId,
                path: file.path,
                line: match.line,
                column: match.column,
                replacement
            })
            setNotice('已替换 1 处')
            doSearch()
        } catch (e) {
            setError(e.message)
        }
    }

    /** 全部替换后重新搜索 */
    const handleReplaceAll = async () => {
        if (!query) return
        try {
            const data = await apiPost('/fs/replace', {
                mode: 'all',
                ...buildParams(),
                replacement
            })
            setNotice(`已替换 ${data.replacements} 处，涉及 ${data.filesChanged} 个文件`)
            doSearch()
        } catch (e) {
            setError(e.message)
        }
    }

    const onKeyDown = (e) => {
        if (e.key === 'Enter') {
            e.preventDefault()
            doSearch()
        }
    }

    return (
        <div className="search-panel">
            <div className="tool-window-header">
                <span>全局搜索</span>
                <span className="spacer" />
                <button
                    className={'search-toggle' + (replaceOpen ? ' active' : '')}
                    onClick={() => setReplaceOpen((v) => !v)}
                    title="展开/收起替换"
                >
                    ▾
                </button>
            </div>

            <div className="search-form">
                <div className="search-input-row">
                    <input
                        ref={inputRef}
                        className="search-input"
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        onKeyDown={onKeyDown}
                        placeholder="搜索内容"
                    />
                    <div className="search-flags">
                        <button
                            className={caseSensitive ? 'active' : ''}
                            onClick={() => setCaseSensitive((v) => !v)}
                            title="区分大小写"
                        >
                            Aa
                        </button>
                        <button
                            className={wholeWord ? 'active' : ''}
                            onClick={() => setWholeWord((v) => !v)}
                            title="全词匹配"
                        >
                            ab
                        </button>
                        <button
                            className={regex ? 'active' : ''}
                            onClick={() => setRegex((v) => !v)}
                            title="使用正则"
                        >
                            .*
                        </button>
                    </div>
                </div>
                <input
                    className="search-input"
                    value={glob}
                    onChange={(e) => setGlob(e.target.value)}
                    onKeyDown={onKeyDown}
                    placeholder="路径筛选，如 src/**/*.js（逗号可分隔多个）"
                />
                {replaceOpen && (
                    <div className="replace-row">
                        <input
                            className="search-input"
                            value={replacement}
                            onChange={(e) => setReplacement(e.target.value)}
                            placeholder="替换为"
                        />
                        <button onClick={handleReplaceAll} disabled={!query}>
                            全部替换
                        </button>
                    </div>
                )}
            </div>

            {(error || notice || searching) && (
                <div className={'search-status' + (error ? ' error' : '')}>
                    {error || notice || '搜索中…'}
                </div>
            )}

            {query && !searching && !error && (
                <div className="search-summary">
                    {results.truncated ? '超过 2000 处，仅显示部分：' : ''}
                    {results.totalMatches} 处结果，分布在 {results.files.length} 个文件
                </div>
            )}

            <div className="search-results">
                {results.files.map((file) => {
                    const key = file.rootId + ':' + file.path
                    const isCollapsed = collapsed[key]
                    return (
                        <div key={key} className="search-file-group">
                            <div
                                className="search-file-header"
                                onClick={() =>
                                    setCollapsed((c) => ({...c, [key]: !isCollapsed}))
                                }
                            >
                                <span className="arrow">{isCollapsed ? '▸' : '▾'}</span>
                                <span className="search-file-name" title={file.path}>
                                    {file.path.split('/').pop()}
                                </span>
                                <span className="search-file-path" title={file.path}>
                                    {file.path}
                                </span>
                                <span className="search-file-count">
                                    {file.matches.length}
                                </span>
                            </div>
                            {!isCollapsed &&
                                file.matches.map((m, i) => (
                                    <div
                                        key={i}
                                        className="search-match"
                                        onClick={() => openMatch(file, m)}
                                        title="点击打开文件并定位到该行"
                                    >
                                        <span className="search-line-no">{m.line}</span>
                                        <span className="search-line-text">
                                            <HighlightedLine match={m} />
                                        </span>
                                        {replaceOpen && (
                                            <button
                                                className="search-replace-one"
                                                onClick={(e) => {
                                                    e.stopPropagation()
                                                    handleReplaceOne(file, m)
                                                }}
                                                title="替换此条"
                                            >
                                                替换
                                            </button>
                                        )}
                                    </div>
                                ))}
                        </div>
                    )
                })}
            </div>
        </div>
    )
}

/** 渲染命中行并把命中片段高亮 */
function HighlightedLine({ match }) {
    const {text, column, endColumn} = match
    const before = text.slice(0, column)
    const hit = text.slice(column, endColumn)
    const after = text.slice(endColumn)
    return (
        <>
            {before}
            <mark>{hit}</mark>
            {after}
        </>
    )
}
