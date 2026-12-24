# 类与方法清单

本清单基于当前 `server/` 与 `src/` 目录的全部源码整理，按「模块 → 文件（类/组件）→ 方法与函数」三级组织。
标记说明：`导出` = `export` 对外提供，`内部` = 模块私有，`组件` = React 组件，`Action` = Zustand store 方法，`常量` = 导出常量。

---

## 一、后端入口与配置

### `server/index.js` — 后端入口

装配 Express 应用、注册路由、托管生产静态资源、启动文件监听与终端 WebSocket 服务。无导出函数，顶层依次调用 `register*Routes(app)`、`app.listen(PORT, '127.0.0.1')`、`registerTerminalWs(server)` 与 `watchAll(ws.roots)`。

### `server/config-dir.js` — 用户配置目录与迁移

| 名称                 | 类型 | 说明                                                  |
| -------------------- | ---- | ----------------------------------------------------- |
| `getConfigDir()`     | 导出 | 按平台定位用户配置目录，`WORKBENCH_CONFIG_DIR` 可覆盖 |
| `configFile(name)`   | 导出 | 返回配置目录下文件路径                                |
| `prepareConfigDir()` | 导出 | 创建目录并首次迁移旧 `data/` 中的配置文件             |

### `server/single-instance.js` — 单实例锁

| 名称                    | 类型 | 说明                                                                 |
| ----------------------- | ---- | -------------------------------------------------------------------- |
| `acquireInstanceLock()` | 导出 | 写 `instance.lock`（含 pid），若已有活跃实例则返回 `{ok:false, pid}` |
| `releaseInstanceLock()` | 导出 | 仅删除属于当前进程的锁文件                                           |

### `server/logger.js` — 结构化日志

| 名称                             | 类型 | 说明                                               |
| -------------------------------- | ---- | -------------------------------------------------- |
| `setLogSink(fn)`                 | 导出 | 替换日志输出目标（测试注入）                       |
| `emitLog(level, message, extra)` | 导出 | 输出单行 JSON 日志（含时间戳）                     |
| `requestLogger(req, res, next)`  | 导出 | Express 中间件，记录 method/path/status/durationMs |
| `logAiCall(details)`             | 导出 | 记录 AI 对话模型、耗时、工具轮次与成败             |

### `server/config.js` — 公共配置与常量

集中后端常量与环境变量，避免分散定义。

| 名称                  | 类型 | 说明                                                                             |
| --------------------- | ---- | -------------------------------------------------------------------------------- |
| `PORT`                | 常量 | HTTP 监听端口，默认 `3001`，可由环境变量覆盖                                     |
| `OLLAMA_HOST`         | 常量 | 本机 Ollama 地址，默认 `http://127.0.0.1:11434`，去除末尾斜杠                    |
| `MAX_TOOL_ROUNDS`     | 常量 | AI 工具调用最大轮次，默认 `5`                                                    |
| `TOOL_RESULT_LIMIT`   | 常量 | 单次工具结果/附件预览最大字符数，默认 `20000`                                    |
| `ACTION_RE`           | 常量 | 判定「修改代码」类请求的正则，用于触发强制写工具逻辑                             |
| `GIT_STATUS_CATEGORY` | 常量 | Git porcelain 状态码到 `untracked/added/modified/deleted/renamed/ignored` 的映射 |

### `vite.config.js` — 前端构建与开发代理配置

导出 Vite 配置对象：`plugins: [react()]`、`server.port = 5173`、`server.proxy['/api']` 指向 `http://127.0.0.1:3001`（`changeOrigin: true`、`ws: true` 支持终端 WebSocket 代理）、`build.outDir = 'dist'`。

---

## 二、后端服务层

### `server/workspace.js` — 工作区配置管理

多根目录与多工作区管理，配置持久化到用户配置目录的 `workspace.json`，进程内以 `state` 缓存；顶层 `roots/name` 与激活工作区保持同步，兼容旧单一工作区配置。

| 方法                                                | 类型 | 说明                                                                   |
| --------------------------------------------------- | ---- | ---------------------------------------------------------------------- |
| `normalizeState(raw)`                               | 内部 | 补齐 `workspaces`/`activeWorkspaceId`，同步激活工作区到顶层            |
| `load()` / `save()`                                 | 内部 | 首次从磁盘加载配置；写盘前同步激活工作区并原子写入                     |
| `getWorkspace()`                                    | 导出 | 获取完整工作区对象                                                     |
| `addRoot({path, name, readOnly, includeInAI})`      | 导出 | 校验目录存在且未重复，生成 `root_<hex>` ID，设置默认 `ignore` 并持久化 |
| `updateRoot(id, patch)`                             | 导出 | 合并更新指定根目录属性                                                 |
| `removeRoot(id)`                                    | 导出 | 移除根目录并维护 `activeRootId`                                        |
| `getRoot(id)`                                       | 导出 | 按 ID 获取单个工作目录                                                 |
| `listWorkspaces()`                                  | 导出 | 返回工作区摘要列表 `{id, name, rootCount}`                             |
| `createWorkspace(name)`                             | 导出 | 新建并切换到空工作区                                                   |
| `switchWorkspace(id)`                               | 导出 | 切换激活工作区并同步顶层                                               |
| `renameWorkspace(id, name)` / `deleteWorkspace(id)` | 导出 | 重命名/删除工作区（至少保留一个）                                      |

