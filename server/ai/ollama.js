/**
 * Ollama 通信层。
 * 负责获取模型列表，以及以 SSE 方式把模型输出转发给前端。
 */
import { OLLAMA_HOST, OLLAMA_TIMEOUT_MS } from '../config.js'
import { TOOLS } from './tools.js'
import { parseTextToolCalls } from './parsers.js'

/** 客户端中止或超时导致的中断 */
export class AbortError extends Error {
    constructor(message = '生成已中止') {
        super(message)
        this.code = 'ABORTED'
    }
}

/**
 * 初始化 SSE 响应并返回事件发送函数。
 * @param {Object} res Express 响应对象
 * @returns {Function} (event, data) => void
 */
export function createSender(res) {
    res.setHeader('Content-Type', 'text/event-stream')
    res.setHeader('Cache-Control', 'no-cache')
    res.setHeader('Connection', 'keep-alive')
    if (res.flushHeaders) res.flushHeaders()
    return (event, data) => {
        res.write('event: ' + event + '\n')
        res.write('data: ' + JSON.stringify(data) + '\n\n')
    }
}

/**
 * 获取本地 Ollama 已拉取的模型列表。
 * 连接失败时返回空列表与错误信息，由前端展示提示。
 */
export async function listModels() {
    try {
        const response = await fetch(OLLAMA_HOST + '/api/tags')
        if (!response.ok) throw new Error('HTTP ' + response.status)
        const data = await response.json()
        const models = (data.models || [])
            .map(m => ({
                name: m.name,
                size: m.size || 0,
                modifiedAt: m.modified_at || '',
            }))
            .filter(m => m.name)
            .sort((a, b) => a.name.localeCompare(b.name))
        return { models, error: '' }
    } catch (e) {
        return {
            models: [],
            error: '无法连接 Ollama（' + OLLAMA_HOST + '）：' + e.message,
        }
    }
}

/**
 * 向 Ollama 发起一轮流式对话。
 * 同时转发 thinking（思考）和 token（回答），
 * 并在结束时尝试从纯文本中解析工具调用。
 * @param {Array} conversation 完整消息历史
 * @param {string} model 模型名
 * @param {Function} send SSE 发送函数
 * @param {Function} [isAborted] 中止检查回调
 * @returns {Promise<{content: string, toolCalls: Array}>} 本轮文本与工具调用
 */
export async function streamOnce(conversation, model, send, isAborted) {
    if (isAborted?.()) throw new AbortError()
    let response
    try {
        response = await fetch(OLLAMA_HOST + '/api/chat', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: AbortSignal.timeout(OLLAMA_TIMEOUT_MS),
            body: JSON.stringify({
                model,
                messages: conversation,
                tools: TOOLS,
                stream: true,
                // 提高上下文窗口，避免附件预览 + 系统提示超限
                options: { num_ctx: 8192 },
            }),
        })
    } catch (e) {
        if (e?.name === 'TimeoutError') throw new AbortError('Ollama 请求超时，请重试')
        throw e
    }
    if (!response.ok) {
        const text = await response.text()
        throw new Error('Ollama API error: ' + response.status + ' ' + text)
    }

    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    let content = ''
    let toolCalls = []
    let finished = false
    let maybeToolJson = false
    let suppressedTokens = ''

    const handleLine = line => {
        const text = line.trim()
        if (!text) return false
        try {
            const json = JSON.parse(text)

            // qwen3 等模型会返回 thinking 字段，实时转发给前端展示
            const thinking = json.message?.thinking
            if (thinking) send('thinking', { text: thinking })

            const token = json.message?.content
            if (token) {
                content += token
                // 若输出看起来是工具 JSON 或代码块，先缓存不直接显示
                if (!maybeToolJson && (content.trimStart().startsWith('{') || content.trimStart().startsWith('```'))) {
                    maybeToolJson = true
                }
                if (maybeToolJson) suppressedTokens += token
                else send('token', { text: token })
            }

            // 原生工具调用通常出现在最后一块
            const calls = json.message?.tool_calls
            if (Array.isArray(calls) && calls.length) toolCalls = calls
            return !!json.done
        } catch {
            return false
        }
    }

    while (!finished) {
        if (isAborted?.()) {
            await reader.cancel().catch(() => {})
            throw new AbortError()
        }
        let chunk
        try {
            chunk = await reader.read()
        } catch (e) {
            if (e?.name === 'TimeoutError') throw new AbortError('Ollama 请求超时，请重试')
            throw e
        }
        const { done, value } = chunk
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        const lines = buffer.split('\n')
        buffer = lines.pop() || ''
        for (const line of lines) {
            if (handleLine(line)) {
                finished = true
                break
            }
        }
    }
    if (isAborted?.()) {
        await reader.cancel().catch(() => {})
        throw new AbortError()
    }
    if (buffer.trim()) handleLine(buffer)

    // 模型没有原生 tool_calls 时，尝试从输出文本中解析
    if (!toolCalls.length) toolCalls = parseTextToolCalls(content)
    // 确认不是工具调用后，把之前缓存的文本一次性发给他
    if (!toolCalls.length && suppressedTokens) {
        send('token', { text: suppressedTokens })
    }
    return { content, toolCalls }
}
