import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { formatContent } from '../src/editor/format.js'
import { formatFile } from '../server/format-service.js'

describe('代码格式化', () => {
  it('格式化 JSON 并尊重 indent', async () => {
    const out = await formatContent({ content: '{"a":1}', language: 'json', indent: 4 })
    assert.equal(out, '{\n    "a": 1\n}')
  })

  it('JSON 语法错误时抛出明确提示', async () => {
    await assert.rejects(() => formatContent({ content: '{bad', language: 'json' }), /JSON 语法错误/)
  })

  it('支持 javascript/css/markdown/html/xml', async () => {
    const cases = [
      ['javascript', 'const x=1', 'const x = 1;'],
      ['css', 'a{color:red}', 'a {'],
      ['markdown', '# Hi', '# Hi'],
      ['html', '<p>hi</p>', '<p>hi</p>'],
      ['xml', '<root><a/></root>', '<root><a /></root>'],
    ]
    for (const [language, content, expected] of cases) {
      const out = await formatContent({ content, language })
      assert.ok(out.includes(expected), `${language} 格式化结果异常: ${out}`)
    }
  })

  it('未知语言原样返回，Python 明确提示不支持', async () => {
    assert.equal(await formatContent({ content: 'hello', language: 'plaintext' }), 'hello')
    await assert.rejects(() => formatContent({ content: 'x=1', language: 'python' }), /暂不支持格式化 Python/)
  })

  it('后端 formatFile 支持 XML 与 indent', async () => {
    const out = await formatFile('<root><a/></root>', 'xml', 4)
    assert.ok(out.includes('<a />'))
    await assert.rejects(() => formatFile('x=1', 'python'), /Unsupported language/)
  })
})
