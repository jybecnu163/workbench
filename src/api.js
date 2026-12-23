const BASE = '/api'

/**
 * 统一请求封装：失败时在 Error 上附加 status 与响应体，便于调用方区分冲突等状态码。
 */
async function request(url, options) {
  const res = await fetch(BASE + url, options)
  if (!res.ok) {
    const data = await res.json().catch(() => ({}))
    const err = new Error(data.error || res.statusText)
    err.status = res.status
    err.data = data
    throw err
  }
  return res.json()
}

/**
 * Sends a GET request to the API endpoint.
 * @param {string} url - The URL of the API endpoint.
 * @returns {Promise<Object>} - The JSON response from the server.
 */
export function apiGet(url) {
  return request(url)
}

/**
 * Sends a POST request to the API endpoint.
 * @param {string} url - The URL of the API endpoint.
 * @param {Object} body - The request body as an object.
 * @returns {Promise<Object>} - The JSON response from the server.
 */
export function apiPost(url, body) {
  return request(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  })
}

/**
 * Sends a PUT request to the API endpoint.
 * @param {string} url - The URL of the API endpoint.
 * @param {Object} body - The request body as an object.
 * @returns {Promise<Object>} - The JSON response from the server.
 */
export function apiPut(url, body) {
  return request(url, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  })
}

/**
 * Sends a PATCH request to the API endpoint.
 * @param {string} url - The URL of the API endpoint.
 * @param {Object} body - The request body as an object.
 * @returns {Promise<Object>} - The JSON response from the server.
 */
export function apiPatch(url, body) {
  return request(url, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  })
}

/**
 * Sends a DELETE request to the API endpoint.
 * @param {string} url - The URL of the API endpoint.
 * @param {Object} [body] - The request body as an object (optional).
 * @returns {Promise<Object>} - The JSON response from the server.
 */
export function apiDelete(url, body) {
  return request(url, {
    method: 'DELETE',
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined
  })
}

/**
 * Subscribes to events from the API.
 * @param {Object} handlers - An object mapping event names to handler functions.
 * @returns {EventSource} - The EventSource instance for subscribing to events.
 */
export function subscribeEvents(handlers) {
  const es = new EventSource(BASE + '/events')
  Object.entries(handlers).forEach(([event, fn]) => {
    es.addEventListener(event, (e) => {
      try {
        fn(JSON.parse(e.data))
      } catch {
        fn(e.data)
      }
    })
  })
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
  { onToken, onDone, onError, onToolCall, onToolResult }
) {
  let res
  try {
    res = await fetch(BASE + '/ai/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    })
  } catch (e) {
    onError && onError(e)
    return
  }
  if (!res.ok) {
    onError && onError(new Error('Chat request failed'))
    return
  }
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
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
        else if (event === 'tool_call') onToolCall && onToolCall(parsed)
        else if (event === 'tool_result') onToolResult && onToolResult(parsed)
        else if (event === 'done') onDone && onDone()
        else if (event === 'error') onError && onError(new Error(parsed.message))
      } catch {}
    }
  }
}