### `server/path-guard.js` — 路径安全校验

所有文件访问必须经过的护栏，防止相对路径穿越与符号链接逃逸。

| 方法                             | 类型 | 说明                                                                                                                                                           |
| -------------------------------- | ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `resolveSafe(rootPath, relPath)` | 导出 | 先 `realpath` 根目录，再 `path.resolve` 校验字符串不越界，最后 `realpath` 校验目标不通过符号链接逃逸；目标不存在（`ENOENT`）时返回已通过字符串校验的规范化路径 |

### `server/watcher.js` — 文件监听与事件总线

封装 chokidar 多根监听，通过 `EventEmitter` 广播变化。

| 名称                  | 类型 | 说明                                                                                                            |
| --------------------- | ---- | --------------------------------------------------------------------------------------------------------------- |
| `watchers`            | 内部 | `rootId -> chokidar 监听器` 映射，避免重复监听                                                                  |
| `events`              | 导出 | 全局事件总线，SSE 与前端状态订阅依赖它                                                                          |
| `watchRoot(root)`     | 导出 | 监听单个根目录，忽略 `root.ignore` 与 `.wb-tmp-` 临时文件，广播 `file-change`（含 `rootId/event/path/relPath`） |
| `unwatchRoot(rootId)` | 导出 | 关闭并移除监听器                                                                                                |
| `watchAll(roots)`     | 导出 | 批量监听多个工作目录                                                                                            |

### `server/git-service.js` — Git 状态查询

对每个工作目录执行 `git status`，返回相对路径到状态类别的映射。

| 方法                          | 类型 | 说明                                                                                                                                                                                                                                                |
| ----------------------------- | ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `gitStatusForRoot(root)`      | 导出 | 2 秒短时缓存并合并并发请求；先 `rev-parse --is-inside-work-tree` 确认仓库，再以 `-c status.relativePaths=true status --porcelain=v1 -z --untracked-files=all` 解析（去 BOM、按 NUL 分割、消费 R/C 的第二个路径、忽略 `!!`）；异常返回 `{}` 且不缓存 |
| `invalidateGitStatus(rootId)` | 导出 | 使指定工作目录的 Git 状态缓存失效，供 `watcher` 在 `file-change` 时调用                                                                                                                                                                             |

### `server/git-actions.js` — Git 版本控制操作

| 名称                                | 类型 | 说明                                                                      |
| ----------------------------------- | ---- | ------------------------------------------------------------------------- |
| `gitChanges(rootId)`                | 导出 | 解析 porcelain -z，返回 `{staged, unstaged, untracked}`                   |
| `gitDiff(rootId, filePath, staged)` | 导出 | 查看工作区或暂存区 diff，超 200KB 截断                                    |
| `gitStage/gitUnstage/gitRestore`    | 导出 | `add` / `reset HEAD` / `checkout --`，路径经 `resolveSafe` 校验且拒绝只读 |
| `gitCommit(rootId, message)`        | 导出 | 提交暂存区改动                                                            |

### `server/search-service.js` — 跨文件搜索与替换

使用 `fast-glob` 收集候选文件，`createReadStream + readline` 流式逐行扫描，上限 `MAX_FILE_SIZE=5MB`、`MAX_MATCHES=2000`。

| 方法                                                     | 类型 | 说明                                                                                                                                          |
| -------------------------------------------------------- | ---- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `escapeRegExp(str)`                                      | 内部 | 转义正则特殊字符，用于普通文本搜索                                                                                                            |
| `buildMatcher({query, caseSensitive, wholeWord, regex})` | 导出 | 按大小写/全词/正则选项构造匹配正则，非法或空关键词返回 `null`                                                                                 |
| `includePatterns(glob)`                                  | 内部 | 把用户路径筛选规整为 fast-glob include 模式                                                                                                   |
| `collectFiles(roots, glob, isAborted)`                   | 内部 | 复用 `root.ignore` 排除忽略目录，收集候选文件 `{root, relPath}`；带 `MAX_CANDIDATES=20000` 上限与中止检查，返回 `{files, truncated, aborted}` |
| `readText(full)`                                         | 内部 | 读取文本文件，超 5MB 或含 NUL 字节返回 `null`                                                                                                 |
| `matchesInFile(full, matcher, remaining, isAborted)`     | 内部 | 流式逐行扫描单文件，收集 `{line, column, endColumn, text}` 命中，支持中止并释放流                                                             |
| `searchFiles(params, isAborted)`                         | 导出 | 跨文件搜索，返回 `{files, totalMatches, truncated, filesSearched, candidatesTruncated, aborted}`，按文件分组；命中上限 `MAX_MATCHES=2000`     |
| `replaceOne(params)`                                     | 导出 | 按 `line`/`column` 精确定位并替换单条命中，保留 `$1` 捕获组引用                                                                               |
| `replaceAll(params)`                                     | 导出 | 按当前搜索条件替换所有命中，跳过只读根目录，返回 `{filesChanged, replacements}`                                                               |

