# Local Workbench 架构说明

本文描述当前代码库的实际实现，与 `server/` 和 `src/` 目录保持一致。

# 1. 总体架构

```text
┌──────────────────────────── 浏览器 UI（localhost:5173 或 127.0.0.1:3001） ────────────────────────────┐
│  TopBar（左右面板 / 终端切换、命令面板、深浅主题切换按钮）                                                │
│  ┌───────────────────── 垂直 PanelGroup ─────────────────────────────────────────────┐              │
│  │ ┌───────── 水平 PanelGroup（三栏可拖拽/折叠） ───────────────────────────────────┐ │              │
│  │ │ LeftPanel          │ EditorArea                 │ AIPanel                      │ │              │
│  │ │ ├ 项目 FileTree    │ ├ TabBar（右键关闭菜单）    │ ├ AI 对话 / 工作目录切换      │ │              │
│  │ │ ├ 搜索 SearchPanel │ ├ 格式化/预览工具栏          │ ├ 模型选择器 + 附件 + 流式消息 │ │              │
│  │ │ └ Git GitPanel     │ ├ CodeMirror 6 / 图片预览   │ ├ ProposalDialog（分块确认）  │ │              │
│  │ │                    │ └ ConflictDialog            │ └ WorkspaceRootsPanel         │ │              │
│  │ └────────────────────┴────────────────────────────┴───────────────────────────────┘ │              │
│  │ ─────────────────── 水平 ResizeHandle ──────────────────────────────────────────── │              │
│  │ TerminalPanel（多会话标签/分屏，xterm.js + Fit/WebGL/WebLinks + cwd 展示）            │              │
│  │ └───────────────────────────────────────────────────────────────────────────────────┘              │
│  StatusBar · ToastContainer · CommandPalette                                                           │
└──────────────────────────────────────────────────────────────────────────────────────────────────────┘
        │ HTTP REST            │ SSE                    │ WebSocket             │ 静态资源（生产）
        ▼                      ▼                        ▼                       ▼
┌──────────────────────── Node.js 本地后端（Express 4，仅 127.0.0.1:3001） ────────────────────────────┐
│ index.js：requestLogger → authMiddleware → 路由、托管 dist、prepareConfigDir、单实例锁、watchAll、WS    │
│  ├─ routes/      health / git / workspace / fs / search / events / ai / terminal                     │
│  ├─ auth.js      Host 白名单 + Origin/CORS 收紧 + 随机 token（REST/SSE/WS 共用）                       │
│  ├─ services/    workspace · path-guard · watcher · git-service · search-service · atomic-write      │
│  │               terminal-service · terminal-state · pty-service · fs-service · shutdown · logger     │
│  ├─ fs/          files.js（原子写盘、冲突检测、增删改）· browse.js                                   │
│  ├─ ai/          chat.js（编排）· ollama.js（通信）· tools.js · prompts.js · parsers.js              │
│  │               diff.js · proposals.js · write-source.js · run-command.js · open-file.js           │
│  └─ config.js    公共常量与环境变量                                                                 │
└──────────────────────────────────────────────────────────────────────────────────────────────────────┘
        │ fs/promises · chokidar · node-pty           │ HTTP/SSE
        ▼                                             ▼
   用户本地磁盘的多个工作目录                    本机 Ollama（127.0.0.1:11434）
```

技术选型（取自 `package.json`）：

| 层次     | 选型                                                                         |
| -------- | ---------------------------------------------------------------------------- |
| 后端     | Node.js 20+、ESM JavaScript、Express 4、cors、ws                             |
| 文件搜索 | fast-glob + `createReadStream` + readline 逐行扫描                           |
| 文件监听 | chokidar（工作目录 + `.git` 元数据双路监听）                                 |
| 终端     | node-pty + ws（后端）、@xterm/xterm + fit/webgl/web-links（前端）            |
| 前端     | React 18 + Vite 5 + Zustand 4                                                |
| 编辑器   | CodeMirror 6（按需加载 JS/TS/JSON/Markdown/Python/HTML/CSS 语言包）          |
| 格式化   | Prettier 3 standalone + babel/postcss/markdown/html/xml 插件（前端动态加载） |
| 布局     | react-resizable-panels（垂直 + 水平嵌套，`autoSaveId` 持久化）               |
| AI       | Ollama 本地模型，SSE 流式输出与原生/文本工具调用                             |
| 质量     | ESLint 9 + Prettier 3 + `tsc` JSDoc 类型检查 + node:test + GitHub Actions CI |

# 2. 数据模型与持久化

