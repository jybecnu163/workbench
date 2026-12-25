import React, { useEffect, useRef } from 'react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { WebglAddon } from '@xterm/addon-webgl'
import { WebLinksAddon } from '@xterm/addon-web-links'
import { getAuthToken } from '../api.js'
import { registerTailReader, readTerminalTail } from './terminalTail'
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

/** 从输出流中提取 OSC 7 上报的 cwd，返回 {cwd, carry} */
export function extractCwd(data, carry) {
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
  const nextCarry = rest.includes('\x1b]7;') && rest.length < 512 ? rest : ''
  return { cwd, carry: nextCarry }
}

/**
 * 单个终端会话：独立 xterm 实例与 WebSocket/PTY 连接。
 * visible=false（面板折叠）时保持连接，仅跳过 fit。
 */
const DARK_THEME = {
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
  brightWhite: '#ffffff',
}

const LIGHT_THEME = {
  background: '#ffffff',
  foreground: '#24272b',
  cursor: '#2563eb',
  selectionBackground: '#dbeafe',
  black: '#e5e7eb',
  red: '#d93025',
  green: '#15803d',
  yellow: '#b45309',
  blue: '#2563eb',
  magenta: '#9333ea',
  cyan: '#0891b2',
  white: '#111418',
  brightBlack: '#6b7280',
  brightRed: '#ef4444',
  brightGreen: '#16a34a',
  brightYellow: '#d97706',
  brightBlue: '#3b82f6',
  brightMagenta: '#a855f7',
  brightCyan: '#06b6d4',
  brightWhite: '#1f2937',
}

export default function TerminalSession({
  sessionId,
  visible,
  theme = 'dark',
  restartKey = 0,
  clearSignal = 0,
  onCwd,
  onStatus,
}) {
  const containerRef = useRef(null)
  const termRef = useRef(null)
  const fitRef = useRef(null)
  const sendResizeRef = useRef(null)
  const onCwdRef = useRef(onCwd)
  const onStatusRef = useRef(onStatus)
  onCwdRef.current = onCwd
  onStatusRef.current = onStatus

  useEffect(() => {
    const container = containerRef.current
    if (!container) return
    const term = new Terminal({
      fontFamily: "'Cascadia Mono', 'Sarasa Mono SC', 'Microsoft YaHei', Consolas, monospace",
      fontSize: 13,
      lineHeight: 1.25,
      cursorBlink: true,
      scrollback: 5000,
      allowProposedApi: true,
      theme: theme === 'light' ? LIGHT_THEME : DARK_THEME,
    })
    const fit = new FitAddon()
    term.loadAddon(fit)
    term.loadAddon(new WebLinksAddon())
    try {
      const webgl = new WebglAddon()
      webgl.onContextLoss(() => webgl.dispose())
      term.loadAddon(webgl)
    } catch {}
    term.open(container)
    termRef.current = term
    fitRef.current = fit
    const unregisterTail = registerTailReader(sessionId, lines => readTerminalTail(term, lines))

    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:'
    const ws = new WebSocket(
      proto +
        '//' +
        location.host +
        '/api/terminal/ws?cols=' +
        term.cols +
        '&rows=' +
        term.rows +
        '&sid=' +
        encodeURIComponent(String(sessionId)) +
        '&token=' +
        encodeURIComponent(getAuthToken())
    )

    const sendResize = () => {
      if (ws.readyState !== WebSocket.OPEN) return
      ws.send(JSON.stringify({ type: 'resize', cols: term.cols, rows: term.rows }))
    }
    sendResizeRef.current = sendResize

    const dataDisposable = term.onData(data => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'input', data }))
      }
    })

    let carry = ''
    ws.onopen = () => onStatusRef.current?.(sessionId, 'ready')
    ws.onclose = () => onStatusRef.current?.(sessionId, 'closed')
    ws.onerror = () => onStatusRef.current?.(sessionId, 'error')
    ws.onmessage = event => {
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
          onCwdRef.current?.(sessionId, result.cwd)
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'cwd', cwd: result.cwd }))
          }
        }
      } else if (msg.type === 'cwd') {
        onCwdRef.current?.(sessionId, msg.cwd)
      } else if (msg.type === 'exit') {
        onStatusRef.current?.(sessionId, 'closed')
        term.write('\r\n\x1b[33m[终端进程已退出，可点击“重启”]\x1b[0m\r\n')
      } else if (msg.type === 'error') {
        onStatusRef.current?.(sessionId, 'error')
        term.write('\r\n\x1b[31m' + msg.message + '\x1b[0m\r\n')
      }
    }

    const observer = new ResizeObserver(() => {
      if (!container.clientWidth || !container.clientHeight) return
      try {
        fit.fit()
        sendResize()
      } catch {}
    })
    observer.observe(container)
    if (container.clientWidth && container.clientHeight) {
      try {
        fit.fit()
      } catch {}
    }
    onStatusRef.current?.(sessionId, 'connecting')

    return () => {
      unregisterTail()
      observer.disconnect()
      dataDisposable.dispose()
      ws.close()
      sendResizeRef.current = null
      term.dispose()
      termRef.current = null
      fitRef.current = null
    }
  }, [sessionId, restartKey])

  useEffect(() => {
    if (termRef.current) {
      termRef.current.options.theme = theme === 'light' ? LIGHT_THEME : DARK_THEME
    }
  }, [theme])

  useEffect(() => {
    if (clearSignal) termRef.current?.clear()
  }, [clearSignal])

  useEffect(() => {
    if (!visible || !containerRef.current || !fitRef.current) return
    const id = requestAnimationFrame(() => {
      try {
        fitRef.current.fit()
        sendResizeRef.current && sendResizeRef.current()
      } catch {}
    })
    return () => cancelAnimationFrame(id)
  }, [visible])

  return <div ref={containerRef} className="terminal-session-body" />
}
