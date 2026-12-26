import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { extractOpenQuery, scoreMatch, matchFilesInIndexes } from '../server/ai/open-file.js'

describe('AI 查找并打开文件 · 意图与匹配', () => {
  it('extractOpenQuery 提取中英文打开/查找意图', () => {
    assert.equal(extractOpenQuery('打开 src/api.js'), 'src/api.js')
    assert.equal(extractOpenQuery('帮我找到并打开 chatScroll.js'), 'chatScroll.js')
    assert.equal(extractOpenQuery('请查找文件 README.md'), 'README.md')
    assert.equal(extractOpenQuery('find and open server/ai/chat.js'), 'server/ai/chat.js')
    assert.equal(extractOpenQuery('定位到 tools.js。'), 'tools.js')
    assert.equal(extractOpenQuery('找到 chat 相关文件并打开'), 'chat')
    assert.equal(extractOpenQuery('打开这个文件'), '')
    assert.equal(extractOpenQuery('解释一下这段代码'), '')
  })

  it('scoreMatch 精确路径与文件名优先，支持逐段跳级匹配', () => {
    assert.equal(scoreMatch('server/ai/chat.js', 'server/ai/chat.js'), 100)
    assert.equal(scoreMatch('server/ai/chat.js', 'chat.js'), 90)
    assert.ok(scoreMatch('src/components/Button.jsx', 'comp/Button') > 0)
    assert.equal(scoreMatch('src/App.jsx', 'zzz'), 0)
  })

  it('matchFilesInIndexes 相关度排序并限制候选数', () => {
    const indexes = [
      {
        rootId: 'r1',
        rootName: 'proj',
        files: ['src/chat.js', 'src/chatScroll.js', 'tests/chat-scroll.test.js', 'README.md'],
      },
    ]
    const hits = matchFilesInIndexes(indexes, 'chat.js')
    assert.equal(hits.length, 1)
    assert.equal(hits[0].path, 'src/chat.js')
    const many = matchFilesInIndexes(indexes, 'chat', 2)
    assert.equal(many.length, 2)
    assert.equal(many[0].path, 'src/chat.js')
  })
})

describe('chatStream open_file 查找与打开事件', () => {
  const originalCwd = process.cwd()
  const originalConfigDir = process.env.WORKBENCH_CONFIG_DIR
  const originalFetch = globalThis.fetch
  let tmp
  let rootId
  let chatStream
  let executeTool

  const ollamaReply = text => {
    const encoder = new TextEncoder()
    const lines = [
      JSON.stringify({ message: { content: text }, done: false }),
      JSON.stringify({ message: { content: '' }, done: true }),
    ]
    let i = 0
    return () => ({
      ok: true,
      body: new ReadableStream({
        pull(controller) {
          if (i >= lines.length) return controller.close()
          controller.enqueue(encoder.encode(lines[i++] + '\n'))
        },
      }),
    })
  }

  before(async () => {
    tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'wb-open-'))
    const root = path.join(tmp, 'root')
    await fs.mkdir(path.join(root, 'server', 'ai'), { recursive: true })
    await fs.mkdir(path.join(root, 'src'), { recursive: true })
    await fs.mkdir(path.join(root, 'node_modules'), { recursive: true })
    await fs.writeFile(path.join(root, 'server', 'ai', 'chat.js'), 'export {}\n')
    await fs.writeFile(path.join(root, 'src', 'chatScroll.js'), 'export {}\n')
    await fs.writeFile(path.join(root, 'src', 'chatPanel.js'), 'export {}\n')
    await fs.writeFile(path.join(root, 'node_modules', 'chat.js'), 'ignored\n')
    process.chdir(tmp)
    process.env.WORKBENCH_CONFIG_DIR = path.join(tmp, 'config')
    const { addRoot } = await import('../server/workspace.js')
    rootId = (await addRoot({ path: root, name: 'proj', ignore: ['node_modules'] })).id
    ;({ chatStream } = await import('../server/ai/chat.js'))
    ;({ executeTool } = await import('../server/ai/tools.js'))
  })

  after(async () => {
    globalThis.fetch = originalFetch
    process.chdir(originalCwd)
    if (originalConfigDir === undefined) delete process.env.WORKBENCH_CONFIG_DIR
    else process.env.WORKBENCH_CONFIG_DIR = originalConfigDir
    await fs.rm(tmp, { recursive: true, force: true })
  })

  const roots = () => [{ id: rootId, name: 'proj', includeInAI: true, readOnly: false }]

  const runChat = (content, reply = '好的') => {
    const events = []
    let buffer = ''
    const flushFrames = () => {
      const parts = buffer.split('\n\n')
      buffer = parts.pop() || ''
      for (const frame of parts) {
        const m = frame.match(/^event: (\w+)\ndata: (.*)$/)
        if (m) events.push({ event: m[1], data: JSON.parse(m[2]) })
      }
    }
    const res = {
      setHeader() {},
      flushHeaders() {},
      write(chunk) {
        buffer += String(chunk)
        flushFrames()
      },
      end() {
        flushFrames()
      },
    }
    globalThis.fetch = ollamaReply(reply)
    return chatStream(
      { messages: [{ role: 'user', content }], context: { roots: roots(), attachedFiles: [] }, model: 'test-model' },
      res
    ).then(() => events)
  }

  it('executeTool open_file 单命中返回匹配，多命中返回候选列表', async () => {
    const one = await executeTool(
      'open_file',
      { query: 'chat.js' },
      [{ id: rootId, name: 'proj', path: path.join(tmp, 'root') }],
      {}
    )
    assert.equal(one.ok, true)
    assert.equal(one.matches.length, 1)
    assert.equal(one.matches[0].path, 'server/ai/chat.js')
    const many = await executeTool(
      'open_file',
      { query: 'chat' },
      [{ id: rootId, name: 'proj', path: path.join(tmp, 'root') }],
      {}
    )
    assert.equal(many.ok, true)
    assert.equal(many.matches.length, 3)
    assert.ok(!many.matches.some(m => m.path.includes('node_modules')))
  })

  it('单文件命中时推送 open_file mode=open，直接在编辑区打开', async () => {
    const events = await runChat('帮我找到并打开 chatScroll.js')
    const opened = events.find(e => e.event === 'open_file')
    assert.ok(opened)
    assert.equal(opened.data.mode, 'open')
    assert.equal(opened.data.rootId, rootId)
    assert.equal(opened.data.path, 'src/chatScroll.js')
    assert.ok(events.some(e => e.event === 'done'))
  })

  it('多文件命中时推送 open_file mode=choose 候选列表', async () => {
    const events = await runChat('找到 chat 相关文件并打开')
    const opened = events.find(e => e.event === 'open_file')
    assert.ok(opened)
    assert.equal(opened.data.mode, 'choose')
    assert.equal(opened.data.files.length, 3)
    assert.ok(opened.data.files.some(f => f.path === 'src/chatPanel.js'))
  })

  it('写操作请求不短路，仍走正常写提案流程', async () => {
    const reply = '### src/hello.txt\n```text\nhello\n```\n文件已创建并写入。'
    const events = await runChat('打开 src/hello.txt 并创建文件', reply)
    assert.equal(
      events.some(e => e.event === 'open_file'),
      false
    )
    assert.ok(events.some(e => e.event === 'proposal'))
  })
})
