import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs/promises'
import os from 'node:os'
import path from 'node:path'
import { getConfigDir, prepareConfigDir } from '../server/config-dir.js'
import { acquireInstanceLock, releaseInstanceLock } from '../server/single-instance.js'

const originalCwd = process.cwd()
const originalConfigDir = process.env.WORKBENCH_CONFIG_DIR
let tmp
let configDir

before(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'wb-config-dir-'))
  configDir = path.join(tmp, 'user-config')
  process.env.WORKBENCH_CONFIG_DIR = configDir
})

after(async () => {
  process.chdir(originalCwd)
  if (originalConfigDir === undefined) delete process.env.WORKBENCH_CONFIG_DIR
  else process.env.WORKBENCH_CONFIG_DIR = originalConfigDir
  await fs.rm(tmp, { recursive: true, force: true })
})

describe('用户配置目录与单实例锁', () => {
  it('支持环境变量覆盖配置目录', () => {
    assert.equal(getConfigDir(), path.resolve(configDir))
  })

  it('首次启动迁移旧 data/ 且新目录已有文件时不覆盖', async () => {
    const legacy = path.join(tmp, 'legacy-app')
    await fs.mkdir(path.join(legacy, 'data'), { recursive: true })
    await fs.writeFile(path.join(legacy, 'data', 'workspace.json'), '{"roots":[]}')
    await fs.writeFile(path.join(legacy, 'data', 'terminal.json'), '{"cwd":"D:/legacy"}')
    process.chdir(legacy)
    await prepareConfigDir()
    assert.equal(await fs.readFile(path.join(configDir, 'workspace.json'), 'utf-8'), '{"roots":[]}')
    assert.equal(await fs.readFile(path.join(configDir, 'terminal.json'), 'utf-8'), '{"cwd":"D:/legacy"}')
    // 修改新配置后再次迁移，不应被旧文件覆盖
    await fs.writeFile(path.join(configDir, 'workspace.json'), '{"roots":["new"]}')
    await fs.writeFile(path.join(legacy, 'data', 'workspace.json'), '{"roots":["old"]}')
    await prepareConfigDir()
    assert.equal(await fs.readFile(path.join(configDir, 'workspace.json'), 'utf-8'), '{"roots":["new"]}')
    process.chdir(originalCwd)
  })

  it('单实例锁拒绝存活的其他 pid 并在释放后允许再次获取', async () => {
    await releaseInstanceLock()
    const first = await acquireInstanceLock()
    assert.equal(first.ok, true)
    const info = JSON.parse(await fs.readFile(path.join(configDir, 'instance.lock'), 'utf-8'))
    assert.equal(info.pid, process.pid)

    // 模拟另一个活跃实例占用锁
    await fs.writeFile(path.join(configDir, 'instance.lock'), JSON.stringify({ pid: process.ppid }))
    const second = await acquireInstanceLock()
    assert.equal(second.ok, false)
    assert.equal(second.pid, process.ppid)

    // releaseInstanceLock 不删除其他 pid 的锁；模拟其他实例退出后释放
    await releaseInstanceLock()
    assert.equal((await acquireInstanceLock()).ok, false)
    await fs.unlink(path.join(configDir, 'instance.lock'))
    const third = await acquireInstanceLock()
    assert.equal(third.ok, true)
    await releaseInstanceLock()
  })
})
