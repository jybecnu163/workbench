import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

const originalCwd = process.cwd()
let tmp
let rootId
let searchFiles

before(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'wb-search-'))
  process.chdir(tmp)
  const { addRoot } = await import('../server/workspace.js')
  const root = await addRoot({ path: tmp })
  rootId = root.id
  await fs.writeFile(path.join(tmp, 'a.txt'), 'hello world\nfoo bar\n')
  await fs.writeFile(path.join(tmp, 'b.txt'), 'hello again\n')
  ;({ searchFiles } = await import('../server/search-service.js'))
})

after(async () => {
  process.chdir(originalCwd)
  await fs.rm(tmp, { recursive: true, force: true })
})

describe('searchFiles 上限与中止', () => {
  it('正常搜索并返回分组结果', async () => {
    const res = await searchFiles({ query: 'hello', roots: [rootId] })
    assert.equal(res.totalMatches, 2)
    assert.equal(res.files.length, 2)
    assert.equal(res.aborted, false)
  })

  it('立即中止时返回 aborted=true', async () => {
    const res = await searchFiles({ query: 'hello', roots: [rootId] }, () => true)
    assert.equal(res.aborted, true)
    assert.ok(res.truncated)
  })

  it('扫描中途中止时返回已收集的结果', async () => {
    let checks = 0
    const res = await searchFiles(
      { query: 'hello', roots: [rootId], glob: 'a.txt' },
      () => ++checks > 4
    )
    assert.equal(res.aborted, true)
    assert.equal(res.truncated, true)
    assert.equal(res.totalMatches, 1)
    assert.equal(res.filesSearched, 1)
  })

  it('结果包含候选文件统计字段', async () => {
    const res = await searchFiles({ query: 'hello', roots: [rootId] })
    assert.equal(typeof res.filesSearched, 'number')
    assert.equal(typeof res.candidatesTruncated, 'boolean')
  })

  it('非法正则返回空结果', async () => {
    const res = await searchFiles({ query: '[', regex: true, roots: [rootId] })
    assert.equal(res.files.length, 0)
    assert.equal(res.totalMatches, 0)
  })
})
