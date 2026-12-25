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
    .map(({ item }) => ({
      id: 'file:' + item.key,
      type: 'file',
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

/** 构建 `@` 补全候选（目前仅 `@file`，后续任务在此注册更多来源） */
export function buildMentionCandidates(query, sources) {
  return collectFileCandidates(query, sources)
}

/** 从输入文本中移除一个 token（用于删除 chip 时同步清除文本） */
export function removeToken(text, token) {
  if (!token) return text
  const t = String(text || '')
  const idx = t.indexOf(token)
  if (idx === -1) return t
  return (t.slice(0, idx) + t.slice(idx + token.length)).replace(/[ \t]{2,}/g, ' ').trimStart()
}
