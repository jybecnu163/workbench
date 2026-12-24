// 按语言动态加载格式化器，Vite 会自动分包
export async function formatContent({content, language, indent = 2}) {
    switch (language) {
        case 'json':
            return formatJson(content, indent)
        case 'xml':
        case 'html':
            return await formatWithPrettier(content, language)
        case 'javascript':
        case 'css':
        case 'markdown':
        case 'python':
            return await formatWithPrettier(content, language)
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

async function formatWithPrettier(content, language) {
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
        case 'python':
            // Prettier 不支持 Python，换成可用方案或返回原内容
            return content
        default:
            return content
    }
    return await prettier.format(content, {parser, plugins, tabWidth: 2})
}