用户配置目录由 `server/config-dir.js` 按平台定位（Windows `%APPDATA%\local-workbench`、macOS `~/Library/Application Support/local-workbench`、Linux `~/.config/local-workbench`），支持 `WORKBENCH_CONFIG_DIR` 覆盖；首次启动 `prepareConfigDir()` 把项目内旧 `data/` 的 `workspace.json`、`terminal.json`、`auth-token` 迁移过来（不覆盖已有文件、不删除旧文件）。`server/single-instance.js` 在配置目录写入 `instance.lock`（含 pid），结合端口占用检测给出重复启动提示。`server/shutdown.js` 在 SIGINT/SIGTERM 时倒序执行各模块注册的清理函数（chokidar 监听、SSE 客户端、终端进程、HTTP server），释放监听句柄后退出。

## 2.1 工作区配置 `workspace.json`

由 `server/workspace.js` 维护，进程内缓存 `state`，顶层 `roots/name/activeRootId` 与激活工作区保持同步，兼容旧单一工作区配置；增删根目录或切换工作区时原子写盘并同步 chokidar 监听：

```json
{
  "workspaceId": "default",
  "name": "My Workbench",
  "activeWorkspaceId": "default",
  "workspaces": [
    {
      "id": "default",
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
  ],
  "roots": [/* 与激活工作区的 roots 同步 */],
  "activeRootId": "root_749fef71"
}
```

- 文件唯一标识 = `rootId + ':' + relPath`，避免多根目录同名文件冲突。
- 每个根目录可独立配置 `readOnly`、`includeInAI`、`ignore`；删除最后一个工作区会被拒绝。
- 配置保存在用户配置目录的 `workspace.json`，与代码目录分离。

## 2.2 终端状态 `terminal.json`

由 `server/terminal-state.js` 维护，写操作通过 `writeQueue` 串行化避免并发 patch 覆盖：

```json
{ "cwd": "D:/IdeaProject/buddy/workbench", "cols": 100, "rows": 30 }
```

`cwd` 由 shell 的 OSC 7 序列自动上报并持久化，重连后作为新终端会话的初始目录；若目录已不存在，则回退到第一个授权工作目录或用户主目录。

## 2.3 鉴权 token `auth-token`

`server/auth.js` 生成 48 位十六进制随机 token（`0o600` 权限）持久化到用户配置目录，重启后复用。仅 Host 白名单内的 `/api/health` 下发 token，前端 `bootstrapAuth()` 握手后缓存于 `sessionStorage.workbench.auth.token`，注入所有 REST/SSE/WS 请求。

## 2.4 前端持久化（localStorage / sessionStorage）

| 键                         | 内容                                                                |
| -------------------------- | ------------------------------------------------------------------- |
| `workbench.editor.tabs`    | 打开的标签页、各自 `diskContent` 与 `reloadVersion`；冲突态不持久化 |
| `workbench.ai.messages`    | AI 对话历史；手动清空时移除                                         |
| `workbench.ai.model`       | 当前选中的本地模型名                                                |
| `workbench.theme`          | 主题偏好（`dark` / `light`，默认 `dark`）                           |
| `workbench.auth.token`     | 鉴权 token 缓存（sessionStorage）                                   |
| `react-resizable-panels:*` | 由 `autoSaveId` 自动保存的面板尺寸与折叠状态                        |

# 3. 前端架构

## 3.1 组件树

```text
src/
├─ main.jsx                     入口，设置 data-theme、initToastBridge、挂载 App
├─ App.jsx                      垂直 PanelGroup + 快捷键 + SSE 事件分发 + 命令面板装配
├─ api.js                       fetch 封装（bootstrapAuth / token / 错误通知）、subscribeEvents（含重连补齐）、streamChat
├─ styles.css                   CSS 变量定义的深浅两套主题样式
├─ editor/setup.js              CodeMirror 6 实例与语言包（按主题切换高亮）
├─ editor/format.js             按语言动态加载 Prettier 插件格式化内容
├─ editor/diff.js               minimalChanges（公共前缀/后缀最小替换）
├─ editor/large-file.js         大文件阈值与目录分页工具
├─ editor/preview.js            预览类型识别、Markdown 渲染、安全 URL 与 iframe 文档构建
├─ store/
│  ├─ workspaceStore.js         roots、workspaces、treeCache、treeVersion、工作区切换
│  ├─ editorStore.js            tabs、activeKey、保存冲突检测、批量关闭、hydrateTabs
│  ├─ aiStore.js                消息（含 id/ts）、流式状态、模型列表、提案、附件文件、历史跳转锚点
│  ├─ themeStore.js             主题偏好持久化与 data-theme 同步
│  └─ toastStore.js             统一通知中心（notify / initToastBridge）
└─ components/
   ├─ LeftPanel.jsx             项目 / 搜索 / Git 标签切换（Ctrl+Shift+F、workbench:left-tab）
   ├─ FileTree.jsx              多根目录树、Git 状态着色、工具栏与右键操作、变更防抖与定时刷新
   ├─ git-status-map.js         buildDirStatus 目录状态预聚合
   ├─ SearchPanel.jsx           跨文件搜索与替换面板（AbortController 取消旧请求）
   ├─ GitPanel.jsx              Git 变更列表、diff、暂存/丢弃/提交
   ├─ EditorArea.jsx            标签栏、格式化/预览工具栏、CodeEditor / ImageViewer、分屏容器、ConflictDialog
   ├─ PreviewPane.jsx           HTML/Markdown 沙箱 iframe 实时预览
   ├─ ConflictDialog.jsx        保存冲突弹窗与行级 LCS 差异视图
   ├─ ProposalDialog.jsx        AI 写盘提案逐块确认
   ├─ commands.js               SHORTCUTS 清单、命令注册表/模糊匹配、历史提问跳转项
   ├─ CommandPalette.jsx        命令面板与快捷键帮助视图
   ├─ AIPanel.jsx               AI 对话 / 历史提问 / 工作目录标签、模型选择器、附件区
   ├─ chatHistory.js            历史提问提取、模糊过滤、时间与跳转锚点
   ├─ WorkspaceRootsPanel.jsx   工作区选择器与工作目录增删/只读/AI 开关
   ├─ TerminalPanel.jsx         多会话标签、左右分屏与折叠控制
   ├─ TerminalSession.jsx       单个 xterm 会话（主题同步、OSC 7 cwd 解析）
   ├─ terminalSessions.js       会话列表纯函数状态转换
   └─ ToastContainer.jsx        通知展示容器
```

