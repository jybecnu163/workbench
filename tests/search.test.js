import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

const originalCwd = process.cwd()
const originalConfigDir = process.env.WORKBENCH_CONFIG_DIR
let tmp
let rootId
let searchFiles
let buildMatcher
let replaceOne
let replaceAll
let addRoot

before(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'wb-search-'))
  process.chdir(tmp)
  process.env.WORKBENCH_CONFIG_DIR = path.join(tmp, 'config')
  ;({ addRoot } = await import('../server/workspace.js'))
  const root = await addRoot({ path: tmp })
  rootId = root.id
  await fs.writeFile(path.join(tmp, 'a.txt'), 'hello world\nfoo bar\n')
  await fs.writeFile(path.join(tmp, 'b.txt'), 'hello again\n')
  ;({ searchFiles, buildMatcher, replaceOne, replaceAll } = await import('../server/search-service.js'))
})

after(async () => {
  process.chdir(originalCwd)
  if (originalConfigDir === undefined) delete process.env.WORKBENCH_CONFIG_DIR
  else process.env.WORKBENCH_CONFIG_DIR = originalConfigDir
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
    const res = await searchFiles({ query: 'hello', roots: [rootId], glob: 'a.txt' }, () => ++checks > 4)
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

describe('buildMatcher 选项组合', () => {
  it('支持大小写、全词与正则', () => {
    assert.equal(buildMatcher({ query: 'hello' }).test('HELLO'), true)
    assert.equal(buildMatcher({ query: 'hello', caseSensitive: true }).test('HELLO'), false)
    assert.equal(buildMatcher({ query: 'foo', wholeWord: true }).test('foobar'), false)
    assert.equal(buildMatcher({ query: 'foo', wholeWord: true }).test('a foo b'), true)
    assert.equal(buildMatcher({ query: 'h.llo', regex: true }).test('hello'), true)
    assert.equal(buildMatcher({ query: '[', regex: true }), null)
  })
})

describe('replaceOne / replaceAll', () => {
  it('replaceOne 保留 $1 捕获组', async () => {
    await fs.writeFile(path.join(tmp, 'cap.txt'), 'foo=123\n')
    const res = await replaceOne({
      rootId,
      path: 'cap.txt',
      line: 1,
      column: 0,
      query: 'foo=(\\d+)',
      regex: true,
      replacement: 'bar=$1',
    })
    assert.equal(res.replaced, 1)
    assert.equal(await fs.readFile(path.join(tmp, 'cap.txt'), 'utf-8'), 'bar=123\n')
  })

  it('replaceAll 跳过只读根目录', async () => {
    const roDir = path.join(tmp, 'ro')
    await fs.mkdir(roDir, { recursive: true })
    await fs.writeFile(path.join(roDir, 'x.txt'), 'hello\n')
    const roRoot = await addRoot({ path: roDir, readOnly: true })
    await fs.writeFile(path.join(tmp, 'rw.txt'), 'hello\n')
    const res = await replaceAll({
      query: 'hello',
      replacement: 'hi',
      glob: 'rw.txt',
      roots: [rootId, roRoot.id],
    })
    assert.equal(res.filesChanged, 1)
    assert.equal(res.replacements, 1)
    assert.equal(await fs.readFile(path.join(tmp, 'rw.txt'), 'utf-8'), 'hi\n')
    assert.equal(await fs.readFile(path.join(roDir, 'x.txt'), 'utf-8'), 'hello\n')
  })
})