### `server/fs-service.js` — 文件服务聚合出口

保持旧导入路径不变，重新导出 `fs/files.js` 与 `fs/browse.js`：`FileConflictError`、`listDir`、`readFile`、`readFileSlice`、`resolveFilePath`、`writeFile`、`deleteFile`、`createDir`、`renamePath`、`deletePath`、`browseDir`。

### `server/fs/files.js` — 安全文件读写服务

所有操作先经 `path-guard` 校验，写盘采用原子替换与乐观并发校验。

**类**

| 类                  | 说明                                                                                     |
| ------------------- | ---------------------------------------------------------------------------------------- |
| `FileConflictError` | 继承 `Error`，`code='FILE_CONFLICT'`，携带 `diskContent`，表示保存时磁盘内容已被外部修改 |

**内部函数**

| 方法                             | 类型 | 说明                                                                                                 |
| -------------------------------- | ---- | ---------------------------------------------------------------------------------------------------- |
| `atomicWriteFile(file, content)` | 内部 | 同目录临时文件（`.wb-tmp-`）→ `writeFile` → `fsync` → `rename` → 尽力 `fsync` 目录；失败清理临时文件 |

**导出方法**

| 方法                                                   | 类型 | 说明                                                                                                                             |
| ------------------------------------------------------ | ---- | -------------------------------------------------------------------------------------------------------------------------------- |
| `resolveFilePath(rootId, relPath)`                     | 导出 | 解析工作目录下文件的规范化绝对路径，供图片流与路径复制使用                                                                       |
| `listDir(rootId, relPath='')`                          | 导出 | 列出目录条目并按 `root.ignore` 过滤，目录在前、文件在后，按名称排序                                                              |
| `readFile(rootId, relPath)`                            | 导出 | 读取文本文件全文，超过 5MB 抛错                                                                                                  |
| `readFileSlice(rootId, relPath, offset=0, limit=4000)` | 导出 | 分段读取，返回 `{content, offset, nextOffset, total, hasMore}`                                                                   |
| `writeFile(rootId, relPath, content, expectedContent)` | 导出 | 创建/覆盖文件（原子写盘），自动创建父目录；传入 `expectedContent` 时做乐观并发校验，不符抛 `FileConflictError`；只读目录拒绝写入 |
| `deleteFile(rootId, relPath)`                          | 导出 | 删除单个文件（不能删目录），只读目录拒绝                                                                                         |
| `createDir(rootId, relPath)`                           | 导出 | 创建目录（含多级父目录），校验父目录真实路径防符号链接逃逸                                                                       |
| `renamePath(rootId, relPath, newRelPath)`              | 导出 | 重命名/移动文件或目录，禁止移入自身或目标越界，只读目录拒绝                                                                      |
| `deletePath(rootId, relPath)`                          | 导出 | 删除文件或递归删除目录，禁止删除根目录本身，只读目录拒绝                                                                         |

### `server/fs/browse.js` — 目录浏览服务

供「添加工作目录」弹窗使用。

| 方法                 | 类型 | 说明                                                          |
| -------------------- | ---- | ------------------------------------------------------------- |
| `listDrives()`       | 内部 | Windows 下探测 A-Z 盘符，其他平台返回根目录                   |
| `browseDir(dirPath)` | 导出 | 返回 `{path, dirs, parent, drives, isRoot}`，仅列目录不读文件 |

### `server/terminal-service.js` — 系统终端打开服务

按平台以 `spawn` 传参方式启动系统终端并定位到指定目录，避免命令注入。

| 方法                               | 类型 | 说明                                                                                                                            |
| ---------------------------------- | ---- | ------------------------------------------------------------------------------------------------------------------------------- |
| `buildCandidates(full)`            | 内部 | 构造候选终端命令：Windows `wt.exe` → `cmd start`，macOS `open -a Terminal`，Linux `gnome-terminal/xfce4-terminal/konsole/xterm` |
| `openTerminal(rootId, relPath='')` | 导出 | 依次尝试候选命令，`detached + unref` 启动后返回，不等待终端窗口关闭                                                             |

### `server/terminal-state.js` — 终端状态持久化

持久化 `cwd` 与终端尺寸到用户配置目录的 `terminal.json`，写队列串行化避免并发 patch 覆盖。

| 方法                       | 类型 | 说明                                                        |
| -------------------------- | ---- | ----------------------------------------------------------- |
| `load()`                   | 内部 | 首次从磁盘加载状态，失败初始化 `{cwd:'', cols:80, rows:24}` |
| `getTerminalState()`       | 导出 | 返回当前状态副本                                            |
| `saveTerminalState(patch)` | 导出 | 通过 `writeQueue` 串行合并写入并返回新状态                  |

### `server/pty-service.js` — 本地 PTY 会话服务

以当前进程用户身份 `node-pty.spawn` 本机 shell，不拼接用户命令。

