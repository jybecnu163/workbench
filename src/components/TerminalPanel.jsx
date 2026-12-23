import React, { useEffect, useRef, useState } from 'react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { WebglAddon } from '@xterm/addon-webgl'
import { WebLinksAddon } from '@xterm/addon-web-links'
import { getAuthToken } from '../api.js'
import '@xterm/xterm/css/xterm.css'

/** 把 OSC 7 的 file URI 还原为本地路径（兼容 Windows 盘符） */
function decodeOsc7Path(raw) {
  try {
    const u = new URL('file://' + raw)
    let p = decodeURIComponent(u.pathname)
    if (/^\/[A-Za-z]:\//.test(p)) p = p.slice(1).replace(/\//g, '\\')
    return p
  } catch {
    return ''
  }
}

/**
 * 从输出流中提取 OSC 7 上报的 cwd。
 * 返回 { cwd, carry }，carry 为尚未结束的序列片段，供下次调用续接。
 */
function extractCwd(data, carry) {
  const text = carry + data
  const re = /\x1b\]7;file:\/\/([^\x07\x1b]*)(?:\x07|\x1b\\)/g
  let cwd = ''
  let m
  let lastEnd = 0
  while ((m = re.exec(text)) !== null) {
    cwd = decodeOsc7Path(m[1]) || cwd
    lastEnd = re.lastIndex
  }
  const rest = text.slice(lastEnd)
  // 只保留可能未完成的 OSC 7 前缀，避免无限增长
  const nextCarry = rest.includes('\x1b]7;') && rest.length < 512 ? rest : ''
  return { cwd, carry: nextCarry }
}

/**
 * 底部终端面板：xterm.js 渲染 + node-pty 后端，支持中文宽字符与 cwd 自动持久化。
 * collapsed 时保持 WebSocket 连接，终端进程在后台继续运行。
 */
export default function TerminalPanel({ collapsed, onToggle }) {
  const containerRef = useRef(null)
  const termRef = useRef(null)
  const fitRef = useRef(null)
  const wsRef = useRef(null)
  const sendResizeRef = useRef(null)
  const [cwd, setCwd] = useState('')
  const [status, setStatus] = useState('connecting')
  const [restartKey, setRestartKey] = useState(0)

  useEffect(() => {
    const container = containerRef.current
    if (!container) return

    const term = new Terminal({
      fontFamily:
        "'Cascadia Mono', 'Sarasa Mono SC', 'Microsoft YaHei', Consolas, monospace",
      fontSize: 13,
      lineHeight: 1.25,
      cursorBlink: true,
      scrollback: 5000,
      allowProposedApi: true,
      theme: {
        background: '#1e1f22',
        foreground: '#d4d4d8',
        cursor: '#4f8cff',
        selectionBackground: '#2d3a4f',
        black: '#2b2d30',
        red: '#f14c4c',
        green: '#6a9955',
        yellow: '#d7ba7d',
        blue: '#4f8cff',
        magenta: '#c586c0',
        cyan: '#4fc1ff',
        white: '#e8e8ea',
        brightBlack: '#6b6f76',
        brightRed: '#ff8a8a',
        brightGreen: '#a8e08e',
        brightYellow: '#ffe07a',
        brightBlue: '#7eb0ff',
        brightMagenta: '#dfa6db',
        brightCyan: '#8ad9ff',
        brightWhite: '#ffffff'
      }
    })
    const fit = new FitAddon()
    term.loadAddon(fit)
    term.loadAddon(new WebLinksAddon())
    // WebGL 加速渲染；上下文丢失或不可用时自动回退到 Canvas/DOM 渲染
    try {
      const webgl = new WebglAddon()
      webgl.onContextLoss(() => webgl.dispose())
      term.loadAddon(webgl)
    } catch {
    }
    term.open(container)
    termRef.current = term
    fitRef.current = fit

    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:'
    const ws = new WebSocket(
      proto +
        '//' +
        location.host +
        '/api/terminal/ws?cols=' +
        term.cols +
        '&rows=' +
        term.rows +
        '&token=' +
        encodeURIComponent(getAuthToken())
    )
    wsRef.current = ws

    const sendResize = () => {
      if (ws.readyState !== WebSocket.OPEN) return
      ws.send(
        JSON.stringify({ type: 'resize', cols: term.cols, rows: term.rows })
      )
    }
    sendResizeRef.current = sendResize

    const dataDisposable = term.onData((data) => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'input', data }))
      }
    })

    let carry = ''
    ws.onopen = () => setStatus('ready')
    ws.onclose = () => setStatus('closed')
    ws.onerror = () => setStatus('error')
    ws.onmessage = (event) => {
      let msg
      try {
        msg = JSON.parse(event.data)
      } catch {
        return
      }
      if (msg.type === 'output') {
        term.write(msg.data)
        const result = extractCwd(msg.data, carry)
        carry = result.carry
        if (result.cwd) {
          setCwd(result.cwd)
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'cwd', cwd: result.cwd }))
          }
        }
      } else if (msg.type === 'cwd') {
        setCwd(msg.cwd)
      } else if (msg.type === 'exit') {
        setStatus('closed')
        term.write('\r\n\x1b[33m[终端进程已退出，可点击“重启”]\x1b[0m\r\n')
      } else if (msg.type === 'error') {
        setStatus('error')
        term.write('\r\n\x1b[31m' + msg.message + '\x1b[0m\r\n')
      }
    }

    const observer = new ResizeObserver(() => {
      if (!container.clientWidth || !container.clientHeight) return
      try {
        fit.fit()
        sendResize()
      } catch {
      }
    })
    observer.observe(container)
    if (!collapsed && container.clientWidth && container.clientHeight) {
      try {
        fit.fit()
      } catch {
      }
    }

    return () => {
      observer.disconnect()
      dataDisposable.dispose()
      ws.close()
      wsRef.current = null
      sendResizeRef.current = null
      term.dispose()
      termRef.current = null
      fitRef.current = null
    }
  }, [restartKey])

  useEffect(() => {
    if (collapsed || !containerRef.current || !fitRef.current) return
    const id = requestAnimationFrame(() => {
      try {
        fitRef.current.fit()
        sendResizeRef.current && sendResizeRef.current()
      } catch {
      }
    })
    return () => cancelAnimationFrame(id)
  }, [collapsed])

  return (
    <div className="terminal-panel">
      <div className="terminal-header">
        <span className="terminal-title">终端</span>
        {status !== 'ready' && (
          <span className={'terminal-status status-' + status}>
            {status === 'connecting' ? '连接中' : status === 'error' ? '错误' : '已退出'}
          </span>
        )}
        {cwd && (
          <span className="terminal-cwd" title={cwd}>
            {cwd}
          </span>
        )}
        <div className="terminal-actions">
          <button onClick={() => setRestartKey((k) => k + 1)} title="重启终端会话">
            重启
          </button>
          <button onClick={() => termRef.current?.clear()} title="清屏">
            清屏
          </button>
          <button onClick={onToggle} title="收起终端">
            ×
          </button>
        </div>
      </div>
      <div ref={containerRef} className="terminal-body" />
    </div>
  )
}
