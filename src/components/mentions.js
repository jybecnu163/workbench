/**
 * AI 输入框 `@` 引用补全框架。
 * 统一候选结构、token 插入/移除与 chip 数据，供文件、目录、工作区、Git、
 * 搜索、终端、命令等引用类型共用（T-24 ~ T-30 逐步扩展）。
 */

/** 子串/前缀匹配，返回排序分数（越小越靠前），不匹配返回 -1 */
export function matchMention(query, text) {
  const q = String(query || '')
    .trim()
    .toLowerCase()
  if (!q) return 0
  const t = String(text || '').toLowerCase()
  if (t === q) return 0
  if (t.startsWith(q)) return 1
  const i = t.indexOf(q)
  if (i !== -1) return 2 + i / 1000
  return -1
}

/**
 * 从已打开 tabs 与 workspaceStore.treeCache 已加载的文件名收集 `@file` 候选。
 * 第一版不额外请求后端，避免输入 `@` 时产生磁盘扫描。
 * @param {string} query 用户输入的文件名片段
 * @param {{editorTabs: Array, treeCache: Object}} sources 候选来源
 * @returns {Array} 候选项列表
 */
export function collectFileCandidates(query, { editorTabs = [], treeCache = {} } = {}) {
  const seen = new Map()
  const add = item => {
    if (!item || !item.path || seen.has(item.key)) return
    seen.set(item.key, item)
  }

  // 已打开的标签优先
  for (const tab of editorTabs) {
    if (tab.isImage) continue
    add({
      key: tab.key || tab.rootId + ':' + tab.path,
      rootId: tab.rootId,
      path: tab.path,
      name: tab.name || tab.path.split('/').pop(),
    })
  }

  // 已缓存目录树中的文件条目（treeCache 的键为 rootId:relPath）
  for (const [cacheKey, entries] of Object.entries(treeCache)) {
    if (!Array.isArray(entries)) continue
    const colon = cacheKey.indexOf(':')
    if (colon < 0) continue
    const rootId = cacheKey.slice(0, colon)
    const dir = cacheKey.slice(colon + 1)
    for (const entry of entries) {
      if (entry.type && entry.type !== 'file') continue
      const rel = dir ? dir + '/' + entry.name : entry.name
      add({ key: rootId + ':' + rel, rootId, path: rel, name: entry.name })
    }
  }

  const scored = []
  for (const item of seen.values()) {
    const nameScore = matchMention(query, item.name)
    const pathScore = matchMention(query, item.path)
    const s = nameScore >= 0 ? nameScore : pathScore >= 0 ? pathScore + 10 : -1
    if (s >= 0) scored.push({ item, s })
  }
  return scored
    .sort((a, b) => a.s - b.s || a.item.name.localeCompare(b.item.name))
    .slice(0, 30)
    .map(({ item, s }) => ({
      id: 'file:' + item.key,
      type: 'file',
      rank: s,
      title: item.name,
      desc: item.path,
      icon: '📄',
      token: '@' + item.name,
      chip: {
        key: item.key,
        type: 'file',
        label: item.name,
        icon: '📄',
        token: '@' + item.name,
        rootId: item.rootId,
        path: item.path,
        name: item.name,
      },
    }))
}

/**
 * 从已缓存目录树与 roots 收集 `@dir` 候选（目录片段）。
 * @param {string} query 用户输入的目录片段
 * @param {{roots: Array, treeCache: Object}} sources 候选来源
 */