| 方法                               | 类型 | 说明                                                                                                                                |
| ---------------------------------- | ---- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `shellLaunch()`                    | 内部 | 选择默认 shell 与参数：Windows 优先 `powershell.exe -NoLogo`（回退 `cmd.exe`），POSIX 优先 `$SHELL`/zsh/bash `-l`（回退 `/bin/sh`） |
| `cwdHook(shellPath)`               | 导出 | 构造 OSC 7 prompt hook：bash `PROMPT_COMMAND`、zsh `precmd`、PowerShell `[Console]::Write` 直接写 char 27/7（规避 ConPTY 转义问题） |
| `pathBasename(p)`                  | 内部 | 提取可执行文件名                                                                                                                    |
| `isDir(dir)`                       | 内部 | 判断路径是否存在且为目录                                                                                                            |
| `initialCwd()`                     | 内部 | 依次尝试持久化 `cwd`、第一个授权工作目录、用户主目录                                                                                |
| `spawnTerminal({cols, rows, cwd})` | 导出 | 启动 PTY，设置 `TERM=xterm-256color`/`COLORTERM=truecolor`，返回 `{proc, cwd, hook}`                                                |

---

## 三、AI 模块（`server/ai/`）

### `server/ai/index.js` — AI 聚合出口

重新导出 `chatStream` 与 `listModels`。

### `server/ai/chat.js` — 对话编排

授权校验、上下文拼装、多轮工具调用与三类兜底逻辑。

| 方法                                          | 类型 | 说明                                                                                                                                             |
| --------------------------------------------- | ---- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `authorizedRoots(context)`                    | 内部 | 根据前端 `includeInAI` 请求从服务端 `workspace` 重新读取真实授权列表                                                                             |
| `chatStream({messages, context, model}, res)` | 导出 | 处理 `/api/ai/chat`：选模型 → 注入附件预览与系统提示 → 多轮工具调用循环；兜底包括「代码块自动落盘」「强制写工具」「只读不写提示」，最终 SSE 输出 |

### `server/ai/ollama.js` — Ollama 通信层

负责模型列表查询与流式响应转发。

| 方法                                               | 类型 | 说明                                                                                                                                                                              |
| -------------------------------------------------- | ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `createSender(res)`                                | 导出 | 初始化 SSE 响应并返回 `(event, data) => void` 发送函数                                                                                                                            |
| `listModels()`                                     | 导出 | 调用 `/api/tags` 获取已拉取模型，失败返回空列表与错误信息                                                                                                                         |
| `streamOnce(conversation, model, send, isAborted)` | 导出 | 以 `stream:true` + `tools:TOOLS` 调用 `/api/chat`，实时转发 `thinking`/`token`，解析原生 `tool_calls` 或文本工具调用，返回 `{content, toolCalls}`；支持中止与超时（`AbortError`） |

### `server/ai/prompts.js` — 提示词构建

| 方法                                  | 类型 | 说明                                                         |
| ------------------------------------- | ---- | ------------------------------------------------------------ |
| `buildSystemPrompt(context, roots)`   | 导出 | 拼装授权根目录、当前打开文件、附件目标与操作规则到系统提示词 |
| `buildAttachmentNote(context, roots)` | 导出 | 读取前 1500 字符构建附件预览，追加到最后一轮用户消息         |

### `server/ai/parsers.js` — 模型输出解析

| 方法                          | 类型 | 说明                                                   |
| ----------------------------- | ---- | ------------------------------------------------------ |
| `parseArgs(value)`            | 导出 | 将字符串 JSON 或对象统一解析为参数对象                 |
| `extractJsonObjects(text)`    | 内部 | 扫描文本顶层花括号对象，正确处理字符串与转义           |
| `parseLooseToolObject(raw)`   | 内部 | 标准 JSON 失败时用正则宽松提取工具字段，兼容未转义换行 |
| `parseTextToolCalls(content)` | 导出 | 从纯文本中提取已知工具调用，作为原生 `tool_calls` 兜底 |
| `extractCodeBlock(text)`      | 导出 | 提取输出中最大的代码块，供代码块兜底落盘               |

### `server/ai/tools.js` — 工具定义与执行

| 名称                                        | 类型 | 说明                                                                                                                  |
| ------------------------------------------- | ---- | --------------------------------------------------------------------------------------------------------------------- |
| `TOOLS`                                     | 常量 | 暴露给 Ollama 的函数签名（`list_dir`/`read_file`/`write_file`/`patch_file`/`delete_file`）                            |
| `actionLabel(name, args)`                   | 导出 | 生成工具调用的中文简短说明                                                                                            |
| `resolveTarget(args, roots, attachedFiles)` | 导出 | 根据附件与授权根目录推断省略的 `rootId`/`path`                                                                        |
| `executeTool(name, args, roots, context)`   | 导出 | 执行工具调用并返回 `{ok, ...}`；写操作（`write_file`/`patch_file`/`delete_file`）先生成带分块 diff 的提案，不直接落盘 |

### `server/ai/diff.js` — 行级 diff 分块与部分应用

| 名称                                     | 类型 | 说明                                             |
| ---------------------------------------- | ---- | ------------------------------------------------ |
| `computeDiffHunks(before, after, ctx=3)` | 导出 | LCS 行级编辑序列按上下文分组为可逐块选择的 hunks |
| `applySelectedHunks(before, hunks, ids)` | 导出 | 从后往前仅应用选中分块，合成新文件内容           |
| `buildDiff(before, after)`               | 导出 | 生成最多 60 行的文本 diff 摘要                   |