## 3.2 状态管理要点

- `workspaceStore`：`workspaces` 与 `activeWorkspaceId` 维护多工作区；`treeCache` 以 `rootId:relPath` 为键，`invalidateTree(rootId, relPath)` 清除该目录及子目录缓存并递增 `treeVersion`，驱动懒加载组件重新拉取；切换/新建/删除工作区后清空树缓存。
- `editorStore`：每个标签维护 `content`（编辑器当前内容）、`diskContent`（最近已知的磁盘基线）、`dirty`、`reloadVersion`（外部重载信号）、`conflict`（外部修改冲突）；`previewKeys` 记录开启分屏预览的标签（`togglePreview`/`setPreview`，打开可预览文件默认开启、大文件除外，关闭标签时清理）；模块级 `pendingSaves` 区分自身写盘与外部修改，`inflightChecks` 串行化同一文件的磁盘校验；`hydrateTabs` 从 localStorage 恢复标签，`reconcileAllTabs` 启动时逐一做磁盘同步检查。
- `aiStore`：通过 `streamChat` 消费 SSE 事件，追加助手回答与工具执行消息；`onOpenFile` 收到单文件 `open` 事件直接调用 `editorStore.openFile`，多文件 `choose` 事件插入 `file-picker` 消息渲染可点击列表；`proposals` 管理待确认写盘提案；`focusMessageId`/`focusSeq` 与 `jumpToMessage(id)` 驱动历史提问快捷跳转（切回对话并递增序号，重复点击同一条也生效）；`stop()` 以 `AbortController` 中止当前生成与工具循环；发送消息时携带 `roots`、`activeFile`、`attachedFiles` 上下文。
- `themeStore`：`getInitialTheme()` 读取 `workbench.theme`（默认 `dark`），`setTheme()`/`toggle()` 同步 `document.documentElement.dataset.theme` 并派发 `workbench:theme-change`，CodeMirror 与 xterm 据此切换配色。
- `toastStore`：统一通知中心，`notify()` 派发 `workbench:notify`，`initToastBridge()` 在 `main.jsx` 桥接到 store，最多保留 5 条、4 秒自动消失。

## 3.3 布局与快捷键

外层 `PanelGroup direction="vertical"` 分为上部三栏区域与底部终端面板，中间以 `resize-handle-horizontal` 拖拽分隔；上部三栏嵌套 `PanelGroup direction="horizontal"`。左右与终端面板均 `collapsible`，尺寸由 `autoSaveId` 持久化。

