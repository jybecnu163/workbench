import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

const originalCwd = process.cwd()
const originalConfigDir = process.env.WORKBENCH_CONFIG_DIR
let tmp
let rootId
let readOnlyRootId
let files

before(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'wb-files-'))
  process.chdir(tmp)
  process.env.WORKBENCH_CONFIG_DIR = path.join(tmp, 'config')
  const { addRoot } = await import('../server/workspace.js')
  rootId = (await addRoot({ path: tmp, name: 'writable' })).id
  const roDir = path.join(tmp, 'readonly')
  await fs.mkdir(roDir, { recursive: true })
  readOnlyRootId = (await addRoot({ path: roDir, name: 'readonly', readOnly: true })).id
  files = await import('../server/fs/files.js')
})

after(async () => {
  process.chdir(originalCwd)
  if (originalConfigDir === undefined) delete process.env.WORKBENCH_CONFIG_DIR
  else process.env.WORKBENCH_CONFIG_DIR = originalConfigDir
  await fs.rm(tmp, { recursive: true, force: true })
})

describe('fs/files 读写与安全约束', () => {
  it('listIndex 递归列出任意层级文件与目录并遵循 ignore', async () => {
    const deep = path.join(tmp, 'src', 'components', 'ui')
    await fs.mkdir(deep, { recursive: true })
    await fs.mkdir(path.join(tmp, 'node_modules', 'pkg'), { recursive: true })
    await fs.writeFile(path.join(deep, 'Button.jsx'), 'export {}')
    await fs.writeFile(path.join(tmp, 'node_modules', 'pkg', 'index.js'), 'x')
    const idx = await files.listIndex(rootId)
    assert.ok(idx.files.includes('src/components/ui/Button.jsx'))
    assert.ok(idx.dirs.includes('src'))
    assert.ok(idx.dirs.includes('src/components'))
    assert.ok(idx.dirs.includes('src/components/ui'))
    assert.ok(!idx.files.some(f => f.startsWith('node_modules/')))
  })

  it('expectedContent 不符时抛 FileConflictError 且保留磁盘内容', async () => {
    await files.writeFile(rootId, 'conflict.txt', 'v1')
    await assert.rejects(
      () => files.writeFile(rootId, 'conflict.txt', 'v2', 'stale'),
      err => {
        assert.equal(err.code, 'FILE_CONFLICT')
        assert.equal(err.diskContent, 'v1')
        return true
      }
    )
    assert.equal(await files.readFile(rootId, 'conflict.txt'), 'v1')
    await files.writeFile(rootId, 'conflict.txt', 'v2', 'v1')
    assert.equal(await files.readFile(rootId, 'conflict.txt'), 'v2')
  })

  it('只读根目录拒绝写入、创建、重命名与删除', async () => {
    await assert.rejects(() => files.writeFile(readOnlyRootId, 'a.txt', 'x'), /read-only/)
    await assert.rejects(() => files.createDir(readOnlyRootId, 'd'), /read-only/)
    await assert.rejects(() => files.renamePath(readOnlyRootId, 'a', 'b'), /read-only/)
    await assert.rejects(() => files.deleteFile(readOnlyRootId, 'a.txt'), /read-only/)
    await assert.rejects(() => files.deletePath(readOnlyRootId, 'a.txt'), /read-only/)
  })

  it('renamePath 禁止把目录移入自身', async () => {
    await files.createDir(rootId, 'folder/sub')
    await files.writeFile(rootId, 'folder/sub/item.txt', 'data')
    await assert.rejects(
      () => files.renamePath(rootId, 'folder', 'folder/sub/nested'),
      /Cannot move a directory into itself/
    )
    assert.equal(await files.readFile(rootId, 'folder/sub/item.txt'), 'data')
  })

  it('deletePath 禁止删除根目录本身', async () => {
    await assert.rejects(() => files.deletePath(rootId, ''), /Cannot delete root directory/)
    await assert.rejects(() => files.deletePath(rootId, '.'), /Cannot delete root directory/)
  })

  it('readFileSlice 分段读取并报告 hasMore', async () => {
    await files.writeFile(rootId, 'slice.txt', '0123456789')
    const first = await files.readFileSlice(rootId, 'slice.txt', 0, 500)
    assert.equal(first.content, '0123456789')
    assert.equal(first.total, 10)
    assert.equal(first.hasMore, false)
  })

  it('listDir 目录在前、文件在后且按 ignore 过滤', async () => {
    await files.createDir(rootId, 'zdir')
    await files.writeFile(rootId, 'afile.txt', 'a')
    await files.writeFile(rootId, 'node_modules/ignored.js', 'x')
    const items = await files.listDir(rootId, '')
    assert.equal(items[0].type, 'dir')
    assert.ok(items.some(i => i.name === 'zdir' && i.type === 'dir'))
    assert.ok(items.some(i => i.name === 'afile.txt'))
    assert.ok(!items.some(i => i.name === 'node_modules'))
  })
})
