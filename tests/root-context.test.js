import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

const originalCwd = process.cwd()
const originalConfigDir = process.env.WORKBENCH_CONFIG_DIR
let tmp
let rootA
let rootB
let buildRootNote
let authorizedRoots

before(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'wb-rootnote-'))
  process.chdir(tmp)
  process.env.WORKBENCH_CONFIG_DIR = path.join(tmp, 'config')
  const { addRoot } = await import('../server/workspace.js')
  const dirA = path.join(tmp, 'a')
  const dirB = path.join(tmp, 'b')
  await fs.mkdir(dirA, { recursive: true })
  await fs.mkdir(dirB, { recursive: true })
  await fs.writeFile(path.join(dirB, 'package.json'), '{"name":"proj-b"}\n')
  rootA = (await addRoot({ path: dirA, name: 'Alpha' })).id
  rootB = (await addRoot({ path: dirB, name: 'Beta' })).id
  buildRootNote = (await import('../server/ai/prompts.js')).buildRootNote
  authorizedRoots = (await import('../server/ai/chat.js')).authorizedRoots
})

after(async () => {
  process.chdir(originalCwd)
  if (originalConfigDir === undefined) delete process.env.WORKBENCH_CONFIG_DIR
  else process.env.WORKBENCH_CONFIG_DIR = originalConfigDir
  await fs.rm(tmp, { recursive: true, force: true })
})

describe('@root 工作目录上下文', () => {
  const context = priorityRoots => ({
    roots: [
      { id: rootA, name: 'Alpha', includeInAI: true },
      { id: rootB, name: 'Beta', includeInAI: true },
    ],
    priorityRoots,
  })

  it('authorizedRoots 按 priorityRoots 排序且不绕过 includeInAI', async () => {
    const res = await authorizedRoots(context([rootB]))
    assert.equal(res[0].id, rootB)
    const excluded = context([rootB])
    excluded.roots[1].includeInAI = false
    const res2 = await authorizedRoots(excluded)
    assert.ok(!res2.some(r => r.id === rootB))
  })

  it('buildRootNote 读取优先根的项目文档', async () => {
    const note = await buildRootNote({ priorityRoots: [rootB] }, [{ id: rootB, name: 'Beta' }])
    assert.match(note, /【项目概览】Beta/)
    assert.match(note, /proj-b/)
  })

  it('无 priorityRoots 或非授权根时返回空', async () => {
    assert.equal(await buildRootNote({ priorityRoots: [] }, [{ id: rootB, name: 'Beta' }]), '')
    assert.equal(await buildRootNote({ priorityRoots: ['other'] }, [{ id: rootB, name: 'Beta' }]), '')
  })
})
