/**
 * 命令面板注册表与快捷键清单，与实际 keydown 绑定保持一致。
 */

export const SHORTCUTS = [
  { keys: 'Ctrl+B', desc: '切换左侧面板' },
  { keys: 'Ctrl+Alt+B', desc: '切换右侧面板' },
  { keys: 'Ctrl+`', desc: '切换底部终端' },
  { keys: 'Ctrl+Shift+F', desc: '打开全局搜索' },
  { keys: 'Ctrl+Shift+V', desc: '切换 HTML/Markdown 分屏预览' },
  { keys: 'Ctrl+S', desc: '保存当前文件' },
  { keys: 'Ctrl+P / Ctrl+Shift+P / F1', desc: '打开命令面板' },
  { keys: 'Ctrl+Shift+H', desc: '打开 AI 历史提问列表' },
  { keys: '?', desc: '查看快捷键帮助' },
]

/** 模糊匹配：子串优先，其次子序列匹配 */
export function matchCommand(command, query) {
  const q = String(query || '')
    .trim()
    .toLowerCase()
  if (!q) return true
  const text = (command.title + ' ' + (command.category || '') + ' ' + (command.keys || '')).toLowerCase()
  if (text.includes(q)) return true
  let i = 0
  for (const ch of text) {
    if (ch === q[i]) i++
    if (i === q.length) return true
  }
  return false
}

/** 按匹配查询过滤命令，子串命中排在子序列命中之前 */
export function filterCommands(commands, query) {
  const q = String(query || '')
    .trim()
    .toLowerCase()
  if (!q) return commands
  return commands
    .filter(c => matchCommand(c, q))
    .sort((a, b) => {
      const score = c => {
        const title = c.title.toLowerCase()
        if (title === q) return 0
        if (title.startsWith(q)) return 1
        if (title.includes(q)) return 2
        return 3
      }
      return score(a) - score(b)
    })
}

/** 根据动作回调生成可用命令列表 */
export function buildCommands(actions) {
  return [
    { id: 'left.toggle', title: '切换左侧面板', category: '视图', keys: 'Ctrl+B', run: actions.toggleLeft },
    { id: 'right.toggle', title: '切换右侧面板', category: '视图', keys: 'Ctrl+Alt+B', run: actions.toggleRight },
    { id: 'terminal.toggle', title: '切换底部终端', category: '视图', keys: 'Ctrl+`', run: actions.toggleTerminal },
    { id: 'left.files', title: '打开项目目录树', category: '视图', run: actions.showFiles },
    { id: 'left.search', title: '打开全局搜索', category: '搜索', keys: 'Ctrl+Shift+F', run: actions.showSearch },
    { id: 'left.git', title: '打开 Git 面板', category: '版本控制', run: actions.showGit },
    { id: 'editor.save', title: '保存当前文件', category: '文件', keys: 'Ctrl+S', run: actions.save },
    ...(actions.togglePreview
      ? [
          {
            id: 'editor.preview',
            title: '切换 HTML/Markdown 分屏预览',
            category: '编辑器',
            keys: 'Ctrl+Shift+V',
            run: actions.togglePreview,
          },
        ]
      : []),
    { id: 'terminal.new', title: '新建终端会话', category: '终端', run: actions.newTerminal },
    { id: 'terminal.split', title: '切换终端分屏', category: '终端', run: actions.splitTerminal },
    { id: 'help.shortcuts', title: '查看快捷键帮助', category: '帮助', keys: '?', run: actions.showHelp },
    ...(actions.toggleTheme
      ? [{ id: 'view.theme', title: '切换深色/浅色主题', category: '视图', run: actions.toggleTheme }]
      : []),
    ...(actions.workspaces || []).map(w => ({
      id: 'workspace.' + w.id,
      title: '切换工作区：' + w.name,
      category: '工作区',
      run: () => actions.switchWorkspace(w.id),
    })),
    ...(actions.showHistory
      ? [
          {
            id: 'ai.history.open',
            title: '打开 AI 历史提问列表',
            category: 'AI',
            keys: 'Ctrl+Shift+H',
            run: actions.showHistory,
          },
        ]
      : []),
    ...(actions.historyPrompts || []).slice(0, 50).map(p => ({
      id: 'ai.history.' + p.id,
      title: '跳转提问：' + p.preview,
      category: 'AI 历史',
      run: () => actions.jumpToHistory?.(p.id),
    })),
  ]
}