### `server/ai/proposals.js` — 待确认写盘提案

| 名称                                        | 类型 | 说明                                                                       |
| ------------------------------------------- | ---- | -------------------------------------------------------------------------- |
| `createProposal({...})`                     | 导出 | 创建含 `hunks`/`before`/`diff` 的提案，TTL 10 分钟                         |
| `approveProposal(id, context, selectedIds)` | 导出 | 写盘前重新比对磁盘内容防止覆盖人工改动，仅应用选中的 hunks，否则执行原工具 |
| `discardProposal(id)`                       | 导出 | 丢弃提案                                                                   |

---

## 四、后端路由层（`server/routes/`）

各模块统一导出 `register*Routes(app)` 或 `registerTerminalWs(server)` 完成挂载。

| 文件           | 导出方法                       | 注册接口                                                                                          |
| -------------- | ------------------------------ | ------------------------------------------------------------------------------------------------- |
| `health.js`    | `registerHealthRoutes(app)`    | `GET /api/health`                                                                                 |
| `git.js`       | `registerGitRoutes(app)`       | `GET /api/git/status`、`GET /api/git/changes`、`GET /api/git/diff`、`POST /api/git/stage          | unstage | restore | commit` |
| `workspace.js` | `registerWorkspaceRoutes(app)` | `GET /api/workspace`、`POST/PATCH/DELETE /api/workspace/roots[/:id]`、`POST /api/workspace/switch | create  | rename  | delete` |
| `fs.js`        | `registerFsRoutes(app)`        | `GET /api/fs/browse                                                                               | tree    | file    | image   | absolute`、`PUT/DELETE /api/fs/file`、`POST /api/fs/dir | rename | open-terminal`、`DELETE /api/fs/path` |
| `search.js`    | `registerSearchRoutes(app)`    | `POST /api/fs/search`、`POST /api/fs/replace`                                                     |
| `events.js`    | `registerEventRoutes(app)`     | `GET /api/events`（SSE，关闭时解绑监听）                                                          |
| `ai.js`        | `registerAiRoutes(app)`        | `GET /api/ai/models`、`POST /api/ai/chat`                                                         |
| `terminal.js`  | `registerTerminalWs(server)`   | `WS /api/terminal/ws`（含内部辅助 `isLocalAddress`、`isLocalOrigin`、`send`）                     |

---

## 五、前端入口与工具

### `src/main.jsx` — 应用入口

挂载 `<App />` 到 `#root`，导入 `styles.css`。

### `src/App.jsx` — 根组件与布局

垂直 `PanelGroup` 嵌套水平三栏 + 底部终端面板，订阅 SSE 事件并注册全局快捷键。

| 方法               | 类型 | 说明                                                                                                                              |
| ------------------ | ---- | --------------------------------------------------------------------------------------------------------------------------------- |
| `App()`            | 组件 | 顶层布局；`useEffect` 加载工作区、补检标签、订阅 `root-added`/`root-removed`/`file-change` 并注册 `Ctrl+B`/`Ctrl+Alt+B`/`Ctrl+\`` |
| `toggleLeft()`     | 内部 | 折叠/展开左侧面板                                                                                                                 |
| `toggleRight()`    | 内部 | 折叠/展开右侧面板                                                                                                                 |
| `toggleTerminal()` | 内部 | 折叠/展开底部终端面板                                                                                                             |

### `src/api.js` — HTTP/SSE/流式请求封装

失败时在 `Error` 上附加 `status` 与 `data`（响应体）。

| 方法                          | 类型 | 说明                                                                                                     |
| ----------------------------- | ---- | -------------------------------------------------------------------------------------------------------- |
| `request(url, options)`       | 内部 | 统一 `fetch` 封装与错误处理                                                                              |
| `apiGet(url)`                 | 导出 | GET 请求                                                                                                 |
| `apiPost(url, body, signal)`  | 导出 | POST JSON 请求，支持传入 `AbortSignal` 取消请求；错误经统一出口推送通知，支持 `{silent}` 抑制            |
| `apiPut(url, body)`           | 导出 | PUT JSON 请求                                                                                            |
| `apiPatch(url, body)`         | 导出 | PATCH JSON 请求                                                                                          |
| `apiDelete(url, body?)`       | 导出 | DELETE 请求                                                                                              |
| `subscribeEvents(handlers)`   | 导出 | 建立 `/api/events` EventSource 并按事件名分发                                                            |
| `streamChat(body, callbacks)` | 导出 | 消费 `/api/ai/chat` SSE 流并回调 `onToken/onToolCall/onToolResult/onDone/onError/onAbort`，支持 `signal` |

### `src/editor/setup.js` — CodeMirror 6 工厂

| 方法                                                                      | 类型 | 说明                                                                                                                   |
| ------------------------------------------------------------------------- | ---- | ---------------------------------------------------------------------------------------------------------------------- |
| `getLangExt(language)`                                                    | 内部 | 按语言返回对应 CodeMirror 语言扩展                                                                                     |
| `createEditor(container, {content, language, onChange, large, readOnly})` | 导出 | 创建 `EditorView`，通过 `updateListener` 把文档变化回调给调用方；`large=true` 时跳过 `basicSetup` 与语言解析并支持只读 |

