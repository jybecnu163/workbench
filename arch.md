# Local Workbench 架构说明

本文描述当前代码库的实际实现，与 `server/` 和 `src/` 目录保持一致。

# 1. 总体架构

```text
┌──────────────────────────── 浏览器 UI（localhost:5173 或 127.0.0.1:3001） ────────────────────────────┐
│  TopBar（左右面板与终端切换按钮）                                                                      │
│  ┌───────────────────── 垂直 PanelGroup ─────────────────────────────────────────────┐              │
│  │ ┌───────── 水平 PanelGroup（三栏可拖拽/折叠） ───────────────────────────────────┐ │              │
│  │ │ LeftPanel         │ EditorArea               │ AIPanel                         │ │              │
│  │ │ ├ 项目 FileTree   │ ├ TabBar（右键关闭菜单）  │ ├ AI 对话 / 工作目录 切换       │ │              │
│  │ │ └ 搜索 SearchPanel│ ├ CodeMirror 6 / 图片预览 │ ├ 模型选择器 + 附件 + 流式消息   │ │              │
│  │ │                   │ └ ConflictDialog          │ └ WorkspaceRootsPanel           │ │              │
│  │ └───────────────────┴───────────────────────────┴─────────────────────────────────┘ │              │
│  │ ─────────────────── 水平 ResizeHandle ──────────────────────────────────────────── │              │
│  │ TerminalPanel（xterm.js + Fit/WebGL/WebLinks + cwd 展示）                            │              │
│  │ └───────────────────────────────────────────────────────────────────────────────────┘              │
│  StatusBar                                                                                            │
└──────────────────────────────────────────────────────────────────────────────────────────────────────┘
        │ HTTP REST            │ SSE                    │ WebSocket             │ 静态资源（生产）
        ▼                      ▼                        ▼                       ▼
┌──────────────────────── Node.js 本地后端（Express 4，仅 127.0.0.1:3001） ────────────────────────────┐
│ index.js：装配中间件、注册路由、托管 dist、启动 watchAll、挂载终端 WS                                  │
│  ├─ routes/      health / git / workspace / fs / search / events / ai / terminal                     │
│  ├─ services/    auth · workspace · path-guard · watcher · git-service · search-service             │
│  │               terminal-service（系统终端打开）· terminal-state · pty-service · fs-service         │
│  ├─ fs/          files.js（原子写盘、冲突检测、增删改）· browse.js                                   │
│  ├─ ai/          chat.js（编排）· ollama.js（通信）· tools.js · prompts.js · parsers.js              │
│  └─ config.js    公共常量与环境变量                                                                 │
└──────────────────────────────────────────────────────────────────────────────────────────────────────┘
        │ fs/promises · chokidar · node-pty           │ HTTP/SSE
        ▼                                             ▼
   用户本地磁盘的多个工作目录                    本机 Ollama（127.0.0.1:11434）
```

技术选型（取自 `package.json`）：

| 层次     | 选型                                                                |
| -------- | ------------------------------------------------------------------- |
| 后端     | Node.js 20+、ESM JavaScript、Express 4、cors、ws                    |
| 文件搜索 | fast-glob + `createReadStream` + readline 逐行扫描                  |
| 文件监听 | chokidar                                                            |
| 终端     | node-pty + ws（后端）、@xterm/xterm + fit/webgl/web-links（前端）   |
| 前端     | React 18 + Vite 5 + Zustand 4                                       |
| 编辑器   | CodeMirror 6（按需加载 JS/TS/JSON/Markdown/Python/HTML/CSS 语言包） |
| 布局     | react-resizable-panels（垂直 + 水平嵌套，`autoSaveId` 持久化）      |
| AI       | Ollama 本地模型，SSE 流式输出与原生/文本工具调用                    |

# 2. 数据模型与持久化

用户配置目录由 `server/config-dir.js` 按平台定位（Windows `%APPDATA%\local-workbench`、macOS `~/Library/Application Support/local-workbench`、Linux `~/.config/local-workbench`），支持 `WORKBENCH_CONFIG_DIR` 覆盖；首次启动 `prepareConfigDir()` 把项目内旧 `data/` 的 `workspace.json`、`terminal.json`、`auth-token` 迁移过来（不覆盖已有文件、不删除旧文件）。`server/single-instance.js` 在配置目录写入 `instance.lock`（含 pid），结合端口占用检测给出重复启动提示。

