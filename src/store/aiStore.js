// 导入 Zustand 库用于状态管理
import { create } from 'zustand'

// 导入自定义的 API 函数
import { streamChat, apiGet, apiPost } from '../api.js'
import { useEditorStore } from './editorStore.js'

let activeController = null

// 定义存储模型的键名
const MODEL_KEY = 'workbench.ai.model'
// 定义存储对话历史的键名
const MESSAGES_KEY = 'workbench.ai.messages'

// 从本地存储恢复对话历史
function loadMessages() {
  try {
    const raw = localStorage.getItem(MESSAGES_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter(m => m && typeof m.content === 'string' && (m.content.length > 0 || m.role === 'user'))
      .map((m, i) => (m.role === 'user' && !m.id ? { ...m, id: 'u_' + i } : m))
  } catch {
    return []
  }
}

// 创建 Zustand store，用于管理与 AI 相关的状态和功能
export const useAIStore = create((set, get) => ({
  messages: loadMessages(), // 存储聊天消息，刷新后自动恢复
  streaming: false, // 表示当前是否正在流式生成回答
  status: '', // 当前操作状态的文本描述
  models: [], // 支持的 AI 模型列表
  model: localStorage.getItem(MODEL_KEY) || '', // 当前选中的 AI 模型
  modelsError: '', // 加载模型时可能出现的错误信息
  loadingModels: false, // 表示是否正在加载模型
  panelTab: 'chat', // 当前显示的面板标签，可以是聊天或工具调用
  attachedFiles: [], // 已附加的文件列表
  attachedRefs: [], // 非文件类 @ 引用 chip（目录/工作区/git/搜索/终端/命令等，T-25~T-30 扩展）
  proposals: [], // 待用户确认的破坏性操作提案
  focusMessageId: '', // 历史提问快捷跳转的目标消息锚点
  focusSeq: 0, // 跳转递增序号，重复点击同一条也能触发

  // 移除一个待确认提案（批准或丢弃后调用）
  removeProposal(id) {
    set(s => ({ proposals: s.proposals.filter(p => p.id !== id) }))
  },

  // 批准并执行一个提案，结果作为工具消息追加到对话
  async approveProposal(id, context, selectedHunkIds) {
    set({ status: '正在执行确认的操作…' })
    try {
      const res = await apiPost('/ai/proposals/' + encodeURIComponent(id) + '/approve', {
        context,
        selectedHunkIds,
      })
      const toolText =
        (res.ok ? '✓ 已确认执行' : '✗ 执行失败') +
        (res.ok ? '' : '：' + (res.error || '')) +
        (res.output ? '\n' + res.output : '')
      set(s => ({
        proposals: s.proposals.filter(p => p.id !== id),
        messages: [...s.messages, { role: 'tool', content: toolText }],
        status: '',
      }))
    } catch (e) {
      set(s => ({
        proposals: s.proposals.filter(p => p.id !== id),
        messages: [...s.messages, { role: 'tool', content: '✗ 执行失败：' + e.message }],
        status: '',
      }))
    }
  },

  // 丢弃一个待确认提案
  async discardProposal(id) {
    try {
      await apiPost('/ai/proposals/' + encodeURIComponent(id) + '/discard', {})
    } catch {}
    set(s => ({
      proposals: s.proposals.filter(p => p.id !== id),
      messages: [...s.messages, { role: 'tool', content: '已取消该操作' }],
    }))
  },

  // 设置当前显示的面板标签
  setPanelTab(panelTab) {
    set({ panelTab })
  },

  // 附加一个文件到状态中
  attachFile(file) {
    set(s => ({
      attachedFiles: s.attachedFiles.some(f => f.key === file.key) ? s.attachedFiles : [...s.attachedFiles, file],
    }))
  },

  // 移除一个已附加的文件
  removeAttachedFile(key) {
    set(s => ({
      attachedFiles: s.attachedFiles.filter(f => f.key !== key),
    }))
  },

  // 清空所有已附加的文件
  clearAttachedFiles() {
    set({ attachedFiles: [] })
  },

  // 附加一个非文件类 @ 引用 chip（按 key 去重）
  attachRef(ref) {
    set(s => ({
      attachedRefs: s.attachedRefs.some(r => r.key === ref.key) ? s.attachedRefs : [...s.attachedRefs, ref],
    }))
  },

  // 移除一个 @ 引用 chip
  removeRef(key) {
    set(s => ({ attachedRefs: s.attachedRefs.filter(r => r.key !== key) }))
  },

  // 清空所有 @ 引用 chip
  clearAttachedRefs() {
    set({ attachedRefs: [] })
  },

  // 手动清空对话历史，并移除本地存储
  clearMessages() {
    localStorage.removeItem(MESSAGES_KEY)
    set({ messages: [], status: '', focusMessageId: '', focusSeq: 0 })
  },

  // 从历史提问列表/命令面板跳转到对话中的指定消息
  jumpToMessage(id) {
    set(s => ({ panelTab: 'chat', focusMessageId: id || '', focusSeq: s.focusSeq + 1 }))
  },

  // 加载可用的 AI 模型
  async loadModels() {
    set({ loadingModels: true })
    try {
      const res = await apiGet('/ai/models')
      const models = res.models || []
      const saved = get().model
      const model = models.some(m => m.name === saved) ? saved : models[0]?.name || ''
      if (model) localStorage.setItem(MODEL_KEY, model)
      set({
        models,
        model,
        modelsError: res.error || '',
        loadingModels: false,
      })
    } catch (e) {
      set({ models: [], modelsError: e.message, loadingModels: false })
    }
  },

  // 设置当前选中的 AI 模型
  setModel(name) {
    localStorage.setItem(MODEL_KEY, name)
    set({ model: name })
  },

  // 中止当前正在进行的生成与工具循环
  stop() {
    if (activeController) {
      activeController.abort()
      activeController = null
      set({ streaming: false, status: '已停止生成' })
    }
  },

  // 发送消息到 AI 进行处理
  async send(content, context) {
    if (activeController) activeController.abort()
    const controller = new AbortController()
    activeController = controller
    const suffix = Date.now() + '_' + Math.random().toString(36).slice(2)
    const userMsg = { id: 'u_' + suffix, role: 'user', content, ts: Date.now() }
    const assistantId = 'a_' + suffix
    const thinkingId = 't_' + suffix
    const aiMsg = { id: assistantId, role: 'assistant', content: '' }
    set(s => ({
      messages: [...s.messages, userMsg, aiMsg],
      streaming: true,
      status: '正在思考…',
    }))
    const messagesForApi = get()
      .messages.slice(0, -1)
      .filter(m => m.role === 'user' || m.role === 'assistant')
      .map(m => ({ role: m.role, content: m.content }))
    const findAssistant = msgs => msgs.findIndex(m => m.id === assistantId)
    const insertBeforeAssistant = msg =>
      set(s => {
        const msgs = [...s.messages]
        const idx = findAssistant(msgs)
        msgs.splice(idx === -1 ? msgs.length : idx, 0, msg)
        return { messages: msgs }
      })
    const appendThinking = text => {
      set(s => {
        const msgs = [...s.messages]
        let idx = msgs.findIndex(m => m.id === thinkingId)
        if (idx === -1) {
          idx = findAssistant(msgs)
          msgs.splice(idx === -1 ? msgs.length : idx, 0, {
            id: thinkingId,
            role: 'thinking',
            content: '',
          })
        }
        msgs[idx] = { ...msgs[idx], content: msgs[idx].content + text }
        return { messages: msgs }
      })
    }

    await streamChat(
      { messages: messagesForApi, context, model: get().model },
      {
        onThinking: text => {
          appendThinking(text)
          set({ status: '正在思考…' })
        },
        onToken: text => {
          set(s => {
            const msgs = [...s.messages]
            const idx = findAssistant(msgs)
            if (idx !== -1) {
              msgs[idx] = { ...msgs[idx], content: msgs[idx].content + text }
            }
            return { messages: msgs }
          })
          set({ status: '正在生成回答…' })
        },
        onToolCall: info => {
          insertBeforeAssistant({
            role: 'tool',
            content: '调用工具 · ' + info.name + '\n' + (info.summary || ''),
          })
          set({ status: '正在执行：' + (info.summary || info.name) })
        },
        onToolResult: info => {
          insertBeforeAssistant({
            role: 'tool',
            content: (info.ok ? '✓ ' : '✗ ') + (info.summary || ''),
          })
          set({ status: info.ok ? '执行完成' : '执行失败' })
        },
        onProposal: proposal => {
          set(s => ({
            proposals: s.proposals.some(p => p.id === proposal.id) ? s.proposals : [...s.proposals, proposal],
            status: '有操作需要确认',
          }))
        },
        onOpenFile: info => {
          if (info.mode === 'open' && info.rootId && info.path) {
            useEditorStore
              .getState()
              .openFile(info.rootId, info.path, info.line)
              .catch(() => {})
            insertBeforeAssistant({
              role: 'tool',
              content: '已在编辑区打开 ' + info.path,
            })
          } else if (info.mode === 'choose' && Array.isArray(info.files) && info.files.length) {
            insertBeforeAssistant({
              id: 'picker_' + suffix,
              role: 'file-picker',
              title: '找到 ' + info.files.length + ' 个匹配文件，请选择要打开的文件：',
              files: info.files,
            })
          }
        },
        signal: controller.signal,
        onAbort: () => {
          if (activeController === controller) activeController = null
          set(s => {
            if (!s.streaming) return s
            const msgs = [...s.messages]
            const idx = findAssistant(msgs)
            if (idx !== -1 && !msgs[idx].content) {
              msgs.splice(idx, 1)
            }
            return { messages: msgs, streaming: false, status: '已停止生成' }
          })
        },
        onDone: () => {
          if (activeController === controller) activeController = null
          set({ streaming: false, status: '' })
        },
        onError: e => {
          if (activeController === controller) activeController = null
          set(s => {
            const msgs = [...s.messages]
            const idx = findAssistant(msgs)
            if (idx !== -1) {
              msgs[idx] = {
                ...msgs[idx],
                content: msgs[idx].content + '\n[Error] ' + e.message,
              }
            }
            return { messages: msgs, streaming: false, status: '' }
          })
        },
      }
    )
  },
}))

// 对话历史持久化上限：保留最近 60 条且总字符不超过 500KB，避免撑爆 localStorage
const MAX_MESSAGES = 60
const MAX_MESSAGE_CHARS = 500 * 1024
export function trimMessages(messages) {
  let list = messages.slice(-MAX_MESSAGES)
  let total = list.reduce((sum, m) => sum + (m.content?.length || 0), 0)
  while (list.length > 1 && total > MAX_MESSAGE_CHARS) {
    total -= list[0].content?.length || 0
    list = list.slice(1)
  }
  return list
}

// 对话变化时防抖写入本地存储，页面卸载前立即保存
let saveTimer = null
function saveMessages() {
  try {
    localStorage.setItem(MESSAGES_KEY, JSON.stringify(trimMessages(useAIStore.getState().messages)))
  } catch (e) {
    console.warn('[aiStore] 持久化对话历史失败：', e)
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('workbench:notify', {
          detail: { type: 'error', message: '保存对话历史失败：本地存储空间不足' },
        })
      )
    }
  }
}
useAIStore.subscribe((state, prev) => {
  if (state.messages === prev.messages) return
  clearTimeout(saveTimer)
  saveTimer = setTimeout(saveMessages, 100)
})
if (typeof window !== 'undefined') {
  window.addEventListener('beforeunload', saveMessages)
}
