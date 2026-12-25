import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  sanitizeTerminalText,
  readTerminalTail,
  registerTailReader,
  getTerminalTail,
  listTailSessions,
} from '../src/components/terminalTail.js'
import { collectTerminalCandidates } from '../src/components/mentions.js'
import { buildTerminalNote } from '../server/ai/prompts.js'

describe('@terminal 终端输出引用', () => {
  it('sanitizeTerminalText 脱敏 token 并限制长度', () => {
    const raw = 'logged in with token=abcdef0123456789abcdef0123456789 and Bearer xyz1234567890abcdef\n\n\nlast line'
    const out = sanitizeTerminalText(raw)
    assert.match(out, /token=\[REDACTED\]/)
    assert.match(out, /Bearer \[REDACTED\]/)
    assert.ok(!out.includes('abcdef0123456789'))
    const long = sanitizeTerminalText('x'.repeat(9000), 100)
    assert.ok(long.length <= 130)
    assert.match(long, /已截断/)
  })

  it('readTerminalTail 从 xterm buffer 读取最近 N 行', () => {
    const lines = ['l1', 'l2', 'l3', 'l4']
    const term = {
      buffer: {
        active: {
          length: lines.length,
          getLine: i => ({ translateToString: () => lines[i] }),
        },
      },
    }
    assert.equal(readTerminalTail(term, 2), 'l3\nl4')
    assert.equal(readTerminalTail(null), '')
  })

  it('registerTailReader / getTerminalTail 取脱敏快照并可注销', () => {
    const unregister = registerTailReader('sess-1', () => '$ export token=0123456789abcdef0123456789abcdef')
    assert.ok(listTailSessions().includes('sess-1'))
    assert.match(getTerminalTail('sess-1'), /token=\[REDACTED\]/)
    assert.equal(getTerminalTail('missing'), '')
    unregister()
    assert.ok(!listTailSessions().includes('sess-1'))
  })

  it('collectTerminalCandidates 从会话列表生成候选', () => {
    const cands = collectTerminalCandidates('terminal', {
      terminalSessions: [{ id: 1, name: '终端 1', cwd: '/proj' }],
    })
    assert.equal(cands.length, 1)
    assert.equal(cands[0].token, '@terminal:1')
    assert.equal(cands[0].chip.sessionId, 1)
  })

  it('buildTerminalNote 拼成代码块并截断', () => {
    const note = buildTerminalNote({ terminalTail: { label: '终端 1', text: 'npm test\npass' } })
    assert.match(note, /```text/)
    assert.match(note, /npm test/)
    assert.equal(buildTerminalNote({}), '')
  })
})
