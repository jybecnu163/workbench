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
let buildGitNote

before(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'wb-gitnote-'))
  process.chdir(tmp)
  process.env.WORKBENCH_CONFIG_DIR = path.join(tmp, 'config')
  const { addRoot } = await import('../server/workspace.js')
  rootId = (await addRoot({ path: tmp, name: 'repo' })).id
  const git = async (...args) => execFileAsync('git', args, { cwd: tmp })
  await git('init', '-q')
  await git('config', 'user.email', 'test@example.com')
  await git('config', 'user.name', 'Test')
  await fs.writeFile(path.join(tmp, 'a.txt'), 'line1\n')
  await git('add', 'a.txt')
  await git('commit', '-q', '-m', 'init')
  await fs.writeFile(path.join(tmp, 'a.txt'), 'line1\nline2\n')
  buildGitNote = (await import('../server/ai/prompts.js')).buildGitNote
})

after(async () => {
  process.chdir(originalCwd)
  if (originalConfigDir === undefined) delete process.env.WORKBENCH_CONFIG_DIR
  else process.env.WORKBENCH_CONFIG_DIR = originalConfigDir
  await fs.rm(tmp, { recursive: true, force: true })
})

describe('@git 变更上下文', () => {
  const roots = () => [{ id: rootId, name: 'repo', includeInAI: true }]

  it('生成分支、最近提交与变更文件摘要', async () => {
    const note = await buildGitNote({ git: { rootId, scope: 'summary' } }, roots())
    assert.match(note, /【Git 变更】/)
    assert.match(note, /init/)
    assert.match(note, /a\.txt/)
  })

  it('单文件 scope 附带 diff 内容', async () => {
    const note = await buildGitNote({ git: { rootId, scope: 'file', path: 'a.txt' } }, roots())
    assert.match(note, /【文件 diff】a\.txt/)
    assert.match(note, /\+line2/)
  })

  it('未授权根目录返回空', async () => {
    assert.equal(await buildGitNote({ git: { rootId: 'other', scope: 'summary' } }, roots()), '')
  })
})
