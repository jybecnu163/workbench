/**
 * 后端公共配置与常量。
 * 各模块统一从这里读取，避免分散在业务代码中。
 */

/** HTTP 服务监听端口，可用环境变量 PORT 覆盖 */
export const PORT = process.env.PORT || 3001

/** 本地 Ollama 服务地址，去掉末尾斜杠便于拼接 API 路径 */
export const OLLAMA_HOST = (process.env.OLLAMA_HOST || 'http://127.0.0.1:11434').replace(/\/+$/, '')

/** AI 工具调用的最大轮次，防止模型反复调用导致死循环 */
export const MAX_TOOL_ROUNDS = 5

/** 单次 Ollama 请求超时（毫秒），可用环境变量覆盖 */
export const OLLAMA_TIMEOUT_MS = Number(process.env.OLLAMA_TIMEOUT_MS) || 120000

/** 单次工具结果或附件预览允许的最大字符数 */
export const TOOL_RESULT_LIMIT = 20000

/** 判断用户请求是否属于“修改代码”类操作，用于触发强制写文件逻辑 */
export const ACTION_RE = /添加|创建|新建|建立|修改|更改|改写|注释|重构|修复|删除|写入|优化|补充|生成|create|write|add/i

/** 代码块兜底落盘开关：默认关闭，设置 AI_CODEBLOCK_FALLBACK=1 才启用（且仅对附件目标） */
export const AI_CODEBLOCK_FALLBACK = process.env.AI_CODEBLOCK_FALLBACK === '1'

/** Git porcelain 状态码到前端展示类别的映射 */
export const GIT_STATUS_CATEGORY = {
    '??': 'untracked',
    'A ': 'added',
    AM: 'added',
    'M ': 'modified',
    ' M': 'modified',
    MM: 'modified',
    'T ': 'modified',
    ' T': 'modified',
    'D ': 'deleted',
    ' D': 'deleted',
    'R ': 'renamed',
    ' R': 'renamed',
    'C ': 'added',
    ' C': 'added',
    '!!': 'ignored',
}