## 2.1 工作区配置 `workspace.json`

由 `server/workspace.js` 维护，进程内缓存 `state`，增删根目录时写回磁盘并同步 chokidar 监听：

```json
{
  "workspaceId": "default",
  "name": "My Workbench",
  "roots": [
    {
      "id": "root_749fef71",
      "name": "workbench",
      "path": "D:/IdeaProject/buddy/workbench",
      "readOnly": false,
      "includeInAI": true,
      "ignore": ["node_modules", ".git", "dist", ".next", "build", ".DS_Store"]
    }
  ],
  "activeRootId": "root_749fef71"
}
```

- 文件唯一标识 = `rootId + ':' + relPath`，避免多根目录同名文件冲突。
- 每个根目录可独立配置 `readOnly`、`includeInAI`、`ignore`。
- 配置保存在用户配置目录的 `workspace.json`，与代码目录分离。

## 2.2 终端状态 `terminal.json`

由 `server/terminal-state.js` 维护，写操作串行化避免并发 patch 覆盖：

```json
{ "cwd": "D:/IdeaProject/buddy/workbench", "cols": 100, "rows": 30 }
```

`cwd` 由 shell 的 OSC 7 序列自动上报并持久化，重连后作为新终端会话的初始目录；若目录已不存在，则回退到第一个授权工作目录或用户主目录。

## 2.3 前端持久化（localStorage）

| 键                         | 内容                                                                |
| -------------------------- | ------------------------------------------------------------------- |
| `workbench.editor.tabs`    | 打开的标签页、各自 `diskContent` 与 `reloadVersion`；冲突态不持久化 |
| `workbench.ai.messages`    | AI 对话历史；手动清空时移除                                         |
| `workbench.ai.model`       | 当前选中的本地模型名                                                |
| `react-resizable-panels:*` | 由 `autoSaveId` 自动保存的面板尺寸与折叠状态                        |

# 3. 前端架构

## 3.1 组件树

```text
src/
├─ main.jsx                     入口，挂载 App
├─ App.jsx                      垂直 PanelGroup + 快捷键 + SSE 事件分发
├─ api.js                       fetch 封装（错误附带 status/data）、subscribeEvents、streamChat
├─ styles.css                   全局深色主题样式
├─ editor/setup.js              CodeMirror 6 实例与语言包
├─ store/
│  ├─ workspaceStore.js         roots、treeCache、treeVersion、loadDir、invalidateTree
│  ├─ editorStore.js            tabs、activeKey、保存冲突检测、批量关闭
│  └─ aiStore.js                消息、流式状态、模型列表、附件文件
└─ components/
   ├─ LeftPanel.jsx             项目 / 搜索标签切换（Ctrl+Shift+F）
   ├─ FileTree.jsx              多根目录树、Git 状态着色、工具栏与右键文件操作
   ├─ SearchPanel.jsx           跨文件搜索与替换面板
   ├─ EditorArea.jsx            标签栏（含右键关闭菜单）、CodeEditor / ImageViewer
   ├─ ConflictDialog.jsx        保存冲突弹窗与行级 LCS 差异视图
   ├─ AIPanel.jsx               AI 对话 / 工作目录标签、模型选择器、附件区
   ├─ WorkspaceRootsPanel.jsx   工作目录增删与只读/AI 上下文开关
   └─ TerminalPanel.jsx         xterm.js 终端面板
```

## 3.2 状态管理要点

- `workspaceStore`：`treeCache` 以 `rootId:relPath` 为键；`invalidateTree(rootId, relPath)` 清除该目录及子目录缓存并递增 `treeVersion`，驱动懒加载组件重新拉取。
- `editorStore`：每个标签维护 `content`（编辑器当前内容）、`diskContent`（最近已知的磁盘基线）、`dirty`、`reloadVersion`（外部重载信号）、`conflict`（外部修改冲突）；模块级 `pendingSaves` 区分自身写盘与外部修改，`inflightChecks` 串行化同一文件的磁盘校验。
- `aiStore`：通过 `streamChat` 消费 SSE 事件，追加助手回答与工具执行消息；发送消息时携带 `roots`、`activeFile`、`attachedFiles` 上下文。

## 3.3 布局与快捷键

外层 `PanelGroup direction="vertical"` 分为上部三栏区域与底部终端面板，中间以 `resize-handle-horizontal` 拖拽分隔；上部三栏嵌套 `PanelGroup direction="horizontal"`。左右与终端面板均 `collapsible`，尺寸由 `autoSaveId` 持久化。

