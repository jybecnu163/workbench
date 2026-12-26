/**
 * HTML / Markdown 分屏预览：类型识别、安全渲染与 iframe srcDoc 构建。
 * 预览文档始终运行在 sandbox="" 的 iframe 中，禁用脚本与同源访问。
 */

const PREVIEW_EXTS = {
  html: 'html',
  htm: 'html',
  md: 'markdown',
  markdown: 'markdown',
}

/** 根据文件名或路径返回预览类型，不支持时返回 null */
export function previewKind(nameOrPath) {
  const name =
    String(nameOrPath || '')
      .split(/[\\/]/)
      .pop() || ''
  const ext = name.split('.').pop()?.toLowerCase()
  return PREVIEW_EXTS[ext] || null
}

/** 转义 HTML 特殊字符 */
export function escapeHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/** 仅允许 http/https/mailto 与相对/锚点 URL，拦截 javascript: 等危险协议 */
export function safeUrl(url) {
  let u = String(url || '')
    .replace(/&amp;/g, '&')
    .trim()
  if (!u || u.startsWith('//')) return ''
  if (/^[a-z][a-z0-9+.-]*:/i.test(u) && !/^(https?:|mailto:)/i.test(u)) return ''
  return u.replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

const BLOCK_START_RE = /^\s*```|^#{1,6}\s+|^\s*([-*_])(\s*\1){2,}\s*$|^\s*>\s?|^\s*[-*+]\s+|^\s*\d+[.)]\s+/

function isBlockStart(line) {
  return BLOCK_START_RE.test(line)
}

function splitRow(line) {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map(c => c.trim())
}

function isTableSeparator(line) {
  return line.includes('-') && /^\s*\|?[\s:|-]+\|?\s*$/.test(line)
}

function inline(text) {
  const codes = []
  let s = escapeHtml(text)
  s = s.replace(/`([^`]+)`/g, (_, code) => {
    codes.push(code)
    return '\u0000C' + (codes.length - 1) + '\u0000'
  })
  s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, alt, url) => {
    const u = safeUrl(url)
    return u ? '<img src="' + u + '" alt="' + alt + '" style="max-width:100%">' : alt
  })
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, url) => {
    const u = safeUrl(url)
    return u ? '<a href="' + u + '" target="_blank" rel="noreferrer">' + label + '</a>' : label
  })
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
  s = s.replace(/__([^_]+)__/g, '<strong>$1</strong>')
  s = s.replace(/\*([^*]+)\*/g, '<em>$1</em>')
  s = s.replace(/(^|[\s(])_([^_]+)_(?=[\s).,!?]|$)/g, '$1<em>$2</em>')
  s = s.replace(/~~([^~]+)~~/g, '<del>$1</del>')
  s = s.replace(/\n/g, '<br>')
  return s.replace(/\u0000C(\d+)\u0000/g, (_, n) => '<code>' + codes[Number(n)] + '</code>')
}

/** 将 Markdown 渲染为经过转义的 HTML，不支持内嵌原始 HTML */
export function renderMarkdown(md) {
  const lines = String(md || '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
  const out = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    if (/^\s*```/.test(line)) {
      const fence = line.match(/^\s*```(\w*)/)
      const lang = fence?.[1] ? ' class="lang-' + escapeHtml(fence[1]) + '"' : ''
      const buf = []
      i++
      while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) buf.push(lines[i++])
      if (i < lines.length) i++
      out.push('<pre><code' + lang + '>' + escapeHtml(buf.join('\n')) + '</code></pre>')
      continue
    }
    if (!line.trim()) {
      i++
      continue
    }
    const heading = line.match(/^(#{1,6})\s+(.*)$/)
    if (heading) {
      const level = heading[1].length
      out.push('<h' + level + '>' + inline(heading[2]) + '</h' + level + '>')
      i++
      continue
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      out.push('<hr>')
      i++
      continue
    }
    if (/^\s*>\s?/.test(line)) {
      const buf = []
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        buf.push(lines[i].replace(/^\s*>\s?/, ''))
        i++
      }
      out.push('<blockquote>' + renderMarkdown(buf.join('\n')) + '</blockquote>')
      continue
    }
    if (line.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const headers = splitRow(line)
      i += 2
      const rows = []
      while (i < lines.length && lines[i].includes('|') && lines[i].trim()) {
        rows.push(splitRow(lines[i]))
        i++
      }
      out.push(
        '<table><thead><tr>' +
          headers.map(c => '<th>' + inline(c) + '</th>').join('') +
          '</tr></thead><tbody>' +
          rows.map(r => '<tr>' + r.map(c => '<td>' + inline(c) + '</td>').join('') + '</tr>').join('') +
          '</tbody></table>'
      )
      continue
    }
    const ul = /^\s*[-*+]\s+/.test(line)
    const ol = /^\s*\d+[.)]\s+/.test(line)
    if (ul || ol) {
      const pattern = ul ? /^\s*[-*+]\s+/ : /^\s*\d+[.)]\s+/
      const tag = ul ? 'ul' : 'ol'
      const items = []
      while (i < lines.length && pattern.test(lines[i])) {
        items.push('<li>' + inline(lines[i].replace(pattern, '')) + '</li>')
        i++
      }
      out.push('<' + tag + '>' + items.join('') + '</' + tag + '>')
      continue
    }
    const buf = [line]
    i++
    while (i < lines.length && lines[i].trim() && !isBlockStart(lines[i])) buf.push(lines[i++])
    out.push('<p>' + inline(buf.join('\n')) + '</p>')
  }
  return out.join('\n')
}