| 快捷键                     | 行为                       |
| -------------------------- | -------------------------- |
| Ctrl+S                     | 保存当前标签（带冲突检测） |
| Ctrl+Shift+F               | 切到左侧搜索面板           |
| Ctrl+B / Ctrl+Alt+B        | 切换左侧 / 右侧面板        |
| Ctrl+`                     | 切换底部终端面板           |
| Ctrl+P / Ctrl+Shift+P / F1 | 打开命令面板               |
| ?                          | 非输入态打开快捷键帮助     |
| Shift+Alt+F                | 格式化当前文件（编辑器内） |

# 4. 后端模块与 API

## 4.1 模块划分

```text
server/
├─ config.js                 PORT、OLLAMA_HOST、OLLAMA_TIMEOUT_MS、MAX_TOOL_ROUNDS、ACTION_RE、
│                            AI_CODEBLOCK_FALLBACK、GIT_STATUS_CATEGORY
├─ index.js                  入口：requestLogger、authMiddleware、json(10mb)、静态资源、路由注册、
│                            prepareConfigDir、acquireInstanceLock、initAuth、watchAll、
│                            registerTerminalWs、installShutdownHandlers
├─ auth.js                   initAuth / getToken / authMiddleware / authorizeUpgrade（三层本机防护）
├─ shutdown.js               registerCleanup / runCleanups / installShutdownHandlers（优雅关闭）
├─ atomic-write.js           atomicWriteFile（临时文件 → fsync → rename，公共复用）
├─ logger.js                 setLogSink / emitLog / requestLogger / logAiCall
├─ config-dir.js             getConfigDir / configFile / prepareConfigDir（含旧 data/ 迁移）
├─ single-instance.js        acquireInstanceLock / releaseInstanceLock
├─ format-service.js         formatFile（服务端 Prettier 格式化，支持 XML 插件）
├─ workspace.js              getWorkspace / addRoot / updateRoot / removeRoot / getRoot /
│                            listWorkspaces / createWorkspace / switchWorkspace / renameWorkspace / deleteWorkspace
├─ path-guard.js             resolveSafe：realpath + path.resolve 防穿越与符号链接逃逸
├─ watcher.js                chokidar 多根监听 + .git 元数据监听，广播 file-change / git-change
├─ git-service.js            git porcelain v1 -z 解析；2 秒缓存并合并并发请求，file-change 时失效
├─ git-actions.js            gitChanges / gitDiff / gitStage / gitUnstage / gitRestore / gitCommit
├─ search-service.js         buildMatcher / searchFiles / replaceOne / replaceAll；候选与命中上限、可中止扫描
├─ fs-service.js             聚合出口（保持旧导入路径）
├─ fs/
│  ├─ files.js               resolveFilePath / listDir / readFile / readFileSlice / writeFile /
│  │                         deleteFile / createDir / renamePath / deletePath / FileConflictError
│  └─ browse.js              browseDir（内含 listDrives 盘符枚举）
├─ terminal-service.js       openTerminal：按平台调用系统终端打开目录
├─ terminal-state.js         getTerminalState / saveTerminalState（写队列串行化）
├─ pty-service.js            spawnTerminal / cwdHook：node-pty 启动与 OSC 7 注入
├─ ai/
│  ├─ index.js               聚合导出 chatStream / listModels
│  ├─ chat.js                授权校验、上下文拼装、多轮工具调用、中止与超时、写提案兜底
│  ├─ ollama.js              createSender / listModels / streamOnce（支持中止与超时）
│  ├─ prompts.js             buildSystemPrompt / buildAttachmentNote
│  ├─ parsers.js             JSON/松散工具对象/文本工具调用/代码块解析
│  ├─ tools.js               TOOLS 定义（含 open_file）、actionLabel、resolveTarget、executeTool
│  ├─ diff.js                computeDiffHunks / applySelectedHunks / buildDiff（LCS 分块）
│  ├─ proposals.js           createProposal / approveProposal / discardProposal（TTL 10 分钟）
│  ├─ write-source.js        markAiWrite / consumeAiWrite / clearAiWrites（AI 写盘来源标记）
│  ├─ run-command.js         parseCommand / validateCommand / runCommand（白名单 + execFile + 输出截断）
│  ├─ write-fallback.js      parsePathLabeledBlocks / claimsFileWritten（无工具调用时的写提案兜底解析）
│  └─ open-file.js           extractOpenQuery / scoreMatch / matchFilesInIndexes / findFilesForOpen（查找并打开）
└─ routes/
   ├─ health.js  git.js  workspace.js  fs.js  search.js  events.js  ai.js  terminal.js