### `src/editor/large-file.js` — 大文件与目录分页工具

| 名称                             | 类型 | 说明                                |
| -------------------------------- | ---- | ----------------------------------- |
| `LARGE_FILE_THRESHOLD`           | 常量 | 大文件阈值，1MB                     |
| `FILE_TREE_PAGE_SIZE`            | 常量 | 目录单次渲染条目数，200             |
| `isLargeContent(content)`        | 导出 | 判断内容是否超过大文件阈值          |
| `pageItems(items, visibleCount)` | 导出 | 返回当前页条目 `{shown, remaining}` |

---

## 六、前端状态管理（`src/store/`）

### `src/store/workspaceStore.js` — 工作区状态

状态：`roots`、`activeRootId`、`treeCache`、`treeVersion`、`loaded`。

| 方法                                 | 类型   | 说明                                                  |
| ------------------------------------ | ------ | ----------------------------------------------------- |
| `load()`                             | Action | 拉取 `/workspace` 初始化 roots                        |
| `addRoot(payload)`                   | Action | 添加工作目录并维护 `activeRootId`                     |
| `updateRoot(id, patch)`              | Action | 更新指定根目录属性                                    |
| `removeRoot(id)`                     | Action | 移除根目录并维护 `activeRootId`                       |
| `loadDir(rootId, relPath)`           | Action | 加载并缓存目录列表                                    |
| `getDir(rootId, relPath)`            | Action | 读取缓存的目录列表                                    |
| `invalidateTree(rootId, relPath='')` | Action | 清除指定目录及子目录缓存并递增 `treeVersion` 触发重载 |

### `src/store/editorStore.js` — 编辑器标签与冲突状态

状态：`tabs`、`activeKey`、`pendingJump`；模块级 `pendingSaves`、`inflightChecks`、`saveTimer`。

| 方法                                                    | 类型   | 说明                                                                            |
| ------------------------------------------------------- | ------ | ------------------------------------------------------------------------------- |
| `loadEditor()`                                          | 内部   | 从 localStorage 恢复标签并补齐 `diskContent`/`reloadVersion` 字段               |
| `isImage(name)`                                         | 内部   | 按扩展名判断是否为图片                                                          |
| `detectLang(name)`                                      | 内部   | 按扩展名推断 CodeMirror 语言                                                    |
| `saveEditor()`                                          | 内部   | 防抖持久化标签（剔除 `conflict` 字段）                                          |
| `openFile(rootId, relPath, line)`                       | Action | 打开或激活标签，图片不请求文本内容，支持 `pendingJump` 行跳转                   |
| `setActive(key)`                                        | Action | 设置激活标签                                                                    |
| `updateContent(key, content)`                           | Action | 更新内容并标脏                                                                  |
| `save(key, {force})`                                    | Action | 保存文件；默认带 `expectedContent` 做并发校验，409 时记录冲突，`force` 强制覆盖 |
| `markConflict(key, diskContent, deleted)`               | Action | 标记标签存在外部修改冲突                                                        |
| `reloadFromDisk(key, diskContent)`                      | Action | 用磁盘内容重载标签并递增 `reloadVersion`                                        |
| `handleExternalChange(rootId, relPath)`                 | Action | 处理 `file-change`：区分自身保存、自动重载与标记冲突                            |
| `reconcileAllTabs()`                                    | Action | 启动时对恢复的标签逐一做磁盘同步检查                                            |
| `resolveConflict(key, choice)`                          | Action | 解决冲突（`keep-local` 覆盖磁盘 / `use-disk` 放弃本地）                         |
| `close(key)`                                            | Action | 关闭单个标签（复用 `closeTabs`）                                                |
| `closeTabs(keys)`                                       | Action | 批量关闭并维护 `activeKey`（优先切到右侧最近标签）                              |
| `closeByPath(rootId, relPath)`                          | Action | 按路径关闭标签及其子路径标签（删除时调用）                                      |
| `renameByPath(rootId, oldRelPath, newRelPath, newName)` | Action | 重命名时同步已打开标签的 key/path/name                                          |

### `src/store/toastStore.js` — 统一通知中心

| 名称                    | 类型   | 说明                                                                           |
| ----------------------- | ------ | ------------------------------------------------------------------------------ |
| `useToastStore`         | Action | `push(type, message)` / `dismiss(id)` / `clear()`，最多保留 5 条、4 秒自动消失 |
| `notify(type, message)` | 导出   | 供非 React 模块派发 `workbench:notify` 事件                                    |
| `initToastBridge()`     | 导出   | 监听 `workbench:notify` 并写入 toastStore，幂等安装                            |

### `src/store/themeStore.js` — 主题偏好

`getInitialTheme()` 从 localStorage 读取（默认 `dark`），`setTheme()`/`toggle()` 持久化并同步 `document.documentElement.dataset.theme` 与 `workbench:theme-change` 事件；`src/styles.css` 以 CSS 变量定义深浅两套配色，CodeMirror 与 xterm 按主题同步。

### `src/store/aiStore.js` — AI 对话状态