/** 把相对路径的图片 src 改写为授权图片接口地址 */
export function rewriteRelativeAssets(html, assetBase) {
  if (!assetBase || !html) return html || ''
  return String(html).replace(/(\s)src="([^"]+)"/gi, (match, space, url) => {
    if (/^(https?:|mailto:|data:|#|\/|\/\/)/i.test(url)) return match
    const clean = url.replace(/^\.\//, '').split('?')[0].split('#')[0]
    if (!clean) return match
    return space + 'src="' + assetBase + encodeURIComponent(clean) + '"'
  })
}

const PREVIEW_STYLE = `
  body { margin: 16px; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', sans-serif;
    font-size: 14px; line-height: 1.6; word-break: break-word; }
  h1, h2, h3, h4 { line-height: 1.3; margin: 1em 0 0.5em; }
  h1 { border-bottom: 1px solid var(--bd); padding-bottom: 0.3em; }
  a { color: var(--link); }
  pre { background: var(--code-bg); padding: 10px 12px; border-radius: 6px; overflow: auto; }
  code { font-family: Consolas, 'JetBrains Mono', monospace; font-size: 0.9em; }
  :not(pre) > code { background: var(--code-bg); padding: 1px 4px; border-radius: 3px; }
  blockquote { border-left: 3px solid var(--bd); margin: 0.8em 0; padding: 2px 12px; opacity: 0.85; }
  table { border-collapse: collapse; margin: 0.8em 0; max-width: 100%; }
  th, td { border: 1px solid var(--bd); padding: 6px 10px; text-align: left; }
  img { max-width: 100%; }
  hr { border: none; border-top: 1px solid var(--bd); margin: 1.2em 0; }
`

const THEME_COLORS = {
  dark: {
    background: '#1e1f22',
    color: '#d4d4d8',
    '--bd': '#3c3f41',
    '--link': '#4f8cff',
    '--code-bg': '#2b2d30',
  },
  light: {
    background: '#ffffff',
    color: '#24272b',
    '--bd': '#d0d4da',
    '--link': '#2563eb',
    '--code-bg': '#f3f4f6',
  },
}

function styleBlock(theme) {
  const vars = THEME_COLORS[theme] || THEME_COLORS.dark
  const root =
    ':root {' +
    Object.entries(vars)
      .map(([k, v]) => k + ':' + v + ';')
      .join('') +
    '}'
  return '<meta charset="utf-8"><style>' + root + PREVIEW_STYLE + '</style>'
}

/**
 * 构建 iframe 的 srcDoc 文档。
 * @param {{kind: string, content: string, theme?: string, assetBase?: string}} options
 * @returns {string}
 */
export function buildPreviewDoc({ kind, content, theme = 'dark', assetBase = '' }) {
  const head = styleBlock(theme)
  if (kind === 'markdown') {
    const body = rewriteRelativeAssets(renderMarkdown(content), assetBase)
    return '<!doctype html><html><head>' + head + '</head><body>' + body + '</body></html>'
  }
  const raw = String(content || '').replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
  const html = rewriteRelativeAssets(raw, assetBase)
  if (/<html[\s>]/i.test(html)) {
    return /<head[\s>]/i.test(html)
      ? html.replace(/<head([^>]*)>/i, '<head$1>' + head)
      : html.replace(/<html([^>]*)>/i, '<html$1><head>' + head + '</head>')
  }
  return '<!doctype html><html><head>' + head + '</head><body>' + html + '</body></html>'
}
