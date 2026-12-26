import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { parsePathLabeledBlocks, claimsFileWritten } from '../server/ai/write-fallback.js'

describe('AI 写文件兜底解析', () => {
  it('解析「路径标注 + 代码块」配对，支持多个文件', () => {
    const text = [
      '我将在每个目录下创建说明文件：',
      '',
      '### a/README.md',
      '```markdown',
      '# A',
      '```',
      '',
      '**b/README.md**',
      '```md',
      '# B',
      '```',
      '',
      '```js:c/app.js',
      'export default 1',
      '```',
      '',
      '文件已创建并写入。请确认是否需要进一步修改或有其他需求。',
    ].join('\n')
    const blocks = parsePathLabeledBlocks(text)
    assert.equal(blocks.length, 3)
    assert.deepEqual(blocks[0], { path: 'a/README.md', content: '# A' })
    assert.deepEqual(blocks[1], { path: 'b/README.md', content: '# B' })
    assert.deepEqual(blocks[2], { path: 'c/app.js', content: 'export default 1' })
  })

  it('claimsFileWritten 识别虚假完成声明', () => {
    assert.equal(claimsFileWritten('文件已创建并写入。请确认'), true)
    assert.equal(claimsFileWritten('已保存修改'), true)
    assert.equal(claimsFileWritten('请提供更多信息'), false)
  })
})

describe('chatStream 无附件新建场景兜底', () => {
  const originalCwd = process.cwd()
  const originalConfigDir = process.env.WORKBENCH_CONFIG_DIR
  const originalFetch = globalThis.fetch
  let tmp
  let root
  let rootId
  let chatStream
  let approveProposal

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
    tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'wb-fallback-'))
    root = path.join(tmp, 'root')
    await fs.mkdir(root, { recursive: true })
    await fs.mkdir(path.join(root, 'a'), { recursive: true })
    await fs.mkdir(path.join(root, 'b'), { recursive: true })
    process.chdir(tmp)
    process.env.WORKBENCH_CONFIG_DIR = path.join(tmp, 'config')
    const { addRoot } = await import('../server/workspace.js')
    rootId = (await addRoot({ path: root, name: 'proj' })).id
    ;({ chatStream } = await import('../server/ai/chat.js'))
    ;({ approveProposal } = await import('../server/ai/proposals.js'))
  })

  after(async () => {
    globalThis.fetch = originalFetch
    process.chdir(originalCwd)
    if (originalConfigDir === undefined) delete process.env.WORKBENCH_CONFIG_DIR
    else process.env.WORKBENCH_CONFIG_DIR = originalConfigDir
    await fs.rm(tmp, { recursive: true, force: true })
  })

  const runChat = replyText => {
    const events = []
    let ended = false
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
        ended = true
      },
    }
    globalThis.fetch = ollamaReply(replyText)
    return chatStream(
      {
        messages: [{ role: 'user', content: '请在每个目录下创建 README.md' }],
        context: {
          roots: [{ id: rootId, name: 'proj', includeInAI: true, readOnly: false }],
          attachedFiles: [],
        },
        model: 'test-model',
      },
      res
    ).then(() => ({ events, ended }))
  }

  it('模型只打印内容并声称已创建时，生成待确认提案而非静默结束', async () => {
    const reply = [
      '我将创建以下文件：',
      '### a/README.md',
      '```markdown',
      '# A',
      '```',
      '### b/README.md',
      '```markdown',
      '# B',
      '```',
      '文件已创建并写入。请确认是否需要进一步修改或有其他需求。',
    ].join('\n')
    const { events, ended } = await runChat(reply)
    assert.equal(ended, true)
    const proposals = events.filter(e => e.event === 'proposal')
    assert.equal(proposals.length, 2)
    assert.ok(events.some(e => e.event === 'tool_result'))
  })

  it('提案确认后文件真实落盘', async () => {
    const reply = '### a/README.md\n```markdown\n# A\n```\n文件已创建并写入。'
    const { events } = await runChat(reply)
    const proposalEvent = events.find(e => e.event === 'proposal')
    assert.ok(proposalEvent?.data?.id)
    const ctx = { roots: [{ id: rootId, includeInAI: true }] }
    const res = await approveProposal(proposalEvent.data.id, ctx)
    assert.equal(res.ok, true)
    assert.equal(await fs.readFile(path.join(root, 'a', 'README.md'), 'utf-8'), '# A')
  })
})