export function collectDirCandidates(query, { roots = [], treeCache = {} } = {}) {
  const seen = new Map()
  const add = (rootId, relPath, label) => {
    const key = 'dir:' + rootId + ':' + relPath
    if (seen.has(key)) return
    seen.set(key, { key, rootId, path: relPath, label })
  }
  for (const r of roots) add(r.id, '', (r.name || r.path || '根目录') + '/')
  for (const cacheKey of Object.keys(treeCache)) {
    const colon = cacheKey.indexOf(':')
    if (colon < 0) continue
    add(cacheKey.slice(0, colon), cacheKey.slice(colon + 1))
  }
  const scored = []
  for (const d of seen.values()) {
    const label = d.label || d.path + '/'
    const s = Math.min(matchMention(query, label), matchMention(query, d.path || '/'))
    if (s >= 0) scored.push({ d, s })
  }
  return scored
    .sort((a, b) => a.s - b.s || a.d.label.localeCompare(b.d.label))
    .slice(0, 20)
    .map(({ d, s }) => {
      const name = d.path ? d.path.split('/').pop() + '/' : d.label
      return {
        id: d.key,
        type: 'dir',
        rank: s + 0.5,
        title: name,
        desc: d.path || d.label,
        icon: '📁',
        token: '@' + (d.path || d.label.replace(/\/$/, '')),
        chip: {
          key: d.key,
          type: 'dir',
          label: '目录 ' + (d.path || d.label),
          icon: '📁',
          token: '@' + (d.path || d.label.replace(/\/$/, '')),
          rootId: d.rootId,
          path: d.path,
        },
      }
    })
}

/**
 * 从已授权 roots 收集 `@root` 候选（工作目录上下文）。
 * 仅引用已授权根目录，不绕过 includeInAI 与只读判定。
 */
export function collectRootCandidates(query, { roots = [] } = {}) {
  const q = String(query || '')
    .trim()
    .replace(/^root:/i, '')
  const scored = []
  for (const r of roots) {
    const name = r.name || r.path || r.id
    const s = Math.min(matchMention(q, name), matchMention(q, r.path || ''))
    if (s >= 0) scored.push({ r, name, s })
  }
  return scored
    .sort((a, b) => a.s - b.s)
    .slice(0, 10)
    .map(({ r, name, s }) => ({
      id: 'root:' + r.id,
      type: 'root',
      rank: s,
      title: name,
      desc: '根目录' + (r.readOnly ? '（只读）' : ''),
      icon: '🗂',
      token: '@root:' + name,
      chip: {
        key: 'root:' + r.id,
        type: 'root',
        label: '根目录 ' + name,
        icon: '🗂',
        token: '@root:' + name,
        rootId: r.id,
      },
    }))
}

/**
 * 从 roots 收集 `@git` 候选：摘要（@git）与单文件 diff（@git:<file>）。
 * @param {string} query 用户输入的片段（可含 git: 前缀）
 */
export function collectGitCandidates(query, { roots = [], editorTabs = [] } = {}) {
  const q = String(query || '')
    .trim()
    .replace(/^git:/i, '')
  const isFileScope = /^git:/i.test(String(query || '').trim())
  const out = []
  for (const r of roots) {
    const name = r.name || r.path || r.id
    const s = matchMention(isFileScope ? '' : q, 'git ' + name)
    if (isFileScope || s >= 0) {
      out.push({
        id: 'git:' + r.id,
        type: 'git',
        rank: s >= 0 ? s + 1 : 20,
        title: 'git ' + name,
        desc: '变更摘要 / 分支 / 最近提交',
        icon: '🌿',
        token: '@git:' + name,
        chip: {
          key: 'git:' + r.id,
          type: 'git',
          label: 'Git 变更 ' + name,
          icon: '🌿',
          token: '@git:' + name,
          rootId: r.id,
          scope: 'summary',
          git: { rootId: r.id, scope: 'summary' },
        },
      })
    }
  }
  if (isFileScope) {
    for (const tab of editorTabs) {
      if (tab.isImage || !tab.rootId) continue
      const s = matchMention(q, tab.name || tab.path)
      if (s < 0) continue
      const token = '@git:' + (tab.name || tab.path)
      out.push({
        id: 'gitfile:' + tab.key,
        type: 'git',
        rank: s,
        title: (tab.name || tab.path) + ' diff',
        desc: tab.path,
        icon: '📝',
        token,
        chip: {
          key: 'gitfile:' + tab.key,
          type: 'git',
          label: 'Git diff ' + (tab.name || tab.path),
          icon: '📝',
          token,
          rootId: tab.rootId,
          scope: 'file',
          git: { rootId: tab.rootId, scope: 'file', path: tab.path },
        },
      })
    }
  }
  return out.slice(0, 20)
}

/**
 * 从最近一次搜索结果生成 `@search` 候选。
 * @param {string} query 用户输入的片段
 * @param {{searchState: Object}} sources 搜索状态
 */