状态：`messages`、`streaming`、`status`、`models`、`model`、`modelsError`、`loadingModels`、`panelTab`、`attachedFiles`。

| 方法                      | 类型   | 说明                                                                                       |
| ------------------------- | ------ | ------------------------------------------------------------------------------------------ |
| `loadMessages()`          | 内部   | 从 localStorage 恢复对话历史                                                               |
| `saveMessages()`          | 内部   | 防抖持久化对话历史                                                                         |
| `setPanelTab(panelTab)`   | Action | 切换「AI 对话 / 工作目录」标签                                                             |
| `attachFile(file)`        | Action | 添加附件文件（按 key 去重）                                                                |
| `removeAttachedFile(key)` | Action | 移除单个附件                                                                               |
| `clearAttachedFiles()`    | Action | 清空附件                                                                                   |
| `clearMessages()`         | Action | 清空对话历史并移除本地存储                                                                 |
| `loadModels()`            | Action | 加载 Ollama 模型列表并恢复选中模型                                                         |
| `setModel(name)`          | Action | 设置并持久化选中模型                                                                       |
| `send(content, context)`  | Action | 发送消息并通过 `streamChat` 处理思考/回答/工具/错误事件，以 `AbortController` 管理当前请求 |
| `stop()`                  | Action | 中止当前生成与工具循环，复位 `streaming` 并提示「已停止生成」                              |

---

## 七、前端组件（`src/components/`）

### `LeftPanel.jsx` — 左侧标签容器

`LeftPanel()`：在「项目」与「搜索」间切换，支持 `Ctrl+Shift+F` 直接切到搜索。

### `FileTree.jsx` — 多根目录文件树

包含 Git 状态着色、工具栏（新建/刷新）与右键菜单（新建、重命名、删除、复制相对/绝对路径、在终端中打开）。

| 方法/组件                                                        | 类型 | 说明                                                                                    |
| ---------------------------------------------------------------- | ---- | --------------------------------------------------------------------------------------- |
| `buildDirStatus(statuses)`（`src/components/git-status-map.js`） | 导出 | 一次性向上聚合各级祖先目录的 Git 状态，按优先级取最高，避免逐个目录全量扫描             |
| `DirChildren` 分页                                               | 组件 | 单目录按 `FILE_TREE_PAGE_SIZE=200` 分批渲染，提供「显示更多」按钮                       |
| `joinRel(dir, name)`                                             | 内部 | 拼接相对路径                                                                            |
| `dirOf(relPath)`                                                 | 内部 | 取父目录相对路径                                                                        |
| `copyText(text)`                                                 | 内部 | 写入剪贴板（含 `execCommand` 回退）                                                     |
| `menuItemsFor(target)`                                           | 内部 | 按目标类型与只读属性生成右键菜单项                                                      |
| `FileTree()`                                                     | 组件 | 订阅 `file-change` 刷新 Git 状态与目录缓存，管理菜单/弹窗/提示状态与 `actions` 操作集合 |
| `RootNode(...)`                                                  | 组件 | 根节点行与展开控制                                                                      |
| `DirChildren(...)`                                               | 组件 | 按 `treeCache` 与 `treeVersion` 懒加载并渲染目录子项                                    |
| `TreeNode(...)`                                                  | 组件 | 文件/目录行，处理单击打开、双击附加 AI、右键菜单与 Git 标记                             |

### `GitPanel.jsx` — Git 变更与提交面板

`GitPanel()`：按根目录展示已暂存/未暂存/未跟踪变更，点击文件查看 diff，支持暂存、取消暂存、丢弃改动与提交，操作后刷新目录树与 Git 状态着色。

### `SearchPanel.jsx` — 全局搜索与替换

| 方法/组件                       | 类型 | 说明                                                                    |
| ------------------------------- | ---- | ----------------------------------------------------------------------- |
| `SearchPanel()`                 | 组件 | 搜索框、`Aa`/`ab`/`.*` 选项、路径筛选、替换行、按文件分组折叠与命中高亮 |
| `buildParams()`                 | 内部 | 组装通用搜索参数                                                        |
| `doSearch()`                    | 内部 | 调用 `/fs/search`（防抖 250ms）                                         |
| `openMatch(file, match)`        | 内部 | 打开文件并跳到命中行                                                    |
| `handleReplaceOne(file, match)` | 内部 | 替换单条命中后重新搜索                                                  |
| `handleReplaceAll()`            | 内部 | 全部替换后重新搜索                                                      |
| `HighlightedLine({match})`      | 组件 | 渲染命中行并高亮 `<mark>` 片段                                          |

### `EditorArea.jsx` — 编辑器与标签栏

| 方法/组件                             | 类型 | 说明                                                                            |
| ------------------------------------- | ---- | ------------------------------------------------------------------------------- |
| `EditorArea()`                        | 组件 | 标签栏（含右键菜单）、文本/图片编辑器切换、`ConflictDialog` 挂载                |
| `runMenuAction(action)`               | 内部 | 执行「关闭/关闭所有/关闭其他/关闭左侧/关闭右侧」                                |
| `ImageViewer({tab})`                  | 组件 | 图片二进制流预览，带版本号防缓存                                                |
| `CodeEditor({tab, onChange, onSave})` | 组件 | CodeMirror 6 容器，处理 `Ctrl+S`、外部文档同步（不标脏）与 `pendingJump` 行跳转 |