```

## 4.2 HTTP API

| 方法   | 路径                                                  | 说明                                                                                              |
| ------ | ----------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| GET    | `/api/health`                                         | 健康检查 `{ok:true, token}`（本机白名单下发鉴权 token）                                           |
| GET    | `/api/git/status`                                     | 每个 rootId 下文件的 Git 状态类别映射，供目录树着色                                               |
| GET    | `/api/git/changes`                                    | 按根目录返回 `{staged, unstaged, untracked}` 变更列表                                             |
| GET    | `/api/git/diff`                                       | 查看工作区或暂存区 diff（超 200KB 截断）                                                          |
| POST   | `/api/git/stage \| unstage \| restore \| commit`      | 暂存 / 取消暂存 / 丢弃改动 / 提交                                                                 |
| GET    | `/api/workspace`                                      | 获取工作区（含 `workspaces`、`activeWorkspaceId`）与 roots                                        |
| POST   | `/api/workspace/roots`                                | 添加工作目录，启动文件与 Git 元数据监听并广播 `root-added`                                        |
| PATCH  | `/api/workspace/roots/:id`                            | 修改名称、只读、includeInAI 等属性                                                                |
| DELETE | `/api/workspace/roots/:id`                            | 移除根目录（不删磁盘文件），停止监听并广播 `root-removed`                                         |
| POST   | `/api/workspace/switch \| create \| rename \| delete` | 工作区切换/新建/重命名/删除，同步监听并广播 `workspace-switched`/`workspace-renamed`              |
| GET    | `/api/fs/browse?path=`                                | 浏览本机目录，用于添加工作目录弹窗                                                                |
| GET    | `/api/fs/tree?rootId=&path=`                          | 懒加载目录树（目录在前、文件在后，按 ignore 过滤）                                                |
| GET    | `/api/fs/index?rootId=`                               | 递归列出根目录全部文件与目录相对路径（供 `@` 引用补全，ignore 过滤、上限 8000）                   |
| GET    | `/api/fs/file?rootId=&path=`                          | 读取文本文件全文（限制 5MB）                                                                      |
| PUT    | `/api/fs/file`                                        | 原子写入 `{rootId,path,content,expectedContent?}`；`expectedContent` 不符返回 409 + `diskContent` |
| DELETE | `/api/fs/file`                                        | 删除单个文件                                                                                      |
| GET    | `/api/fs/image?rootId=&path=`                         | 按 MIME 类型以二进制流返回图片                                                                    |
| POST   | `/api/fs/dir`                                         | 创建目录（含多级父目录）                                                                          |
| POST   | `/api/fs/rename`                                      | 重命名/移动文件或目录 `{rootId,path,newPath}`                                                     |
| DELETE | `/api/fs/path`                                        | 删除文件或递归删除目录                                                                            |
| GET    | `/api/fs/absolute?rootId=&path=`                      | 获取规范化绝对路径，供复制路径使用                                                                |
| POST   | `/api/fs/open-terminal`                               | 在系统终端中打开指定目录                                                                          |
| POST   | `/api/fs/search`                                      | 跨文件搜索，结果按文件分组；带候选/命中上限，客户端断开时中止扫描                                 |
| POST   | `/api/fs/replace`                                     | `mode:'one'` 单条替换 / `mode:'all'` 全部替换                                                     |
| GET    | `/api/ai/models`                                      | 获取 Ollama 已拉取模型列表                                                                        |
| POST   | `/api/ai/chat`                                        | SSE 流式对话与工具调用，客户端断开时中止                                                          |
| POST   | `/api/ai/proposals/:id/approve`                       | 批准待确认提案（`selectedHunkIds` 逐块应用），写盘前重新校验磁盘内容                              |
| POST   | `/api/ai/proposals/:id/discard`                       | 丢弃待确认提案                                                                                    |
| GET    | `/api/events`                                         | SSE：文件变更、Git 元数据变更、根目录与工作区变更                                                 |
| WS     | `/api/terminal/ws`                                    | PTY 终端双向通信（仅本机回环，支持 `sid` 多会话）                                                 |

## 4.3 实时事件

SSE `/api/events` 与 `/api/ai/chat` 事件：

```text
# /api/events
event: file-change    data: {"rootId":"...","event":"change","path":"...","relPath":"...","source":"ai|external"}
event: git-change     data: {"rootId":"...","event":"change","path":"..."}
event: root-added     data: {"id":"...","name":"...","path":"..."}
event: root-removed   data: {"id":"..."}
event: workspace-renamed   data: {"id":"...","name":"..."}
event: workspace-switched  data: {...workspace}

