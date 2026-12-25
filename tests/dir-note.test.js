import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

const originalCwd = process.cwd()
const originalConfigDir = process.env.WORKBENCH_CONFIG_DIR
let tmp
let rootId
let buildDirNote

before(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'wb-dirnote-'))
  process.chdir(tmp)
  process.env.WORKBENCH_CONFIG_DIR = path.join(tmp, 'config')
  const { addRoot } = await import('../server/workspace.js')
  rootId = (await addRoot({ path: tmp, name: 'writable' })).id
  await fs.mkdir(path.join(tmp, 'src', 'components'), { recursive: true })
  await fs.writeFile(path.join(tmp, 'src', 'App.jsx'), 'export default () => null\n')
  await fs.writeFile(path.join(tmp, 'src', 'components', 'Btn.jsx'), 'export default () => null\n')
  buildDirNote = (await import('../server/ai/prompts.js')).buildDirNote
})

after(async () => {
  process.chdir(originalCwd)
  if (originalConfigDir === undefined) delete process.env.WORKBENCH_CONFIG_DIR
  else process.env.WORKBENCH_CONFIG_DIR = originalConfigDir
  await fs.rm(tmp, { recursive: true, force: true })
})

describe('@dir 目录树摘要', () => {
  const roots = () => [{ id: rootId, name: 'writable', includeInAI: true }]

  it('生成两级路径、文件与大小摘要，不含文件内容', async () => {
    const note = await buildDirNote({ attachedDirs: [{ rootId, path: 'src' }] }, roots())
    assert.match(note, /【目录摘要】src/)
    assert.match(note, /App\.jsx/)
    assert.match(note, /components/)
    assert.match(note, /Btn\.jsx/)
    assert.ok(!note.includes('export default'))
  })

  it('忽略未授权根目录', async () => {
    const note = await buildDirNote({ attachedDirs: [{ rootId: 'unauthorized', path: 'src' }] }, roots())
    assert.equal(note, '')
  })

  it('无 attachedDirs 时返回空', async () => {
    assert.equal(await buildDirNote({}, roots()), '')
  })
})
