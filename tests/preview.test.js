import { describe, it, before } from 'node:test'
import assert from 'node:assert/strict'
import {
  previewKind,
  escapeHtml,
  safeUrl,
  renderMarkdown,
  rewriteRelativeAssets,
  buildPreviewDoc,
} from '../src/editor/preview.js'

describe('HTML / Markdown 分屏预览', () => {
  it('previewKind 识别 html/htm/md/markdown，支持路径与大小写', () => {
    assert.equal(previewKind('README.md'), 'markdown')
    assert.equal(previewKind('docs/guide.MARKDOWN'), 'markdown')
    assert.equal(previewKind('src\\index.HTM'), 'html')
    assert.equal(previewKind('page.html'), 'html')
    assert.equal(previewKind('src/App.jsx'), null)
    assert.equal(previewKind('logo.png'), null)
    assert.equal(previewKind(''), null)
  })

  it('escapeHtml 与 safeUrl 阻断危险协议与标签注入', () => {
    assert.equal(escapeHtml('<a href="x">&\'</a>'), '&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;')
    assert.equal(safeUrl('javascript:alert(1)'), '')
    assert.equal(safeUrl('data:text/html,<script>'), '')
    assert.equal(safeUrl('//evil.com'), '')
    assert.equal(safeUrl('https://example.com?a=1&amp;b=2'), 'https://example.com?a=1&b=2')
    assert.equal(safeUrl('./img.png'), './img.png')
  })

  it('renderMarkdown 渲染标题、强调、代码、列表、引用与表格', () => {
    const md = [
      '# 标题',
      '',
      '**加粗** 与 `code` 和 [链接](https://example.com)',
      '',
      '- 第一项',
      '- 第二项',
      '',
      '1. 有序一',
      '2. 有序二',
      '',
      '> 引用内容',
      '',
      '```js',
      'const x = 1 < 2',
      '```',
      '',
      '| 名称 | 值 |',
      '| --- | --- |',
      '| A | 1 |',
    ].join('\n')
    const html = renderMarkdown(md)
    assert.match(html, /<h1>标题<\/h1>/)
    assert.match(html, /<strong>加粗<\/strong>/)
    assert.match(html, /<code>code<\/code>/)
    assert.match(html, /<a href="https:\/\/example\.com"/)
    assert.match(html, /<ul><li>第一项<\/li><li>第二项<\/li><\/ul>/)
    assert.match(html, /<ol><li>有序一<\/li><li>有序二<\/li><\/ol>/)
    assert.match(html, /<blockquote><p>引用内容<\/p><\/blockquote>/)
    assert.match(html, /<pre><code class="lang-js">const x = 1 &lt; 2<\/code><\/pre>/)
    assert.match(html, /<table><thead><tr><th>名称<\/th><th>值<\/th>/)
  })

  it('Markdown 原始 HTML 与 javascript: 链接被转义/拦截', () => {
    const html = renderMarkdown('<script>alert(1)</script>\n\n[点我](javascript:alert(1))')
    assert.ok(!html.includes('<script>'))
    assert.ok(html.includes('&lt;script&gt;'))
    assert.ok(!html.includes('href="javascript:'))
  })

  it('rewriteRelativeAssets 仅改写相对图片 src，保留绝对与 data URL', () => {
    const base = '/api/fs/image?rootId=r1&token=t&path=docs%2F'
    const html = '<p><img src="./img/a.png"><img src="https://cdn.test/b.png"><img src="data:image/png;base64,AA"></p>'
    const out = rewriteRelativeAssets(html, base)
    assert.match(out, /src="\/api\/fs\/image\?rootId=r1&token=t&path=docs%2Fimg%2Fa\.png"/)
    assert.match(out, /src="https:\/\/cdn\.test\/b\.png"/)
    assert.match(out, /src="data:image\/png;base64,AA"/)
  })

  it('buildPreviewDoc 生成带主题样式的安全文档并移除 script', () => {
    const mdDoc = buildPreviewDoc({ kind: 'markdown', content: '# Hello', theme: 'light' })
    assert.match(mdDoc, /^<!doctype html>/)
    assert.match(mdDoc, /<h1>Hello<\/h1>/)
    assert.match(mdDoc, /background:#ffffff/)
    const htmlDoc = buildPreviewDoc({
      kind: 'html',
      content: '<script>steal()</script><p>Hi</p>',
      theme: 'dark',
    })
    assert.ok(!htmlDoc.includes('<script>'))
    assert.match(htmlDoc, /<p>Hi<\/p>/)
    assert.match(htmlDoc, /background:#1e1f22/)
  })
})

describe('editorStore 分屏预览状态', () => {
  const storage = new Map()
  before(() => {
    globalThis.localStorage = {
      getItem: k => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: k => storage.delete(k),
    }
    globalThis.window = { addEventListener: () => {}, dispatchEvent: () => {} }
  })

  it('togglePreview / setPreview / closeTabs 维护预览标签集合', async () => {
    const { useEditorStore } = await import('../src/store/editorStore.js')
    const store = useEditorStore.getState()
    store.setPreview('r1:README.md', true)
    assert.deepEqual(useEditorStore.getState().previewKeys, ['r1:README.md'])
    store.togglePreview('r1:README.md')
    assert.deepEqual(useEditorStore.getState().previewKeys, [])
    store.setPreview('r1:README.md', true)
    store.setPreview('r1:index.html', true)
    store.closeTabs(['r1:README.md'])
    assert.deepEqual(useEditorStore.getState().previewKeys, ['r1:index.html'])
  })
})
