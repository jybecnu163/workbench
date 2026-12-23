import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { atomicWriteFile } from '../server/atomic-write.js'

describe('atomicWriteFile', () => {
  let tmp

  before(async () => {
    tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'wb-atomic-write-'))
  })

  after(async () => {
    await fs.rm(tmp, { recursive: true, force: true })
  })

  it('新建文件并写入正确内容', async () => {
    const file = path.join(tmp, 'new.json')
    await atomicWriteFile(file, '{"a":1}')
    assert.equal(await fs.readFile(file, 'utf-8'), '{"a":1}')
  })

  it('覆盖已有文件且不残留临时文件', async () => {
    const file = path.join(tmp, 'state.json')
    await atomicWriteFile(file, 'old')
    await atomicWriteFile(file, 'new-value')
    assert.equal(await fs.readFile(file, 'utf-8'), 'new-value')
    const names = await fs.readdir(tmp)
    assert.ok(!names.some((n) => n.includes('.wb-tmp-')))
  })

  it('写入失败时清理临时文件', async () => {
    const dir = path.join(tmp, 'readonly-ish')
    await fs.mkdir(dir)
    // 目标是一个目录，rename 会失败，应清理临时文件
    await assert.rejects(() => atomicWriteFile(dir, 'x'))
    const names = await fs.readdir(dir)
    assert.ok(!names.some((n) => n.includes('.wb-tmp-')))
  })
})
