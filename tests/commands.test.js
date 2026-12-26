import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { SHORTCUTS, matchCommand, filterCommands, buildCommands } from '../src/components/commands.js'

describe('命令面板', () => {
  it('快捷清单覆盖实际绑定的主要快捷键', () => {
    const keys = SHORTCUTS.map(s => s.keys).join(' | ')
    assert.ok(keys.includes('Ctrl+B'))
    assert.ok(keys.includes('Ctrl+Alt+B'))
    assert.ok(keys.includes('Ctrl+`'))
    assert.ok(keys.includes('Ctrl+Shift+F'))
    assert.ok(keys.includes('Ctrl+S'))
    assert.ok(keys.includes('Ctrl+P'))
    assert.ok(keys.includes('Ctrl+Shift+H'))
  })

  it('filterCommands 支持子串与子序列模糊搜索', () => {
    const commands = buildCommands({
      toggleLeft: () => {},
      toggleRight: () => {},
      toggleTerminal: () => {},
      showFiles: () => {},
      showSearch: () => {},
      showGit: () => {},
      save: () => {},
      newTerminal: () => {},
      splitTerminal: () => {},
      showHelp: () => {},
      workspaces: [{ id: 'ws1', name: 'Frontend' }],
      switchWorkspace: () => {},
    })
    assert.equal(filterCommands(commands, '').length, commands.length)
    const git = filterCommands(commands, 'git')
    assert.ok(git.some(c => c.id === 'left.git'))
    assert.equal(matchCommand({ title: '新建终端会话' }, '终端会话'), true)
    assert.equal(matchCommand({ title: '新建终端会话' }, 'xyz'), false)
    assert.ok(filterCommands(commands, '切换工作区').some(c => c.title.includes('Frontend')))
  })

  it('buildCommands 生成的命令可调用对应动作', () => {
    let hit = false
    const commands = buildCommands({
      toggleLeft: () => {},
      toggleRight: () => {},
      toggleTerminal: () => {},
      showFiles: () => {},
      showSearch: () => {},
      showGit: () => {},
      save: () => {},
      newTerminal: () => {
        hit = true
      },
      splitTerminal: () => {},
      showHelp: () => {},
    })
    commands.find(c => c.id === 'terminal.new').run()
    assert.equal(hit, true)
  })

  it('buildCommands 生成历史提问跳转项并调用对应动作', () => {
    let jumped = ''
    const commands = buildCommands({
      showHistory: () => {},
      historyPrompts: [{ id: 'u_1', preview: '解释一下 src/api.js', content: '解释一下 src/api.js' }],
      jumpToHistory: id => {
        jumped = id
      },
    })
    assert.ok(commands.some(c => c.id === 'ai.history.open'))
    const item = commands.find(c => c.id === 'ai.history.u_1')
    assert.ok(item.title.includes('解释一下 src/api.js'))
    item.run()
    assert.equal(jumped, 'u_1')
  })
})
