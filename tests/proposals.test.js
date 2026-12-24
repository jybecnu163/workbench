import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

const originalCwd = process.cwd()
const originalConfigDir = process.env.WORKBENCH_CONFIG_DIR
let tmp
let root
let executeTool
let approveProposal
let discardProposal
let AI_CODEBLOCK_FALLBACK

before(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'wb-proposals-'))
  root = path.join(tmp, 'root')
  await fs.mkdir(root, { recursive: true })
  process.chdir(tmp)
  process.env.WORKBENCH_CONFIG_DIR = path.join(tmp, 'config')
  const { addRoot } = await import('../server/workspace.js')
  await addRoot({ path: root })
  const tools = await import('../server/ai/tools.js')
  executeTool = tools.executeTool
  const proposals = await import('../server/ai/proposals.js')
  approveProposal = proposals.approveProposal
  discardProposal = proposals.discardProposal
  AI_CODEBLOCK_FALLBACK = (await import('../server/config.js')).AI_CODEBLOCK_FALLBACK
})

after(async () => {
  process.chdir(originalCwd)
  if (originalConfigDir === undefined) delete process.env.WORKBENCH_CONFIG_DIR
  else process.env.WORKBENCH_CONFIG_DIR = originalConfigDir
  await fs.rm(tmp, { recursive: true, force: true })
})

describe('AI 破坏性操作确认提案', () => {
  it('代码块兜底落盘默认关闭', () => {
    assert.equal(AI_CODEBLOCK_FALLBACK, false)
  })

  it('delete_file 不直接删除，生成待确认提案', async () => {
    await fs.writeFile(path.join(root, 'doomed.txt'), 'some content')
    const { getWorkspace } = await import('../server/workspace.js')
    const roots = (await getWorkspace()).roots
    const res = await executeTool('delete_file', { rootId: roots[0].id, path: 'doomed.txt' }, roots, {})
    assert.equal(res.ok, false)
    assert.equal(res.pendingProposal, true)
    assert.ok(res.proposal.id)
    assert.equal(res.proposal.name, 'delete_file')
    assert.ok(await fs.readFile(path.join(root, 'doomed.txt'), 'utf-8'))

    // 批准后才真正删除
    const approved = await approveProposal(res.proposal.id, {})
    assert.equal(approved.ok, true)
    await assert.rejects(() => fs.stat(path.join(root, 'doomed.txt')))
  })

  it('大幅覆盖生成提案，取消后磁盘不变', async () => {
    const big = 'line of content\n'.repeat(40)
    await fs.writeFile(path.join(root, 'big.txt'), big)
    const { getWorkspace } = await import('../server/workspace.js')
    const roots = (await getWorkspace()).roots
    const res = await executeTool('write_file', { rootId: roots[0].id, path: 'big.txt', content: 'short' }, roots, {})
    assert.equal(res.pendingProposal, true)
    assert.equal(await fs.readFile(path.join(root, 'big.txt'), 'utf-8'), big)
    assert.equal(discardProposal(res.proposal.id), true)
    assert.equal((await approveProposal(res.proposal.id, {})).ok, false)
  })

  it('普通小幅修改也先生成带 diff 分块的提案，审批后才落盘', async () => {
    await fs.writeFile(path.join(root, 'small.txt'), 'hello')
    const { getWorkspace } = await import('../server/workspace.js')
    const roots = (await getWorkspace()).roots
    const res = await executeTool(
      'write_file',
      { rootId: roots[0].id, path: 'small.txt', content: 'hello world' },
      roots,
      {}
    )
    assert.equal(res.pendingProposal, true)
    assert.ok(res.proposal.hunks.length >= 1)
    assert.equal(await fs.readFile(path.join(root, 'small.txt'), 'utf-8'), 'hello')
    const approved = await approveProposal(
      res.proposal.id,
      {},
      res.proposal.hunks.map(h => h.id)
    )
    assert.equal(approved.ok, true)
    assert.equal(await fs.readFile(path.join(root, 'small.txt'), 'utf-8'), 'hello world')
  })

  it('只读目录拒绝破坏性操作', async () => {
    const { getWorkspace, updateRoot } = await import('../server/workspace.js')
    const roots = (await getWorkspace()).roots
    await updateRoot(roots[0].id, { readOnly: true })
    const currentRoots = (await getWorkspace()).roots
    const res = await executeTool('delete_file', { rootId: roots[0].id, path: 'small.txt' }, currentRoots, {})
    assert.equal(res.ok, false)
    assert.equal(res.pendingProposal, undefined)
    assert.match(res.error, /只读/)
  })
})
