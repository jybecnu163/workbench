import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { gitStatusForRoot, invalidateGitStatus } from '../server/git-service.js'

const execFileAsync = promisify(execFile)
let tmp
let root

before(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'wb-git-status-'))
  await execFileAsync('git', ['init', '-q'], { cwd: tmp })
  await execFileAsync('git', ['config', 'user.email', 'test@example.com'], { cwd: tmp })
  await execFileAsync('git', ['config', 'user.name', 'Test'], { cwd: tmp })
  root = { id: 'test_git_root', path: tmp }
})

after(async () => {
  invalidateGitStatus(root.id)
  await fs.rm(tmp, { recursive: true, force: true })
})

describe('gitStatusForRoot 缓存与失效', () => {
  it('并发调用合并为同一次查询', () => {
    const a = gitStatusForRoot(root)
    const b = gitStatusForRoot(root)
    assert.equal(a, b)
    return a
  })

  it('缓存有效期内复用结果', async () => {
    const p1 = gitStatusForRoot(root)
    const a = await p1
    const p2 = gitStatusForRoot(root)
    assert.equal(p1, p2)
    assert.deepEqual(a, {})
    assert.deepEqual(await p2, {})
  })

  it('失效后能反映新的文件变更', async () => {
    await fs.writeFile(path.join(tmp, 'new.txt'), 'hello\n')
    invalidateGitStatus(root.id)
    const status = await gitStatusForRoot(root)
    assert.equal(status['new.txt'], 'untracked')
  })

  it('不同根目录使用独立缓存', () => {
    const other = gitStatusForRoot({ id: 'other_root', path: tmp })
    const current = gitStatusForRoot(root)
    assert.notEqual(other, current)
    invalidateGitStatus('other_root')
    return other
  })
})