| 快捷键              | 行为                       |
| ------------------- | -------------------------- |
| Ctrl+S              | 保存当前标签（带冲突检测） |
| Ctrl+Shift+F        | 切到左侧搜索面板           |
| Ctrl+B / Ctrl+Alt+B | 切换左侧 / 右侧面板        |
| Ctrl+`              | 切换底部终端面板           |

# 4. 后端模块与 API

## 4.1 模块划分

```text
server/
├─ config.js                 PORT、OLLAMA_HOST、MAX_TOOL_ROUNDS、ACTION_RE、GIT_STATUS_CATEGORY
├─ index.js                  入口：Express、cors、json(10mb)、静态资源、路由注册、watchAll、registerTerminalWs
├─ workspace.js              getWorkspace / addRoot / updateRoot / removeRoot / getRoot
├─ path-guard.js             resolveSafe：realpath + path.resolve 防穿越与符号链接逃逸
├─ watcher.js                chokidar 多根监听，广播 file-change（含 rootId/event/path/relPath）
├─ git-service.js            git porcelain v1 -z 解析，兼容 status.relativePaths=true；2 秒缓存并合并并发请求，file-change 时失效
├─ search-service.js         buildMatcher / searchFiles / replaceOne / replaceAll；候选与命中上限、可中止扫描
├─ fs-service.js             聚合出口（保持旧导入路径）
├─ fs/
│  ├─ files.js               resolveFilePath / listDir / readFile / readFileSlice / writeFile /
│  │                         deleteFile / createDir / renamePath / deletePath / atomicWriteFile / FileConflictError
│  └─ browse.js              browseDir（内含 listDrives 盘符枚举）
├─ terminal-service.js       openTerminal：按平台调用系统终端打开目录
├─ terminal-state.js         getTerminalState / saveTerminalState
├─ pty-service.js            spawnTerminal / cwdHook：node-pty 启动与 OSC 7 注入
├─ ai/
│  ├─ index.js               聚合导出 chatStream / listModels
│  ├─ chat.js                授权校验、上下文拼装、多轮工具调用、代码块兜底落盘
│  ├─ ollama.js              createSender / listModels / streamOnce
│  ├─ prompts.js             buildSystemPrompt / buildAttachmentNote
│  ├─ parsers.js             JSON/松散工具对象/文本工具调用/代码块解析
│  └─ tools.js               TOOLS 定义、actionLabel、resolveTarget、executeTool
└─ routes/
   ├─ health.js  git.js  workspace.js  fs.js  search.js  events.js  ai.js  terminal.js
```

## 4.2 HTTP API

| 方法   | 路径                             | 说明                                                                                              |
| ------ | -------------------------------- | ------------------------------------------------------------------------------------------------- |
| GET    | `/api/health`                    | 健康检查 `{ok:true}`                                                                              |
| GET    | `/api/git/status`                | 每个 rootId 下文件的 Git 状态类别映射，供目录树着色                                               |
| GET    | `/api/workspace`                 | 获取工作区与 roots                                                                                |
| POST   | `/api/workspace/roots`           | 添加工作目录，启动监听并广播 `root-added`                                                         |
| PATCH  | `/api/workspace/roots/:id`       | 修改名称、只读、includeInAI 等属性                                                                |
| DELETE | `/api/workspace/roots/:id`       | 移除根目录（不删磁盘文件），停止监听并广播 `root-removed`                                         |
| GET    | `/api/fs/browse?path=`           | 浏览本机目录，用于添加工作目录弹窗                                                                |
| GET    | `/api/fs/tree?rootId=&path=`     | 懒加载目录树（目录在前、文件在后，按 ignore 过滤）                                                |
| GET    | `/api/fs/file?rootId=&path=`     | 读取文本文件全文（限制 5MB）                                                                      |
| PUT    | `/api/fs/file`                   | 原子写入 `{rootId,path,content,expectedContent?}`；`expectedContent` 不符返回 409 + `diskContent` |
| DELETE | `/api/fs/file`                   | 删除单个文件                                                                                      |
| GET    | `/api/fs/image?rootId=&path=`    | 按 MIME 类型以二进制流返回图片                                                                    |
| POST   | `/api/fs/dir`                    | 创建目录（含多级父目录）                                                                          |
| POST   | `/api/fs/rename`                 | 重命名/移动文件或目录 `{rootId,path,newPath}`                                                     |
| DELETE | `/api/fs/path`                   | 删除文件或递归删除目录                                                                            |
| GET    | `/api/fs/absolute?rootId=&path=` | 获取规范化绝对路径，供复制路径使用                                                                |
| POST   | `/api/fs/open-terminal`          | 在系统终端中打开指定目录                                                                          |
| POST   | `/api/fs/search`                 | 跨文件搜索，结果按文件分组；带候选/命中上限，客户端断开时中止扫描                                 |
| POST   | `/api/fs/replace`                | `mode:'one'` 单条替换 / `mode:'all'` 全部替换                                                     |
| GET    | `/api/ai/models`                 | 获取 Ollama 已拉取模型列表                                                                        |
| POST   | `/api/ai/chat`                   | SSE 流式对话与工具调用                                                                            |
| GET    | `/api/events`                    | SSE：文件变更、根目录变更                                                                         |
| WS     | `/api/terminal/ws`               | PTY 终端双向通信（仅本机回环）                                                                    |

## 4.3 实时事件

SSE `/api/events` 与 `/api/ai/chat` 事件：

```text
# /api/events
event: file-change    data: {"rootId":"...","event":"change","path":"...","relPath":"..."}
event: root-added     data: {"id":"...","name":"...","path":"..."}
event: root-removed   data: {"id":"..."}

