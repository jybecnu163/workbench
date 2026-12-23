import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { registerCleanup, runCleanups, installShutdownHandlers } from '../server/shutdown.js'

describe('shutdown 清理管理', () => {
  it('按后注册先执行的倒序运行清理函数', async () => {
    const order = []
    const un1 = registerCleanup(() => order.push(1))
    registerCleanup(() => order.push(2))
    registerCleanup(() => order.push(3))
    await runCleanups()
    assert.deepEqual(order, [3, 2, 1])
    un1()
  })

  it('清理函数抛异常不影响后续清理', async () => {
    const order = []
    registerCleanup(() => order.push('first'))
    registerCleanup(() => {
      throw new Error('boom')
    })
    await runCleanups()
    assert.deepEqual(order, ['first'])
  })

  it('重复执行 runCleanups 不会重复清理', async () => {
    let count = 0
    registerCleanup(() => count++)
    await runCleanups()
    await runCleanups()
    assert.equal(count, 1)
  })

  it('installShutdownHandlers 可安全重复调用', () => {
    installShutdownHandlers(() => {})
    installShutdownHandlers(() => {})
    assert.ok(true)
  })
})
