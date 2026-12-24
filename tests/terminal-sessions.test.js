import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { addSession, removeSession, ensureSplit } from '../src/components/terminalSessions.js'

describe('终端会话状态转换', () => {
  it('addSession 递增生成唯一 ID 与名称', () => {
    const first = addSession([])
    assert.equal(first.id, 1)
    const second = addSession(first.sessions)
    assert.equal(second.id, 2)
    assert.equal(second.sessions.length, 2)
    assert.equal(second.sessions[1].name, '终端 2')
  })

  it('removeSession 切换激活会话并清理分屏引用', () => {
    const { sessions } = addSession(addSession([]).sessions)
    const removed = removeSession(sessions, 1, 2, 1)
    assert.equal(removed.sessions.length, 1)
    assert.equal(removed.activeId, 2)
    assert.equal(removed.splitId, null)
    const removedSplit = removeSession(sessions, 1, 2, 2)
    assert.equal(removedSplit.activeId, 1)
    assert.equal(removedSplit.splitId, null)
  })

  it('关闭最后一个会话时自动创建新会话', () => {
    const res = removeSession([{ id: 1, name: '终端 1' }], 1, null, 1)
    assert.equal(res.sessions.length, 1)
    assert.equal(res.activeId, res.id)
    assert.equal(res.splitId, null)
  })

  it('ensureSplit 复用已有会话或新建会话', () => {
    const { sessions } = addSession(addSession([]).sessions)
    const reused = ensureSplit(sessions, 2)
    assert.equal(reused.splitId, 2)
    assert.equal(reused.sessions.length, 2)
    const created = ensureSplit(sessions, null)
    assert.equal(created.sessions.length, 3)
    assert.equal(created.splitId, 3)
  })
})
