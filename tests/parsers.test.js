import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  parseArgs,
  parseTextToolCalls,
  extractCodeBlock
} from '../server/ai/parsers.js'

describe('parseArgs', () => {
  it('对象原样返回', () => {
    const obj = { rootId: 'root_1', path: 'a.js' }
    assert.equal(parseArgs(obj), obj)
  })

  it('JSON 字符串解析为对象', () => {
    assert.deepEqual(parseArgs('{"rootId":"root_1","path":"a.js"}'), {
      rootId: 'root_1',
      path: 'a.js'
    })
  })

  it('空值或非法 JSON 返回空对象', () => {
    assert.deepEqual(parseArgs(null), {})
    assert.deepEqual(parseArgs(''), {})
    assert.deepEqual(parseArgs('{broken'), {})
  })
})

describe('parseTextToolCalls', () => {
  it('解析标准 JSON 工具调用', () => {
    const text =
      '{"name":"write_file","arguments":{"rootId":"root_1","path":"a.js","content":"x=1"}}'
    const calls = parseTextToolCalls(text)
    assert.equal(calls.length, 1)
    assert.equal(calls[0].function.name, 'write_file')
    assert.equal(calls[0].function.arguments.path, 'a.js')
  })

  it('兼容 function 包裹与 args 字段', () => {
    const text =
      '{"function":{"name":"read_file","arguments":{"rootId":"root_1","path":"b.js"}}}'
    const calls = parseTextToolCalls(text)
    assert.equal(calls.length, 1)
    assert.equal(calls[0].function.name, 'read_file')
  })

  it('宽松解析字符串中的未转义换行', () => {
    const text =
      '{"name":"write_file","arguments":{"rootId":"root_1","path":"a.js","content":"line1\nline2"}}'
    const calls = parseTextToolCalls(text)
    assert.equal(calls.length, 1)
    assert.equal(calls[0].function.arguments.content, 'line1\nline2')
  })

  it('忽略未知工具名与非法对象', () => {
    const text =
      '{"name":"drop_table","arguments":{}} {"name":"list_dir","arguments":{"rootId":"root_1"}} {not json}'
    const calls = parseTextToolCalls(text)
    assert.equal(calls.length, 1)
    assert.equal(calls[0].function.name, 'list_dir')
  })

  it('正确区分字符串内的花括号', () => {
    const text =
      '{"name":"write_file","arguments":{"rootId":"root_1","path":"a.js","content":"function f(){ return {a:1}; }"}}'
    const calls = parseTextToolCalls(text)
    assert.equal(calls.length, 1)
    assert.equal(calls[0].function.arguments.content, 'function f(){ return {a:1}; }')
  })
})

describe('extractCodeBlock', () => {
  it('提取最大的代码块并 trim', () => {
    const text = '```js\nconst a = 1\n```\n说明\n```js\nconst b = 2\nconst c = 3\n```'
    assert.equal(extractCodeBlock(text), 'const b = 2\nconst c = 3')
  })

  it('无代码块返回空字符串', () => {
    assert.equal(extractCodeBlock('这里只是一段说明'), '')
  })
})