# /api/ai/chat
event: thinking       data: {"text":"..."}
event: token          data: {"text":"..."}
event: tool_call      data: {"name":"read_file","summary":"..."}
event: tool_result    data: {"ok":true,"summary":"..."}
event: done           data: {}
event: error          data: {"message":"..."}
```

终端 WebSocket `/api/terminal/ws?cols=&rows=` 消息（JSON 文本帧）：

```text
客户端 -> 服务端：{type:'input', data}  {type:'resize', cols, rows}  {type:'cwd', cwd}
服务端 -> 客户端：{type:'output', data} {type:'cwd', cwd} {type:'exit', code} {type:'error', message}
```

# 5. 关键流程

## 5.1 外部文件变更与保存冲突

1. chokidar 监听根目录，文件变化经 `events.emit('file-change', ...)` 由 `/api/events` 推送，`relPath` 为相对根目录的 `/` 分隔路径；同时调用 `invalidateGitStatus(rootId)` 使该根目录的 Git 状态缓存失效。
2. `FileTree` 收到后以 600ms 防抖合并连续变更，刷新 Git 状态并使变化目录的树缓存失效；`App.jsx` 分发给 `editorStore.handleExternalChange`。
3. `handleExternalChange` 读取磁盘内容并与标签的 `diskContent` 对比：
   - 与 `pendingSaves` 一致：视为自身保存，仅更新基线并清除 `dirty`。
   - 无未保存更改：调用 `reloadFromDisk` 自动重载，`reloadVersion` 递增驱动 CodeEditor 同步文档且不标脏；文件被外部删除则关闭标签。
   - 有未保存更改：标记 `conflict`，弹出 `ConflictDialog`，用户选择「覆盖磁盘（保留本地修改）」「放弃本地（加载磁盘内容）」或「查看差异」（LCS 行级 diff）。
4. 保存时 `PUT /api/fs/file` 携带 `expectedContent = diskContent` 做乐观并发校验；若期间被外部修改，返回 409，前端同样进入冲突处理流程。
5. `writeFile` 采用原子写盘：同目录临时文件 → `fsync` → `rename` → 尽力 `fsync` 目录；失败清理临时文件。watcher 忽略 `.wb-tmp-` 前缀的临时文件。

## 5.2 AI 对话与工具调用

1. 前端 `AIPanel` 组装 `{roots, activeFile, attachedFiles}` 上下文，调用 `aiStore.send`。
2. `chat.js` 的 `authorizedRoots` 从服务端 `workspace` 重新读取真实授权（忽略前端伪造的 `includeInAI`），`prompts.js` 构建系统提示与附件预览。
3. `ollama.js` 以 `stream: true`、`tools: TOOLS` 调用 Ollama `/api/chat`，实时转发 `thinking`/`token`；原生 `tool_calls` 与文本 JSON 兜底解析（`parsers.js`）统一交给 `executeTool`。
4. 工具集：`list_dir`、`read_file`、`write_file`、`patch_file`、`delete_file`，全部受 `path-guard` 与只读限制约束，`write_file` 还有防止内容误删的校验。最多 `MAX_TOOL_ROUNDS` 轮。
5. 若模型只输出完整代码块而未调用写工具，`chat.js` 结合 `ACTION_RE` 与附件上下文执行代码块兜底落盘。

## 5.3 终端会话与 cwd 持久化

1. `ws` 连接升级时校验路径 `/api/terminal/ws`、远程地址为回环地址、Origin 为本地。
2. `pty-service.spawnTerminal` 以当前用户身份启动本机 shell（Windows 优先 PowerShell，回退 cmd；POSIX 优先 `$SHELL`/zsh/bash，回退 sh），初始目录取 `terminal-state` 的持久化 `cwd`。
3. 启动后注入 OSC 7 prompt hook：bash/zsh 用 `PROMPT_COMMAND`/`precmd`，PowerShell 用 `[Console]::Write` 直接写 char 27/7 以避开 ConPTY 转义问题；cmd 无 hook，可手动依赖前端 cwd 展示。
4. 前端 `TerminalPanel` 从输出流跨 chunk 解析 OSC 7，上报 `{type:'cwd'}` 持久化，并同步工具栏显示；`ResizeObserver` 触发 `fit()` 与 `{type:'resize'}`。
5. WebSocket 关闭时释放监听器并 `kill()` PTY 进程；折叠面板不关闭 WS，终端在后台保持运行。

# 6. 安全边界

- 后端仅绑定 `127.0.0.1:PORT`，不暴露局域网；`server/auth.js` 的三层防护：Host 白名单（`127.0.0.1`/`localhost`/`[::1]` + PORT，阻断 DNS rebinding）、Origin/CORS 收紧（仅本机开发/生产页面）、随机 token（`data/auth-token`，由 `/api/health` 在本机白名单内下发，前端 `bootstrapAuth` 握手后注入所有 REST/SSE/WS 请求）。
- 终端 WebSocket 复用 `authorizeUpgrade`，校验 Host/Origin/token，与文件 API 共享同机信任边界。
- 所有文件操作基于 `rootId + relPath`，`path-guard.resolveSafe` 先对根目录 `realpath`，再 `path.resolve` 校验字符串不越界，再对目标 `realpath` 校验符号链接不逃逸；新建文件允许目标不存在（`ENOENT`）。
- 只读根目录在 API 与 AI 工具层均拒绝写入、创建、重命名与删除。
- 终端进程以当前用户身份直接 `pty.spawn(shell, args)`，不拼接用户命令字符串，无命令注入面。
- 目录浏览接口 `/api/fs/browse` 仅返回目录列表，不读取文件内容。

# 7. 设计要点总结

| 需求                    | 实现落点                                                                                                                           |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| 多工作目录              | `workspace.js` 多根模型 + `WorkspaceRootsPanel` + `FileTree` 分组                                                                  |
| 文件树增删改与 Git 状态 | `FileTree.jsx` 工具栏/右键菜单 + `git-service.js` + `fs/files.js`                                                                  |
| 跨文件搜索替换          | `search-service.js`（fast-glob + 流式读取）+ `SearchPanel.jsx`                                                                     |
| 多标签编辑与右键关闭    | `EditorArea.jsx` + `editorStore.closeTabs`                                                                                         |
| 外部变更与保存冲突      | `watcher.js` + `events.js` + `editorStore` 冲突检测 + `ConflictDialog.jsx` + `atomicWriteFile`                                     |
| 图片预览                | `/api/fs/image` 二进制流 + 前端图片 tab                                                                                            |
| AI 流式对话与工具       | `ai/` 模块 + Ollama + `aiStore`                                                                                                    |
| 本地终端                | `pty-service.js` + `routes/terminal.js` + `TerminalPanel.jsx`                                                                      |
| 路径安全与只读约束      | `path-guard.js` + 各服务与路由的统一校验                                                                                           |
| 大文件与目录性能        | `editor/large-file.js`（>1MB 只读精简模式、目录 200 条分页）+ `components/git-status-map.js`（Git 状态预聚合）                     |
| 通知与日志              | `store/toastStore.js` + `ToastContainer.jsx` 消费 `workbench:notify`，`api.js` 统一错误出口；`server/logger.js` 结构化请求/AI 日志 |