### `ConflictDialog.jsx` — 保存冲突弹窗与差异视图

| 方法/组件                          | 类型 | 说明                                                          |
| ---------------------------------- | ---- | ------------------------------------------------------------- |
| `lineDiff(localText, diskText)`    | 内部 | 基于 LCS 计算行级差异，超大文件退化为整体替换展示             |
| `collapseContext(rows, context=3)` | 内部 | 折叠连续未变更行，仅保留变更上下文                            |
| `ConflictDialog()`                 | 组件 | 展示「覆盖磁盘 / 放弃本地 / 查看差异」三种处理方式及行级 diff |

### `ProposalDialog.jsx` — AI 写盘提案分块确认

`ProposalDialog({proposals, onApprove, onDiscard})`：逐块渲染 `hunks` 的增删行与统计，支持逐块勾选、全选/全不选，仅把选中分块 ID 传给 `approveProposal`。

### `commands.js` / `CommandPalette.jsx` — 命令面板与快捷键帮助

`SHORTCUTS` 集中列出实际快捷键；`buildCommands(actions)` 汇总可执行命令（含工作区切换）；`filterCommands` 支持子串/子序列模糊匹配；`CommandPalette` 支持 ↑↓/Enter/Esc 与快捷键帮助视图。

### `AIPanel.jsx` — AI 对话面板

| 方法/组件           | 类型 | 说明                                                                                   |
| ------------------- | ---- | -------------------------------------------------------------------------------------- |
| `formatSize(bytes)` | 内部 | 格式化模型体积（MB/GB）                                                                |
| `AIPanel()`         | 组件 | 「AI 对话 / 工作目录」切换、对话消息流、模型选择器、附件区与上下文组装（`handleSend`） |

### `WorkspaceRootsPanel.jsx` — 工作目录管理面板

| 方法/组件                    | 类型 | 说明                                                           |
| ---------------------------- | ---- | -------------------------------------------------------------- |
| `joinBrowsePath(base, name)` | 内部 | 兼容 Windows 盘符与 POSIX 的路径拼接                           |
| `WorkspaceRootsPanel()`      | 组件 | 浏览选择并添加工作目录，配置 `AI 上下文`/`只读` 开关，移除目录 |
| `handleBrowse(path)`         | 内部 | 调用 `/fs/browse` 浏览目录                                     |
| `handleConfirmAdd()`         | 内部 | 确认添加当前浏览目录                                           |
| `openAdd()`                  | 内部 | 打开添加表单并初始化浏览路径                                   |

### `ToastContainer.jsx` — 通知展示容器

`ToastContainer()`：渲染 `toastStore` 中的通知，按 `info/error/warning/success` 着色，点击可关闭。

### `TerminalSession.jsx` — 单个终端会话

| 方法/组件                                                | 类型 | 说明                                                                                                                                |
| -------------------------------------------------------- | ---- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `decodeOsc7Path(raw)` / `extractCwd(data, carry)`        | 内部 | 将 OSC 7 file URI 还原为本地路径并跨 chunk 解析，返回 `{cwd, carry}`                                                                |
| `TerminalSession({sessionId, visible, restartKey, ...})` | 组件 | 创建独立 xterm.js（Fit/WebGL/WebLinks、CJK 等宽字体、深色主题），连接 `/api/terminal/ws?sid=...`，转发输入/尺寸/cwd；折叠时保持连接 |

### `terminalSessions.js` — 会话列表状态转换

`addSession` / `removeSession` / `ensureSplit`：纯函数维护会话 ID 递增、关闭时激活切换与分屏引用清理。

### `TerminalPanel.jsx` — 底部多会话/分屏终端面板

`TerminalPanel({collapsed, onToggle})`：管理多个 `TerminalSession` 标签（新建/切换/关闭）与左右分屏，提供重启/清屏/收起按钮。

---

## 八、汇总统计

| 分类           | 文件数 | 说明                                                                       |
| -------------- | ------ | -------------------------------------------------------------------------- |
| 后端入口与配置 | 2      | `index.js`、`config.js`                                                    |
| 构建配置       | 1      | `vite.config.js`                                                           |
| 后端服务层     | 11     | 工作区、路径护栏、监听、Git、搜索、文件服务、终端等                        |
| AI 模块        | 6      | 编排、通信、提示词、解析、工具、聚合出口                                   |
| 后端路由       | 8      | REST、SSE、WebSocket                                                       |
| 前端入口与工具 | 5      | `main.jsx`、`App.jsx`、`api.js`、`editor/setup.js`、`editor/large-file.js` |
| 前端状态管理   | 3      | `workspaceStore`、`editorStore`、`aiStore`                                 |
| 前端组件       | 8      | 左侧、搜索、编辑、冲突、AI、工作目录、终端等（含 `git-status-map.js`）     |

合计 45 个 JS/JSX 源文件。类中仅自定义错误类 `FileConflictError`；其余以模块函数、React 函数组件与 Zustand store action 形式组织。
