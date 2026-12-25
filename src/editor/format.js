// 按语言动态加载格式化器，Vite 会自动分包
export async function formatContent({ content, language, indent = 2 }) {
  switch (language) {
    case 'json':
      return formatJson(content, indent)
    case 'xml':
    case 'html':
    case 'javascript':
    case 'css':
    case 'markdown':
      return await formatWithPrettier(content, language, indent)
    case 'python':
      throw new Error('暂不支持格式化 Python 文件')
    default:
      return content
  }
}

function formatJson(content, indent) {
  try {
    const obj = JSON.parse(content)
    return JSON.stringify(obj, null, indent)
  } catch (e) {
    throw new Error('JSON 语法错误: ' + e.message)
  }
}

async function formatWithPrettier(content, language, indent = 2) {
  const prettier = await import('prettier/standalone')
  const plugins = []
  let parser
  switch (language) {
    case 'javascript':
      plugins.push((await import('prettier/plugins/babel')).default)
      plugins.push((await import('prettier/plugins/estree')).default)
      parser = 'babel'
      break
    case 'css':
      plugins.push((await import('prettier/plugins/postcss')).default)
      parser = 'css'
      break
    case 'markdown':
      plugins.push((await import('prettier/plugins/markdown')).default)
      parser = 'markdown'
      break
    case 'html':
      plugins.push((await import('prettier/plugins/html')).default)
      parser = 'html'
      break
    case 'xml':
      plugins.push((await import('@prettier/plugin-xml')).default)
      parser = 'xml'
      break
    default:
      return content
  }
  return await prettier.format(content, { parser, plugins, tabWidth: indent })
}
