import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)
const originalCwd = process.cwd()
const originalConfigDir = process.env.WORKBENCH_CONFIG_DIR
let tmp
let rootId
let actions

before(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'wb-git-actions-'))
  await execFileAsync('git', ['init', '-q'], { cwd: tmp })
  await execFileAsync('git', ['config', 'user.email', 'test@example.com'], { cwd: tmp })
  await execFileAsync('git', ['config', 'user.name', 'Test'], { cwd: tmp })
  process.chdir(tmp)
  process.env.WORKBENCH_CONFIG_DIR = path.join(tmp, 'cfg')
  const { addRoot } = await import('../server/workspace.js')
  rootId = (await addRoot({ path: tmp })).id
  actions = await import('../server/git-actions.js')
})

after(async () => {
  process.chdir(originalCwd)
  if (originalConfigDir === undefined) delete process.env.WORKBENCH_CONFIG_DIR
  else process.env.WORKBENCH_CONFIG_DIR = originalConfigDir
  await fs.rm(tmp, { recursive: true, force: true })
})

describe('git-actions 暂存/diff/提交/丢弃', () => {
  it('列出未跟踪文件、暂存、取消暂存与查看 diff', async () => {
    await fs.writeFile(path.join(tmp, 'a.txt'), 'v1\n')
    let changes = await actions.gitChanges(rootId)
    assert.ok(changes.untracked.some(c => c.path === 'a.txt'))
    await actions.gitStage(rootId, ['a.txt'])
    changes = await actions.gitChanges(rootId)
    assert.ok(changes.staged.some(c => c.path === 'a.txt'))

    await fs.writeFile(path.join(tmp, 'a.txt'), 'v2\n')
    changes = await actions.gitChanges(rootId)
    assert.ok(changes.unstaged.some(c => c.path === 'a.txt'))
    const diff = await actions.gitDiff(rootId, 'a.txt')
    assert.ok(diff.includes('-v1'))
    assert.ok(diff.includes('+v2'))

    await actions.gitUnstage(rootId, ['a.txt'])
    changes = await actions.gitChanges(rootId)
    assert.ok(!changes.staged.some(c => c.path === 'a.txt'))
  })

  it('提交后变更清空，丢弃改动还原磁盘内容', async () => {
    await actions.gitStage(rootId, ['a.txt'])
    const committed = await actions.gitCommit(rootId, 'initial commit')
    assert.equal(committed.ok, true)
    let changes = await actions.gitChanges(rootId)
    assert.ok(!changes.staged.some(c => c.path === 'a.txt'))
    assert.ok(!changes.unstaged.some(c => c.path === 'a.txt'))

    await fs.writeFile(path.join(tmp, 'a.txt'), 'discard me\n')
    await actions.gitRestore(rootId, ['a.txt'])
    assert.equal((await fs.readFile(path.join(tmp, 'a.txt'), 'utf-8')).replace(/\r\n/g, '\n'), 'v2\n')
  })

  it('拒绝越界路径与只读目录写操作', async () => {
    await assert.rejects(() => actions.gitStage(rootId, ['../outside.txt']), /越界|escap|路径/)
    const { updateRoot, getWorkspace } = await import('../server/workspace.js')
    await updateRoot(rootId, { readOnly: true })
    const roRoot = (await getWorkspace()).roots.find(r => r.id === rootId)
    await assert.rejects(() => actions.gitStage(roRoot.id, ['a.txt']), /只读/)
    await assert.rejects(() => actions.gitCommit(roRoot.id, 'nope'), /只读/)
    await updateRoot(rootId, { readOnly: false })
  })
})
