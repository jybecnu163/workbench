// server/format-service.js
import prettier from 'prettier'

export async function formatFile(content, language) {
    const parserMap = {
        json: 'json',
        javascript: 'babel',
        css: 'css',
        markdown: 'markdown',
        html: 'html',
        xml: 'xml'
    }
    const parser = parserMap[language]
    if (!parser) throw new Error('Unsupported language: ' + language)
    return await prettier.format(content, {parser, tabWidth: 2})
}