import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { resolveSafe } from '../server/path-guard.js'

describe('path-guard.resolveSafe', () => {
  let tmp
  let root
  let outside

  before(async () => {
    tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'wb-path-guard-'))
    root = path.join(tmp, 'root')
    outside = path.join(tmp, 'outside')
    await fs.mkdir(path.join(root, 'sub'), { recursive: true })
    await fs.mkdir(outside, { recursive: true })
    await fs.writeFile(path.join(root, 'a.txt'), 'hello')
    await fs.writeFile(path.join(outside, 'secret.txt'), 'secret')
  })

  after(async () => {
    await fs.rm(tmp, { recursive: true, force: true })
  })

  it('允许根目录本身', async () => {
    const result = await resolveSafe(root, '')
    assert.equal(result, await fs.realpath(root))
  })

  it('允许根内已存在的文件与目录', async () => {
    assert.equal(await resolveSafe(root, 'a.txt'), await fs.realpath(path.join(root, 'a.txt')))
    assert.equal(await resolveSafe(root, 'sub'), await fs.realpath(path.join(root, 'sub')))
  })

  it('允许根内尚不存在的新文件路径（ENOENT）', async () => {
    const result = await resolveSafe(root, 'sub/new/deep.txt')
    const realRoot = await fs.realpath(root)
    assert.ok(result.startsWith(realRoot + path.sep))
    assert.ok(result.endsWith(path.join('sub', 'new', 'deep.txt')))
  })

  it('拒绝 ../ 字符串穿越', async () => {
    await assert.rejects(() => resolveSafe(root, '../secret.txt'), /Path escapes root/)
    await assert.rejects(() => resolveSafe(root, 'sub/../../secret.txt'), /Path escapes root/)
  })

  it('拒绝绝对路径逃逸（含 Windows 盘符与 UNC 形态）', async () => {
    await assert.rejects(() => resolveSafe(root, outside), /Path escapes root/)
    await assert.rejects(() => resolveSafe(root, path.join(outside, 'secret.txt')), /Path escapes root/)
    if (process.platform === 'win32') {
      await assert.rejects(() => resolveSafe(root, 'C:\\Windows\\win.ini'), /Path escapes root/)
      await assert.rejects(() => resolveSafe(root, '\\\\server\\share\\file.txt'), /Path escapes root/)
    }
  })

  it('拒绝指向根外的符号链接/junction', async () => {
    const link = path.join(root, 'escape-link')
    const type = process.platform === 'win32' ? 'junction' : 'dir'
    try {
      await fs.symlink(outside, link, type)
    } catch (e) {
      if (e.code === 'EPERM') return // 无符号链接权限时跳过
      throw e
    }
    await assert.rejects(() => resolveSafe(root, 'escape-link/secret.txt'), /Symlink escapes root/)
    // 目标不存在时，仍需对父目录链中的符号链接做 realpath 校验
    await assert.rejects(
      () => resolveSafe(root, 'escape-link/new-dir/deep.txt'),
      /Symlink escapes root/
    )
  })

  it('根目录本身为符号链接时以真实路径为边界', async () => {
    const linkRoot = path.join(tmp, 'link-root')
    const type = process.platform === 'win32' ? 'junction' : 'dir'
    try {
      await fs.symlink(outside, linkRoot, type)
    } catch (e) {
      if (e.code === 'EPERM') return
      throw e
    }
    const result = await resolveSafe(linkRoot, 'secret.txt')
    assert.equal(result, await fs.realpath(path.join(outside, 'secret.txt')))
    await assert.rejects(() => resolveSafe(linkRoot, '../root/a.txt'), /Path escapes root/)
  })
})
