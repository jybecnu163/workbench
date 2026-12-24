import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { computeDiffHunks, applySelectedHunks, buildDiff } from '../server/ai/diff.js'

const originalCwd = process.cwd()
const originalConfigDir = process.env.WORKBENCH_CONFIG_DIR
let tmp
let rootId
let tools
let proposals

before(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'wb-ai-diff-'))
  process.chdir(tmp)
  process.env.WORKBENCH_CONFIG_DIR = path.join(tmp, 'config')
  const { addRoot } = await import('../server/workspace.js')
  rootId = (await addRoot({ path: tmp })).id
  tools = await import('../server/ai/tools.js')
  proposals = await import('../server/ai/proposals.js')
})

after(async () => {
  process.chdir(originalCwd)
  if (originalConfigDir === undefined) delete process.env.WORKBENCH_CONFIG_DIR
  else process.env.WORKBENCH_CONFIG_DIR = originalConfigDir
  await fs.rm(tmp, { recursive: true, force: true })
})

describe('computeDiffHunks / applySelectedHunks', () => {
  it('无改动时返回空分块', () => {
    assert.deepEqual(computeDiffHunks('a\nb\n', 'a\nb\n'), [])
  })

  it('分离的两个改动生成两个独立分块并可分别应用', () => {
    const before = ['L1', 'L2', 'L3', 'L4', 'L5', 'L6', 'L7', 'L8', 'L9', 'L10', 'L11', 'L12', 'L13', 'L14'].join('\n')
    const after = before.replace('L2', 'L2-new').replace('L13', 'L13-new')
    const hunks = computeDiffHunks(before, after, 1)
    assert.equal(hunks.length, 2)
    assert.ok(hunks[0].lines.some(l => l.type === 'add' && l.text === 'L2-new'))
    assert.ok(hunks[1].lines.some(l => l.type === 'add' && l.text === 'L13-new'))
    assert.equal(
      applySelectedHunks(
        before,
        hunks,
        hunks.map(h => h.id)
      ),
      after
    )
    const firstOnly = applySelectedHunks(before, hunks, [hunks[0].id])
    assert.ok(firstOnly.includes('L2-new'))
    assert.ok(firstOnly.includes('L13\n'))
    assert.ok(!firstOnly.includes('L13-new'))
  })

  it('buildDiff 输出带符号的 diff 文本', () => {
    const diff = buildDiff('a\nb\n', 'a\nc\n')
    assert.ok(diff.includes('- b'))
    assert.ok(diff.includes('+ c'))
  })
})

describe('AI 写盘提案逐块确认', () => {
  it('write_file 先生成提案而不直接写盘，审批时仅应用选中块', async () => {
    const file = 'proposal.txt'
    const before = ['L1', 'L2', 'L3', 'L4', 'L5', 'L6', 'L7', 'L8', 'L9', 'L10', 'L11', 'L12', 'L13', 'L14'].join('\n')
    await fs.writeFile(path.join(tmp, file), before)
    const after = before.replace('L2', 'L2-new').replace('L13', 'L13-new')
    const res = await tools.executeTool('write_file', { rootId, path: file, content: after }, [
      { id: rootId, path: tmp },
    ])
    assert.equal(res.pendingProposal, true)
    assert.ok(res.proposal.hunks.length >= 2)
    assert.equal(await fs.readFile(path.join(tmp, file), 'utf-8'), before)

    const firstId = res.proposal.hunks[0].id
    const approved = await proposals.approveProposal(res.proposal.id, {}, [firstId])
    assert.equal(approved.ok, true)
    const disk = await fs.readFile(path.join(tmp, file), 'utf-8')
    assert.ok(disk.includes('L2-new'))
    assert.ok(!disk.includes('L13-new'))
  })

  it('磁盘内容在提案期间被人工修改时拒绝批准', async () => {
    const file = 'changed.txt'
    await fs.writeFile(path.join(tmp, file), 'orig')
    const res = await tools.executeTool('write_file', { rootId, path: file, content: 'ai-version' }, [
      { id: rootId, path: tmp },
    ])
    assert.equal(res.pendingProposal, true)
    await fs.writeFile(path.join(tmp, file), 'human-edit')
    const approved = await proposals.approveProposal(res.proposal.id, {}, undefined)
    assert.equal(approved.ok, false)
    assert.match(approved.error, /外部修改/)
    assert.equal(await fs.readFile(path.join(tmp, file), 'utf-8'), 'human-edit')
  })
})
