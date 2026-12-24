import {notify} from './store/toastStore.js'

const BASE = '/api'
const TOKEN_KEY = 'workbench.auth.token'

let authToken = ''
let bootstrapPromise = null

/** 从 /api/health 获取本机鉴权 token（仅本机 Host/Origin 可访问） */
export function bootstrapAuth() {
    if (authToken) return Promise.resolve(authToken)
    if (bootstrapPromise) return bootstrapPromise
    bootstrapPromise = fetch(BASE + '/health')
        .then(res => res.json())
        .then(data => {
            authToken = data.token || ''
            if (authToken) sessionStorage.setItem(TOKEN_KEY, authToken)
            return authToken
        })
        .catch(() => {
            bootstrapPromise = null
            return ''
        })
    return bootstrapPromise
}

/** 获取当前 token，供终端 WebSocket 使用 */
export function getAuthToken() {
    return authToken || sessionStorage.getItem(TOKEN_KEY) || ''
}

function withToken(options = {}) {
    return {
        ...options,
        headers: {...(options.headers || {}), 'X-Workbench-Token': getAuthToken()},
    }
}

/**
 * 统一请求封装：失败时在 Error 上附加 status 与响应体，便于调用方区分冲突等状态码。
 */
async function request(url, options = {}) {
    const {silent = false, ...rest} = options
    if (!getAuthToken()) await bootstrapAuth()
    let res
    try {
        res = await fetch(BASE + url, withToken(rest))
    } catch (e) {
        if (!silent) notify('error', '网络请求失败：' + (e.message || '请检查本地服务'))
        throw e
    }
    if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        const err = new Error(data.error || res.statusText)
        err.status = res.status
        err.data = data
        // 409 保存冲突由 ConflictDialog 处理，预期错误可通过 silent 抑制
        if (!silent && res.status !== 409) notify('error', err.message || '请求失败')
        throw err
    }
    return res.json()
}

/**
 * Sends a GET request to the API endpoint.
 * @param {string} url - The URL of the API endpoint.
 * @returns {Promise<Object>} - The JSON response from the server.
 */
export function apiGet(url, {silent} = {}) {
    return request(url, {silent})
}

/**
 * Sends a POST request to the API endpoint.
 * @param {string} url - The URL of the API endpoint.
 * @param {Object} body - The request body as an object.
 * @returns {Promise<Object>} - The JSON response from the server.
 */
export function apiPost(url, body, signal, {silent} = {}) {
    return request(url, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify(body),
        signal,
        silent,
    })
}

/**
 * Sends a PUT request to the API endpoint.
 * @param {string} url - The URL of the API endpoint.
 * @param {Object} body - The request body as an object.
 * @returns {Promise<Object>} - The JSON response from the server.
 */
export function apiPut(url, body, {silent} = {}) {
    return request(url, {
        method: 'PUT',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify(body),
        silent,
    })
}

/**
 * Sends a PATCH request to the API endpoint.
 * @param {string} url - The URL of the API endpoint.
 * @param {Object} body - The request body as an object.
 * @returns {Promise<Object>} - The JSON response from the server.
 */
export function apiPatch(url, body, {silent} = {}) {
    return request(url, {
        method: 'PATCH',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify(body),
        silent,
    })
}

/**
 * Sends a DELETE request to the API endpoint.
 * @param {string} url - The URL of the API endpoint.
 * @param {Object} [body] - The request body as an object (optional).
 * @returns {Promise<Object>} - The JSON response from the server.
 */
export function apiDelete(url, body, {silent} = {}) {
    return request(url, {
        method: 'DELETE',
        headers: body ? {'Content-Type': 'application/json'} : {},
        body: body ? JSON.stringify(body) : undefined,
        silent,
    })
}

/**
 * Subscribes to events from the API.
 * @param {Object} handlers - An object mapping event names to handler functions.
 * @returns {EventSource} - The EventSource instance for subscribing to events.
 */
export function subscribeEvents(handlers, {onOpen, onReconnect} = {}) {
    const es = new EventSource(BASE + '/events?token=' + encodeURIComponent(getAuthToken()))
    Object.entries(handlers).forEach(([event, fn]) => {
        es.addEventListener(event, e => {
            try {
                fn(JSON.parse(e.data))
            } catch {
                fn(e.data)
            }
        })
    })
    let connectedOnce = false
    es.onopen = () => {
        // EventSource 自动重连时补齐断线期间错过的状态
        if (connectedOnce && onReconnect) onReconnect()
        connectedOnce = true
        if (onOpen) onOpen()
    }
    return es
}

/**
 * Streams a chat request to the API.
 * @param {Object} body - The request body as an object.
 * @param {Object} options - An options object containing callbacks for handling events.
 * @param {Function} [options.onToken] - Callback for token events.
 * @param {Function} [options.onDone] - Callback for done events.
 * @param {Function} [options.onError] - Callback for error events.
 * @param {Function} [options.onToolCall] - Callback for tool call events.
 * @param {Function} [options.onToolResult] - Callback for tool result events.
 */
export async function streamChat(
    body,
    {onToken, onDone, onError, onToolCall, onToolResult, onProposal, onThinking, signal, onAbort}
) {
    let res
    try {
        if (!getAuthToken()) await bootstrapAuth()
        res = await fetch(
            BASE + '/ai/chat',
            withToken({
                method: 'POST',
                headers: {'Content-Type': 'application/json'},
                body: JSON.stringify(body),
                signal,
            })
        )
    } catch (e) {
        if (e.name === 'AbortError') {
            onAbort ? onAbort() : onError && onError(e)
            return
        }
        onError && onError(new Error('生成中断，可重试'))
        return
    }
    if (!res.ok) {
        onError && onError(new Error('Chat request failed'))
        return
    }
    const reader = res.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    let finished = false
    let sawError = false
    try {
        while (true) {
            const {done, value} = await reader.read()
            if (done) break
            buffer += decoder.decode(value, {stream: true})
            const parts = buffer.split('\n\n')
            buffer = parts.pop() || ''
            for (const part of parts) {
                const lines = part.split('\n')
                let event = 'message'
                let data = ''
                for (const line of lines) {
                    if (line.startsWith('event: ')) event = line.slice(7)
                    else if (line.startsWith('data: ')) data += line.slice(6)
                }
                if (!data) continue
                try {
                    const parsed = JSON.parse(data)
                    if (event === 'token') onToken && onToken(parsed.text)
                    else if (event === 'thinking') onThinking && onThinking(parsed.text)
                    else if (event === 'tool_call') onToolCall && onToolCall(parsed)
                    else if (event === 'tool_result') onToolResult && onToolResult(parsed)
                    else if (event === 'proposal') onProposal && onProposal(parsed)
                    else if (event === 'done') {
                        finished = true
                        onDone && onDone()
                    } else if (event === 'error') {
                        sawError = true
                        onError && onError(new Error(parsed.message))
                    }
                } catch {
                }
            }
        }
    } catch (e) {
        if (e.name === 'AbortError' || signal?.aborted) {
            onAbort ? onAbort() : onError && onError(e)
            return
        }
        onError && onError(new Error('生成中断，可重试'))
        return
    }
    if (signal?.aborted) {
        onAbort ? onAbort() : onError && onError(new Error('生成中断'))
        return
    }
    // 流在收到 done/error 之前提前结束，说明连接中断
    if (!finished && !sawError) {
        onError && onError(new Error('生成中断，可重试'))
    }
}