export function collectSearchCandidates(query, { searchState } = {}) {
  const q = String(query || '')
    .trim()
    .replace(/^search:/i, '')
  if (!searchState?.lastQuery) return []
  const s = matchMention(q, 'search')
  if (s < 0 && q) return []
  return [
    {
      id: 'search:last',
      type: 'search',
      rank: s >= 0 ? s : 5,
      title: '搜索 "' + searchState.lastQuery + '"',
      desc: (searchState.hits?.length || 0) + ' 处命中',
      icon: '🔍',
      token: '@search',
      chip: {
        key: 'search:last',
        type: 'search',
        label: '搜索 "' + searchState.lastQuery + '"（' + (searchState.hits?.length || 0) + ' 处）',
        icon: '🔍',
        token: '@search',
        hits: searchState.hits || [],
        lastQuery: searchState.lastQuery,
      },
    },
  ]
}

/**
 * 从已注册终端会话收集 `@terminal` 候选（尾部输出快照）。
 * @param {string} query 用户输入的片段
 * @param {{terminalSessions: Array}} sources 会话来源
 */
export function collectTerminalCandidates(query, { terminalSessions = [] } = {}) {
  const q = String(query || '')
    .trim()
    .replace(/^terminal:/i, '')
  const scored = []
  for (const s of terminalSessions) {
    const label = s.name || '终端 ' + s.id
    const score = matchMention(q, 'terminal ' + label)
    if (score >= 0) scored.push({ s, label, score })
  }
  return scored
    .sort((a, b) => a.score - b.score)
    .slice(0, 10)
    .map(({ s, label, score }) => ({
      id: 'terminal:' + s.id,
      type: 'terminal',
      rank: score + 1,
      title: label,
      desc: '最近 50 行输出' + (s.cwd ? ' · ' + s.cwd : ''),
      icon: '⌨',
      token: '@terminal:' + s.id,
      chip: {
        key: 'terminal:' + s.id,
        type: 'terminal',
        label: '终端输出 ' + label,
        icon: '⌨',
        token: '@terminal:' + s.id,
        sessionId: s.id,
      },
    }))
}

/**
 * 从输入框文本中提取 `@run <命令>`（需用户确认后执行）。
 * @param {string} text 用户消息
 * @param {{roots: Array, activeRootId?: string}} options 可用根目录
 */
export function extractRunCommand(text, { roots = [], activeRootId } = {}) {
  const m = String(text || '').match(/@run\s+([^\n@]+)/)
  if (!m) return null
  const command = m[1].trim()
  if (!command) return null
  const writable = roots.filter(r => !r.readOnly)
  const rootId = writable.some(r => r.id === activeRootId) ? activeRootId : writable[0]?.id || roots[0]?.id
  return rootId ? { rootId, command } : null
}

/** `@run` 候选：插入 `@run ` 提示用户继续输入命令 */
export function collectRunCandidates(query) {
  const s = matchMention(String(query || '').trim(), 'run')
  if (s < 0) return []
  return [
    {
      id: 'run:cmd',
      type: 'run',
      rank: s,
      title: 'run <命令>',
      desc: '在授权目录执行受控命令（需确认）',
      icon: '⚙',
      token: '@run',
      chip: null,
    },
  ]
}

/** 构建 `@` 补全候选（按匹配分合并文件/目录/工作区/Git/搜索/终端/命令） */
export function buildMentionCandidates(query, sources) {
  return [
    ...collectFileCandidates(query, sources),
    ...collectDirCandidates(query, sources),
    ...collectRootCandidates(query, sources),
    ...collectGitCandidates(query, sources),
    ...collectSearchCandidates(query, sources),
    ...collectTerminalCandidates(query, sources),
    ...collectRunCandidates(query),
  ].sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99) || a.title.localeCompare(b.title))
}

/** 从输入文本中移除一个 token（用于删除 chip 时同步清除文本） */
export function removeToken(text, token) {
  if (!token) return text
  const t = String(text || '')
  const idx = t.indexOf(token)
  if (idx === -1) return t
  return (t.slice(0, idx) + t.slice(idx + token.length)).replace(/[ \t]{2,}/g, ' ').trimStart()
}