# /api/ai/chat
event: thinking       data: {"text":"..."}
event: token          data: {"text":"..."}
event: tool_call      data: {"name":"read_file","summary":"..."}
event: tool_result    data: {"ok":true,"summary":"..."}
event: proposal       data: {"id":"...","hunks":[...],"diff":"..."}
event: open_file      data: {"mode":"open","rootId":"...","path":"...","line":12} 或 {"mode":"choose","files":[...]}
event: done           data: {}
event: error          data: {"message":"..."}
```

终端 WebSocket `/api/terminal/ws?cols=&rows=&sid=` 消息（JSON 文本帧）：

```text
客户端 -> 服务端：{type:'input', data}  {type:'resize', cols, rows}  {type:'cwd', cwd}
服务端 -> 客户端：{type:'output', data} {type:'cwd', cwd} {type:'exit', code} {type:'error', message}
```

# 5. 关键流程

## 5.1 外部文件变更与保存冲突

1. chokidar 监听根目录，文件变化经 `events.emit('file-change', ...)` 由 `/api/events` 推送，`relPath` 为相对根目录的 `/` 分隔路径，`source` 由 `consumeAiWrite` 判定为 `ai` 或 `external`；同时调用 `invalidateGitStatus(rootId)` 使该根目录的 Git 状态缓存失效。
2. `FileTree` 收到 `file-change` 后以 600ms 防抖合并连续变更，刷新 Git 状态并使变化目录的树缓存失效；`App.jsx` 分发给 `editorStore.handleExternalChange`。
3. `handleExternalChange` 读取磁盘内容并与标签的 `diskContent` 对比：
   - 与 `pendingSaves` 一致：视为自身保存，仅更新基线并清除 `dirty`。
   - 无未保存更改：调用 `reloadFromDisk` 自动重载，`reloadVersion` 递增驱动 CodeEditor 用 `minimalChanges` 只替换变化区间（保持光标）且不标脏；文件被外部删除则关闭标签。
   - 有未保存更改：标记 `conflict`，弹出 `ConflictDialog`，用户选择「覆盖磁盘（保留本地修改）」「放弃本地（加载磁盘内容）」或「查看差异」（LCS 行级 diff）。
4. 保存时 `PUT /api/fs/file` 携带 `expectedContent = diskContent` 做乐观并发校验；若期间被外部修改，返回 409，前端同样进入冲突处理流程。
5. `writeFile` 采用原子写盘：同目录临时文件（`.wb-tmp-`）→ `fsync` → `rename` → 尽力 `fsync` 目录；失败清理临时文件。watcher 忽略 `.wb-tmp-` 前缀的临时文件。

## 5.2 Git 状态实时刷新

1. `watchGitMeta(root)` 监听 `.git` 目录，通过 `isGitMetaPath`/`isIgnoredGitPath` 仅放行 `index`、`HEAD`、`packed-refs`、`MERGE_HEAD`、`REBASE_HEAD`、`ORIG_HEAD`、`FETCH_HEAD` 与 `refs/*`，忽略 `objects`/`logs`/`hooks` 等高频噪声；兼容 `.git` 为文件的 worktree/submodule。
2. 索引或引用变化经 `events.emit('git-change', ...)` 由 `/api/events` 推送；`unwatchGitMeta` 通过关闭标志屏蔽关闭时残余事件。
3. `FileTree` 收到 `git-change` 后以 300ms 防抖调用 `loadGitStatus`，并在窗口获得焦点、页面重新可见时刷新，另有 60 秒兜底轮询；`gitStatusForRoot` 2 秒缓存避免高频查询。

## 5.3 AI 对话、提案与中止

1. 前端 `AIPanel` 组装 `{roots, activeFile, attachedFiles}` 上下文，调用 `aiStore.send`。
2. `chat.js` 的 `authorizedRoots` 从服务端 `workspace` 重新读取真实授权（忽略前端伪造的 `includeInAI`），`prompts.js` 构建系统提示与附件预览。
3. `ollama.js` 以 `stream: true`、`tools: TOOLS` 调用 Ollama `/api/chat`，实时转发 `thinking`/`token`；原生 `tool_calls` 与文本 JSON 兜底解析（`parsers.js`）统一交给 `executeTool`。单次请求有 `OLLAMA_TIMEOUT_MS` 超时，客户端断开或点击「停止生成」时经 `isAborted` 中止。
4. 工具集：`list_dir`、`read_file`、`write_file`、`patch_file`、`delete_file`、`run_command`，全部受 `path-guard` 与只读限制约束，`write_file` 还有防止内容误删的校验。最多 `MAX_TOOL_ROUNDS` 轮。
   - 输入框 `/` 触发 `SLASH_COMMANDS` 模板，`@` 触发 `mentions.js` 的统一候选补全（`@file`/`@dir`/`@root`/`@git`/`@search`/`@terminal`/`@run`），共用 `InputCompleter` 弹层；选中后插入 token 并生成可单独移除的 chip，各类上下文分别由 `prompts.js` 的 `buildAttachmentNote`/`buildDirNote`/`buildRootNote`/`buildGitNote`/`buildSearchNote`/`buildTerminalNote` 拼入消息，`Chat` 的 `authorizedRoots` 按 `priorityRoots` 排序但不绕过授权与只读。`@` 补全打开时 `workspaceStore.loadMentionIndex` 按需加载 `GET /api/fs/index` 的扁平文件/目录索引（忽略规则、上限 8000、缓存于 `mentionIndex`），`detectTrigger` 允许 `@` 后含 `/`，`matchPathQuery` 逐段前缀匹配，使 `@file`/`@dir` 可触达任意层级。
   - 消息列表滚动由 `chatScroll.shouldFollowBottom` 控制：`AIPanel` 仅在用户贴近底部（60px 内）时随流式 `messages` 自动滚到底，上拉阅读历史即暂停跟随并显示「↓ 回到底部」按钮，发送新消息或点击按钮恢复跟随。
   - `run_command` 与 `@run <命令>` 走 `run-command.js`：`parseCommand` 拒绝 shell 元字符、`validateCommand` 校验白名单与危险命令（含 npm/npx 子命令与脚本白名单）、`runCommand` 以 `execFile` 参数数组在授权非只读根目录执行并截断输出（8000 字符 / 10 秒超时），且必须先经提案确认，取消则不执行。
5. 写操作先生成带 LCS 分块 diff 的提案（`createProposal`，TTL 10 分钟）而非直接落盘；`ProposalDialog` 支持逐块勾选，`approveProposal` 写盘前重新比对磁盘内容防止覆盖人工改动，仅应用选中 hunks。写盘后 `markAiWrite` 登记来源，让 watcher 标记该次 `file-change` 为 `source:'ai'`。
6. 若模型未调用写工具却只打印内容并声称「已创建/已写入」，`chat.js` 由 `write-fallback.js` 的 `parsePathLabeledBlocks` 解析「路径标注 + 代码块」配对（不依赖附件），逐个生成 `write_file` 待确认提案并推送澄清消息；无路径标注时强制再试一轮要求调用 `write_file`；检测到虚假完成声明但全程未落盘时给出明确提示。系统提示词与提案回传消息均要求模型如实告知「已生成待确认提案，请确认」而非「文件已创建」。`AI_CODEBLOCK_FALLBACK=1` 另开启仅针对附件目标的单文件代码块落盘。
7. 历史提问列表由 `chatHistory.js` 的 `buildHistoryPrompts`/`filterHistoryPrompts` 从 `messages` 提取 `role:'user'` 提问（最新在前、带稳定 `id`/时间戳/预览，支持子串优先的模糊过滤）；`aiStore` 为每条用户消息赋 `id`/`ts`，恢复旧历史时补齐锚点。`AIPanel` 的「历史提问」标签支持 ↑↓/Enter/Esc 与「填入输入框」复用，点击条目调用 `jumpToMessage` 切回对话、滚动定位到 `data-msg-id` 并短暂高亮，跳转时暂停 `chatScroll` 智能跟随以免被拉回底部；`commands.js` 另生成「跳转提问」命令项，`App.jsx` 绑定 `Ctrl+Shift+H` 并展开右侧面板。
8. 「找到并打开某文件」由 `open-file.js` 处理：`extractOpenQuery` 提取查询词，`findFilesForOpen` 复用 `listIndex` 在授权根目录内打分匹配（复用 `root.ignore`、跳过符号链接、上限 20）。`chat.js` 对非写意图请求做确定性直查兜底，模型也可调用 `open_file` 工具；结果经 SSE `open_file` 推送，`mode:'open'` 单命中由 `aiStore` 直接调用 `editorStore.openFile`，`mode:'choose'` 多命中插入 `file-picker` 消息，在 AI 输出区渲染可点击列表供选择后在编辑区打开。

## 5.4 终端会话与 cwd 持久化

1. `ws` 连接升级时由 `authorizeUpgrade` 校验路径 `/api/terminal/ws`、Host/Origin 白名单与 token；每个 WS 连接按 `sid` 独立 `spawnTerminal` 与维护 `sessions` 集合，天然支持多会话。
2. `pty-service.spawnTerminal` 以当前用户身份启动本机 shell（Windows 优先 PowerShell，回退 cmd；POSIX 优先 `$SHELL`/zsh/bash，回退 sh），初始目录取 `terminal-state` 的持久化 `cwd`。
3. 启动后注入 OSC 7 prompt hook：bash/zsh 用 `PROMPT_COMMAND`/`precmd`，PowerShell 用 `[Console]::Write` 直接写 char 27/7 以避开 ConPTY 转义问题；cmd 无 hook，可手动依赖前端 cwd 展示。
4. 前端 `TerminalPanel` 管理多会话标签与左右分屏，每个 `TerminalSession` 从输出流跨 chunk 解析 OSC 7，上报 `{type:'cwd'}` 持久化并同步工具栏显示；跟随 `themeStore` 切换明暗配色；`ResizeObserver` 触发 `fit()` 与 `{type:'resize'}`。
5. WebSocket 关闭时释放监听器并 `kill()` PTY 进程；折叠面板不关闭 WS，终端在后台保持运行。

## 5.5 多工作区切换

1. `workspace.json` 以 `workspaces` 列表保存多个工作区，`activeWorkspaceId` 指向当前工作区；顶层 `roots/name/activeRootId` 与之同步。
2. 切换/新建/删除工作区时 `syncWatchers(before, after)` 对比根目录集合，停止已移除目录的监听、启动新增目录的监听（含 `.git` 元数据监听），并广播 `workspace-switched`。
3. 前端 `WorkspaceRootsPanel` 提供工作区选择器与新建/重命名/删除；`App.jsx` 收到 `workspace-switched` 后重新加载工作区并 `reconcileAllTabs()` 同步标签，`workspaceStore` 清空树缓存。

## 5.6 HTML / Markdown 分屏预览

1. `editor/preview.js` 的 `previewKind` 识别 `html`/`htm`/`md`/`markdown`；`editorStore.openFile` 打开这类文件（非大文件）时默认将其 key 加入 `previewKeys`，`Ctrl+Shift+V`、工具栏按钮或命令面板均可切换。
2. `PreviewPane` 对 `tab.content` 做 120ms 防抖后调用 `buildPreviewDoc` 生成 `srcDoc`，并随主题与内容变化实时更新；Markdown 先转义再解析标题/强调/代码/列表/引用/表格/链接，`safeUrl` 拦截 `javascript:` 等危险协议，原始 HTML 不解析。
3. 相对图片 `src` 改写为 `/api/fs/image?rootId=...&token=...&path=...`（带本机 token 供沙箱 iframe 加载授权资源）；iframe 使用 `sandbox=""`，禁用脚本、表单与同源访问，HTML 中的 `<script>` 也预先剔除。

# 6. 安全边界

- 后端仅绑定 `127.0.0.1:PORT`，不暴露局域网；`server/auth.js` 的三层防护：Host 白名单（`127.0.0.1`/`localhost`/`[::1]` + PORT，阻断 DNS rebinding）、Origin/CORS 收紧（仅本机开发/生产页面）、随机 token（由 `/api/health` 在本机白名单内下发，前端 `bootstrapAuth` 握手后注入所有 REST/SSE/WS 请求）。
- 终端 WebSocket 复用 `authorizeUpgrade`，校验 Host/Origin/token，与文件 API 共享同机信任边界。
- 所有文件操作基于 `rootId + relPath`，`path-guard.resolveSafe` 先对根目录 `realpath`，再 `path.resolve` 校验字符串不越界，再对目标 `realpath` 校验符号链接不逃逸；新建文件允许目标不存在（`ENOENT`）。
- 只读根目录在 API 与 AI 工具层均拒绝写入、创建、重命名与删除。
- 终端进程以当前用户身份直接 `pty.spawn(shell, args)`，不拼接用户命令字符串，无命令注入面。
- 目录浏览接口 `/api/fs/browse` 仅返回目录列表，不读取文件内容。

# 7. 设计要点总结

| 需求                     | 实现落点                                                                                                              |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------- |
| 多工作目录与工作区       | `workspace.js` 多根/多工作区模型 + `WorkspaceRootsPanel` + `FileTree` 分组 + `syncWatchers`                           |
| 文件树增删改与 Git 状态  | `FileTree.jsx` 工具栏/右键菜单 + `git-service.js` + `git-actions.js` + `GitPanel.jsx` + `watcher.watchGitMeta`        |
| 跨文件搜索替换           | `search-service.js`（fast-glob + 流式读取、上限/中止）+ `SearchPanel.jsx`（AbortController）                          |
| 多标签编辑与右键关闭     | `EditorArea.jsx` + `editorStore.closeTabs`；`editor/diff.js` 最小变更重载                                             |
| 代码格式化               | `src/editor/format.js`（动态加载 Prettier 插件）+ `EditorArea.jsx` 工具栏/`Shift+Alt+F`；`server/format-service.js`   |
| 外部变更与保存冲突       | `watcher.js` + `events.js` + `editorStore` 冲突检测 + `ConflictDialog.jsx` + `atomic-write.js`                        |
| 图片预览                 | `/api/fs/image` 二进制流 + 前端图片 tab                                                                               |
| HTML / Markdown 分屏预览 | `editor/preview.js`（类型识别、转义渲染、安全 URL、srcDoc）+ `PreviewPane.jsx`（`sandbox=""` iframe）+ `Ctrl+Shift+V` |
| AI 流式对话与提案        | `ai/` 模块 + Ollama + `aiStore` + `ProposalDialog.jsx` + `write-source.js`                                            |
| 本地多会话/分屏终端      | `pty-service.js` + `routes/terminal.js` + `TerminalPanel.jsx` + `TerminalSession.jsx` + `terminalSessions.js`         |
| 命令面板与主题切换       | `commands.js` + `CommandPalette.jsx` + `themeStore.js` + `styles.css` CSS 变量                                        |
| 统一通知与结构化日志     | `toastStore.js` + `ToastContainer.jsx` 消费 `workbench:notify`；`api.js` 统一错误出口；`server/logger.js`             |
| 路径安全、只读与鉴权     | `path-guard.js` + `auth.js` + 各服务与路由的统一校验                                                                  |
| 大文件与目录性能         | `editor/large-file.js`（>1MB 只读精简模式、目录 200 条分页）+ `components/git-status-map.js`（Git 状态预聚合）        |
| 单实例与优雅关闭         | `config-dir.js` + `single-instance.js` + `shutdown.js`                                                                |
