import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

const originalCwd = process.cwd()
const originalConfigDir = process.env.WORKBENCH_CONFIG_DIR
let tmp
let rootId
let parseCommand
let validateCommand
let runCommand
let executeTool
let approveProposal
let discardProposal

before(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'wb-run-'))
  process.chdir(tmp)
  process.env.WORKBENCH_CONFIG_DIR = path.join(tmp, 'config')
  const { addRoot } = await import('../server/workspace.js')
  rootId = (await addRoot({ path: tmp, name: 'proj' })).id
  await fs.writeFile(path.join(tmp, 'hello.txt'), 'hello\n')
  ;({ parseCommand, validateCommand, runCommand } = await import('../server/ai/run-command.js'))
  ;({ executeTool } = await import('../server/ai/tools.js'))
  ;({ approveProposal, discardProposal } = await import('../server/ai/proposals.js'))
})

after(async () => {
  process.chdir(originalCwd)
  if (originalConfigDir === undefined) delete process.env.WORKBENCH_CONFIG_DIR
  else process.env.WORKBENCH_CONFIG_DIR = originalConfigDir
  await fs.rm(tmp, { recursive: true, force: true })
})

describe('@run 受控命令执行', () => {
  const root = () => ({ id: rootId, name: 'proj', path: tmp, includeInAI: true })

  it('parseCommand 拆分参数并拒绝 shell 元字符', () => {
    assert.deepEqual(parseCommand('npm test -- --watch'), ['npm', 'test', '--', '--watch'])
    assert.throws(() => parseCommand('cat a.txt | rm -rf /'), /元字符/)
    assert.throws(() => parseCommand('echo $(whoami)'), /元字符/)
    assert.throws(() => parseCommand('   '), /不能为空/)
  })

  it('validateCommand 白名单与危险命令拦截', () => {
    assert.deepEqual(validateCommand('node -v', root()), ['node', '-v'])
    assert.throws(() => validateCommand('rm -rf .', root()), /不在允许列表/)
    assert.throws(() => validateCommand('npm install', root()), /只读或测试类子命令/)
    assert.throws(() => validateCommand('npm run evil', root()), /被禁止/)
    assert.throws(() => validateCommand('node -e=1', root()), /内联执行/)
    assert.throws(() => validateCommand('node -v', { ...root(), readOnly: true }), /只读/)
  })

  it('runCommand 在授权根目录内执行并捕获输出', async () => {
    const res = await runCommand(root(), 'node -v')
    assert.equal(res.ok, true)
    assert.match(res.output, /^v/)
    assert.equal(res.cwd, tmp)
    const bad = await runCommand(root(), 'node nonexistent-file.js')
    assert.equal(bad.ok, false)
    assert.ok(bad.output.length > 0)
  })

  it('executeTool 生成待确认提案而不直接执行', async () => {
    const result = await executeTool('run_command', { rootId, command: 'node -v' }, [root()], {})
    assert.equal(result.ok, false)
    assert.equal(result.pendingProposal, true)
    assert.equal(result.proposal.name, 'run_command')
    assert.match(result.proposal.diff, /node -v/)
    discardProposal(result.proposal.id)
  })

  it('approveProposal 确认后才执行命令并返回输出', async () => {
    const result = await executeTool('run_command', { rootId, command: 'node -v' }, [root()], {})
    const ctx = { roots: [{ id: rootId, includeInAI: true }] }
    const approved = await approveProposal(result.proposal.id, ctx)
    assert.equal(approved.ok, true)
    assert.match(approved.output, /^v/)
  })
})
