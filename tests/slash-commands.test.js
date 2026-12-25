import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { SLASH_COMMANDS, matchSlashCommands, detectTrigger } from '../src/components/slashCommands.js'

describe('斜杠命令与补全触发检测', () => {
  it('覆盖五个预设命令且模板非空', () => {
    const ids = SLASH_COMMANDS.map(c => c.id)
    assert.deepEqual(ids, ['explain', 'fix', 'test', 'refactor', 'review'])
    for (const c of SLASH_COMMANDS) {
      assert.match(c.title, /^\//)
      assert.ok(c.template.length > 0)
    }
  })

  it('前缀匹配优先于子串匹配', () => {
    assert.equal(matchSlashCommands('/fix')[0].id, 'fix')
    assert.equal(matchSlashCommands('re')[0].id, 'refactor')
    assert.equal(matchSlashCommands('').length, SLASH_COMMANDS.length)
    assert.equal(matchSlashCommands('zzz').length, 0)
  })

  it('detectTrigger 识别行首或空白后的 / 与 @', () => {
    assert.deepEqual(detectTrigger('/fi', 3), { kind: '/', query: 'fi', start: 0 })
    assert.deepEqual(detectTrigger('请修复 @App', 8), { kind: '@', query: 'App', start: 4 })
    assert.deepEqual(detectTrigger('hello /fix', 10), { kind: '/', query: 'fix', start: 6 })
    assert.equal(detectTrigger('email@domain', 12), null)
    assert.equal(detectTrigger('/fix ', 5), null)
    assert.equal(detectTrigger('hello', 5), null)
  })

  it('detectTrigger 允许 @ 后包含路径分隔符', () => {
    assert.deepEqual(detectTrigger('@src/components/Button', 22), {
      kind: '@',
      query: 'src/components/Button',
      start: 0,
    })
    assert.deepEqual(detectTrigger('请看 @src/', 9), { kind: '@', query: 'src/', start: 3 })
  })
})
