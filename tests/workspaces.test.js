import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

const originalCwd = process.cwd()
const originalConfigDir = process.env.WORKBENCH_CONFIG_DIR
let tmp
let ws

before(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'wb-workspaces-'))
  process.chdir(tmp)
  process.env.WORKBENCH_CONFIG_DIR = path.join(tmp, 'config')
  ws = await import('../server/workspace.js')
})

after(async () => {
  process.chdir(originalCwd)
  if (originalConfigDir === undefined) delete process.env.WORKBENCH_CONFIG_DIR
  else process.env.WORKBENCH_CONFIG_DIR = originalConfigDir
  await fs.rm(tmp, { recursive: true, force: true })
})

describe('多工作区切换', () => {
  it('兼容旧配置并初始化默认工作区', async () => {
    const state = await ws.getWorkspace()
    assert.equal(state.activeWorkspaceId, 'default')
    assert.equal(state.workspaces.length, 1)
    assert.equal(state.workspaces[0].roots.length, 0)
  })

  it('不同工作区的根目录集合相互隔离且可切换', async () => {
    const dirA = path.join(tmp, 'a')
    const dirB = path.join(tmp, 'b')
    await fs.mkdir(dirA)
    await fs.mkdir(dirB)
    const rootA = await ws.addRoot({ path: dirA, name: 'A' })
    const created = await ws.createWorkspace('Second')
    assert.equal(created.workspaces.length, 2)
    assert.equal(created.activeWorkspaceId, created.workspaceId)
    assert.equal(created.roots.length, 0)

    const rootB = await ws.addRoot({ path: dirB, name: 'B' })
    assert.equal((await ws.getWorkspace()).roots.length, 1)
    await ws.switchWorkspace('default')
    const back = await ws.getWorkspace()
    assert.equal(back.roots.length, 1)
    assert.equal(back.roots[0].id, rootA.id)
    assert.equal(await ws.getRoot(rootB.id), undefined)
    assert.equal((await ws.listWorkspaces()).length, 2)
  })

  it('重命名与删除工作区，且拒绝删除最后一个', async () => {
    const list = await ws.listWorkspaces()
    const second = list.find(w => w.id !== 'default')
    await ws.renameWorkspace(second.id, 'Renamed')
    assert.equal((await ws.listWorkspaces()).find(w => w.id === second.id).name, 'Renamed')
    const afterDelete = await ws.deleteWorkspace(second.id)
    assert.equal(afterDelete.activeWorkspaceId, 'default')
    assert.equal(afterDelete.workspaces.length, 1)
    await assert.rejects(() => ws.deleteWorkspace('default'), /最后一个工作区/)
  })

  it('工作区配置持久化到磁盘', async () => {
    const reloaded = await import('../server/workspace.js?reload=1')
    const state = await reloaded.getWorkspace()
    assert.equal(state.activeWorkspaceId, 'default')
    assert.equal(state.workspaces.length, 1)
    assert.equal(state.roots.length, 1)
  })
})
