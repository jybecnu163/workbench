// server/format-service.js
import prettier from 'prettier'
import xmlPlugin from '@prettier/plugin-xml'

export async function formatFile(content, language, indent = 2) {
    const parserMap = {
        json: 'json',
        javascript: 'babel',
        css: 'css',
        markdown: 'markdown',
        html: 'html',
        xml: 'xml',
    }
    const parser = parserMap[language]
    if (!parser) throw new Error('Unsupported language: ' + language)
    const plugins = parser === 'xml' ? [xmlPlugin] : []
    return await prettier.format(content, { parser, plugins, tabWidth: indent })
}
