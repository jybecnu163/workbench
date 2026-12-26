# 类与方法清单

本清单基于当前 `server/` 与 `src/` 目录的全部源码整理，按「模块 → 文件（类/组件）→ 方法与函数」三级组织。
标记说明：`导出` = `export` 对外提供，`内部` = 模块私有，`组件` = React 组件，`Action` = Zustand store 方法，`常量` = 导出常量。

---

## 一、后端入口与配置

### `server/index.js` — 后端入口

装配 Express 应用、注册路由、托管生产静态资源、启动文件监听与终端 WebSocket 服务。无导出函数，顶层依次调用 `requestLogger`、`authMiddleware`、`express.json({limit:'10mb'})`、`register*Routes(app)`、`prepareConfigDir()`、`acquireInstanceLock()`、`initAuth()`、`app.listen(PORT,'127.0.0.1')`、`watchAll(ws.roots)`、`registerTerminalWs(server)`、`installShutdownHandlers()`，并注册 HTTP server 关闭清理。

### `server/auth.js` — 本机鉴权与 Host/CORS 防护

三层防护：Host 白名单（阻断 DNS rebinding）+ Origin/CORS 收紧 + 随机 token。

| 名称                                          | 类型 | 说明                                                                               |
| --------------------------------------------- | ---- | ---------------------------------------------------------------------------------- |
| `initAuth()`                                  | 导出 | 生成/读取持久化随机 token（`auth-token`，`0o600`）                                 |
| `getToken()`                                  | 导出 | 返回当前 token，供 `/api/health` 下发                                              |
| `allowedHost(host)` / `allowedOrigin(origin)` | 内部 | 校验 Host 与 Origin 白名单                                                         |
| `authMiddleware(req, res, next)`              | 导出 | Express 中间件：校验 Host/Origin、设置精确 CORS 头、校验 token；`/api/health` 例外 |
| `authorizeUpgrade(req, socket)`               | 导出 | WebSocket 升级校验（Host/Origin/token），供终端路由复用                            |

### `server/shutdown.js` — 优雅关闭

| 名称                             | 类型 | 说明                                             |
| -------------------------------- | ---- | ------------------------------------------------ |
| `registerCleanup(fn)`            | 导出 | 注册清理函数（可异步），返回取消注册方法         |
| `runCleanups()`                  | 导出 | 倒序执行所有清理函数，原子取出清空，忽略单个异常 |
| `installShutdownHandlers(exit?)` | 导出 | 安装 SIGINT/SIGTERM 处理器（幂等，入口显式调用） |

### `server/atomic-write.js` — 原子写盘

| 名称                             | 类型 | 说明                                                                          |
| -------------------------------- | ---- | ----------------------------------------------------------------------------- |
| `atomicWriteFile(file, content)` | 导出 | 同目录 `.wb-tmp-` 临时文件 → `fsync` → `rename` → 尽力 `fsync` 目录；失败清理 |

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

| 名称                    | 类型 | 说明                                                                             |
| ----------------------- | ---- | -------------------------------------------------------------------------------- |
| `PORT`                  | 常量 | HTTP 监听端口，默认 `3001`，可由环境变量覆盖                                     |
| `OLLAMA_HOST`           | 常量 | 本机 Ollama 地址，默认 `http://127.0.0.1:11434`，去除末尾斜杠                    |
| `MAX_TOOL_ROUNDS`       | 常量 | AI 工具调用最大轮次，默认 `5`                                                    |
| `OLLAMA_TIMEOUT_MS`     | 常量 | Ollama 单次请求超时，默认 `120000`，可由环境变量覆盖                             |
| `TOOL_RESULT_LIMIT`     | 常量 | 单次工具结果/附件预览最大字符数，默认 `20000`                                    |
| `ACTION_RE`             | 常量 | 判定「修改代码」类请求的正则，用于触发强制写工具逻辑                             |
| `AI_CODEBLOCK_FALLBACK` | 常量 | 是否启用代码块兜底落盘，环境变量 `AI_CODEBLOCK_FALLBACK=1` 开启                  |
| `GIT_STATUS_CATEGORY`   | 常量 | Git porcelain 状态码到 `untracked/added/modified/deleted/renamed/ignored` 的映射 |

### `server/format-service.js` — 服务端格式化

| 名称                                    | 类型 | 说明                                                                                           |
| --------------------------------------- | ---- | ---------------------------------------------------------------------------------------------- |
| `formatFile(content, language, indent)` | 导出 | 使用 Prettier 格式化（json/javascript/css/markdown/html/xml，XML 加载 `@prettier/plugin-xml`） |

### `vite.config.js` — 前端构建与开发代理配置

导出 Vite 配置对象：`plugins: [react()]`、`server.port = 5173`、`server.proxy['/api']` 指向 `http://127.0.0.1:3001`（`changeOrigin: true`、`ws: true` 支持终端 WebSocket 代理）、`build.outDir = 'dist'`。

---

## 二、后端服务层

### `server/workspace.js` — 工作区配置管理

多根目录与多工作区管理，配置持久化到用户配置目录的 `workspace.json`，进程内以 `state` 缓存；顶层 `roots/name` 与激活工作区保持同步，兼容旧单一工作区配置。

| 方法                                                | 类型 | 说明                                                                   |
| --------------------------------------------------- | ---- | ---------------------------------------------------------------------- |
| `normalizeState(raw)`                               | 内部 | 补齐 `workspaces`/`activeWorkspaceId`，同步激活工作区到顶层            |
| `syncActiveToWorkspace()` / `save()`                | 内部 | 写盘前同步激活工作区并原子写入                                         |
| `load()`                                            | 内部 | 首次从磁盘加载配置，失败时初始化默认工作区                             |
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

| 方法                             | 类型 | 说明                                                                                                                                                           |
| -------------------------------- | ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `resolveSafe(rootPath, relPath)` | 导出 | 先 `realpath` 根目录，再 `path.resolve` 校验字符串不越界，最后 `realpath` 校验目标不通过符号链接逃逸；目标不存在（`ENOENT`）时返回已通过字符串校验的规范化路径 |

### `server/watcher.js` — 文件监听、Git 元数据监听与事件总线

封装 chokidar 多根监听与 `.git` 元数据监听，通过 `EventEmitter` 广播变化。

| 名称                             | 类型 | 说明                                                                                                                             |
| -------------------------------- | ---- | -------------------------------------------------------------------------------------------------------------------------------- |
| `watchers` / `gitWatchers`       | 内部 | `rootId -> chokidar 监听器` / `rootId -> stop 函数` 映射，避免重复监听                                                           |
| `events`                         | 导出 | 全局事件总线，SSE 与前端状态订阅依赖它                                                                                           |
| `isGitMetaPath(gitDir, file)`    | 导出 | 判断路径是否为 Git 索引/引用相关文件（`index`/`HEAD`/`packed-refs`/`MERGE_HEAD`/`REBASE_HEAD`/`ORIG_HEAD`/`FETCH_HEAD`/`refs*`） |
| `isIgnoredGitPath(gitDir, file)` | 导出 | chokidar `ignored` 判断：放行根目录与 `refs` 目录以保证递归，忽略 `objects`/`logs`/`hooks` 等噪声                                |
| `watchGitMeta(root)`             | 导出 | 监听 `.git` 目录，索引/引用变化时广播 `git-change`（含 `rootId/event/path`），关闭时屏蔽残余事件                                 |
| `unwatchGitMeta(rootId)`         | 导出 | 停止 Git 元数据监听并返回关闭 Promise                                                                                            |
| `watchRoot(root)`                | 导出 | 监听单个根目录，忽略 `root.ignore` 与 `.wb-tmp-` 临时文件，广播 `file-change`（含 `rootId/event/path/relPath/source`）           |
| `unwatchRoot(rootId)`            | 导出 | 关闭并移除监听器                                                                                                                 |
| `watchAll(roots)`                | 导出 | 批量启动文件与 Git 元数据监听                                                                                                    |
| `unwatchAll()`                   | 导出 | 停止全部监听，供进程退出时释放句柄                                                                                               |

### `server/git-service.js` — Git 状态查询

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

使用 `fast-glob` 收集候选文件，`createReadStream + readline` 流式逐行扫描，上限 `MAX_FILE_SIZE=5MB`、`MAX_MATCHES=2000`、`MAX_CANDIDATES=20000`。

| 方法                                                     | 类型 | 说明                                                                                                                                         |
| -------------------------------------------------------- | ---- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `escapeRegExp(str)`                                      | 内部 | 转义正则特殊字符，用于普通文本搜索                                                                                                           |
| `buildMatcher({query, caseSensitive, wholeWord, regex})` | 导出 | 按大小写/全词/正则选项构造匹配正则，非法或空关键词返回 `null`                                                                                |
| `includePatterns(glob)`                                  | 内部 | 把用户路径筛选规整为 fast-glob include 模式                                                                                                  |
| `collectFiles(roots, glob, isAborted)`                   | 内部 | 复用 `root.ignore` 排除忽略目录，收集候选文件 `{root, relPath}`；带上限与中止检查，返回 `{files, truncated, aborted}`                        |
| `readText(full)`                                         | 内部 | 读取文本文件，超 5MB 或含 NUL 字节返回 `null`                                                                                                |
| `matchesInFile(full, matcher, remaining, isAborted)`     | 内部 | 流式逐行扫描单文件，收集 `{line, column, endColumn, text}` 命中，支持中止并在 `finally` 释放流                                               |
| `searchFiles(params, isAborted)`                         | 导出 | 跨文件搜索，返回 `{files, totalMatches, truncated, filesSearched, candidatesTruncated, aborted}`，按文件分组；各阶段传播中止并保留已收集命中 |
| `replaceOne(params)`                                     | 导出 | 按 `line`/`column` 精确定位并替换单条命中，保留 `$1` 捕获组引用                                                                              |
| `replaceAll(params)`                                     | 导出 | 按当前搜索条件替换所有命中，跳过只读根目录，返回 `{filesChanged, replacements}`                                                              |

### `server/fs-service.js` — 文件服务聚合出口

保持旧导入路径不变，重新导出 `fs/files.js` 与 `fs/browse.js`：`FileConflictError`、`listDir`、`readFile`、`readFileSlice`、`resolveFilePath`、`writeFile`、`deleteFile`、`createDir`、`renamePath`、`deletePath`、`browseDir`。

### `server/fs/files.js` — 安全文件读写服务

所有操作先经 `path-guard` 校验，写盘采用 `atomicWriteFile` 与乐观并发校验。

**类**

| 类                  | 说明                                                                                     |
| ------------------- | ---------------------------------------------------------------------------------------- |
| `FileConflictError` | 继承 `Error`，`code='FILE_CONFLICT'`，携带 `diskContent`，表示保存时磁盘内容已被外部修改 |

**导出方法**

| 方法                                                   | 类型 | 说明                                                                                                                             |
| ------------------------------------------------------ | ---- | -------------------------------------------------------------------------------------------------------------------------------- |
| `resolveFilePath(rootId, relPath)`                     | 导出 | 解析工作目录下文件的规范化绝对路径，供图片流与路径复制使用                                                                       |
| `listDir(rootId, relPath='')`                          | 导出 | 列出目录条目并按 `root.ignore` 过滤，目录在前、文件在后，按名称排序                                                              |
| `listIndex(rootId)`                                    | 导出 | 递归收集授权根目录全部文件与目录相对路径（`{files, dirs, truncated}`），复用 `root.ignore`、跳过符号链接、上限 8000，供 `@` 补全 |
| `readFile(rootId, relPath)`                            | 导出 | 读取文本文件全文，超过 5MB 抛错                                                                                                  |
| `readFileSlice(rootId, relPath, offset=0, limit=4000)` | 导出 | 分段读取，返回 `{content, offset, nextOffset, total, hasMore}`                                                                   |
| `writeFile(rootId, relPath, content, expectedContent)` | 导出 | 创建/覆盖文件（原子写盘），自动创建父目录；传入 `expectedContent` 时做乐观并发校验，不符抛 `FileConflictError`；只读目录拒绝写入 |
| `deleteFile(rootId, relPath)`                          | 导出 | 删除单个文件（不能删目录），只读目录拒绝                                                                                         |
| `createDir(rootId, relPath)`                           | 导出 | 创建目录（含多级父目录），校验父目录真实路径防符号链接逃逸                                                                       |
| `renamePath(rootId, relPath, newRelPath)`              | 导出 | 重命名/移动文件或目录，禁止移入自身或目标越界，只读目录拒绝                                                                      |
| `deletePath(rootId, relPath)`                          | 导出 | 删除文件或递归删除目录，禁止删除根目录本身，只读目录拒绝                                                                         |

### `server/fs/browse.js` — 目录浏览服务

| 方法                 | 类型 | 说明                                                          |
| -------------------- | ---- | ------------------------------------------------------------- |
| `listDrives()`       | 内部 | Windows 下探测 A-Z 盘符，其他平台返回根目录                   |
| `browseDir(dirPath)` | 导出 | 返回 `{path, dirs, parent, drives, isRoot}`，仅列目录不读文件 |

### `server/terminal-service.js` — 系统终端打开服务

| 方法                               | 类型 | 说明                                                                                                                            |
| ---------------------------------- | ---- | ------------------------------------------------------------------------------------------------------------------------------- |
| `buildCandidates(full)`            | 内部 | 构造候选终端命令：Windows `wt.exe` → `cmd start`，macOS `open -a Terminal`，Linux `gnome-terminal/xfce4-terminal/konsole/xterm` |
| `openTerminal(rootId, relPath='')` | 导出 | 依次尝试候选命令，`detached + unref` 启动后返回，不等待终端窗口关闭                                                             |

### `server/terminal-state.js` — 终端状态持久化

| 方法                       | 类型 | 说明                                                        |
| -------------------------- | ---- | ----------------------------------------------------------- |
| `load()`                   | 内部 | 首次从磁盘加载状态，失败初始化 `{cwd:'', cols:80, rows:24}` |
| `getTerminalState()`       | 导出 | 返回当前状态副本                                            |
| `saveTerminalState(patch)` | 导出 | 通过 `writeQueue` 串行合并写入并返回新状态                  |

### `server/pty-service.js` — 本地 PTY 会话服务

| 方法                               | 类型 | 说明                                                                                                                                |
| ---------------------------------- | ---- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `shellLaunch()`                    | 内部 | 选择默认 shell 与参数：Windows 优先 `powershell.exe -NoLogo`（回退 `cmd.exe`），POSIX 优先 `$SHELL`/zsh/bash `-l`（回退 `/bin/sh`） |
| `cwdHook(shellPath)`               | 导出 | 构造 OSC 7 prompt hook：bash `PROMPT_COMMAND`、zsh `precmd`、PowerShell `[Console]::Write` 直接写 char 27/7（规避 ConPTY 转义问题） |
| `pathBasename(p)` / `isDir(dir)`   | 内部 | 提取可执行文件名 / 判断路径是否存在且为目录                                                                                         |
| `initialCwd()`                     | 内部 | 依次尝试持久化 `cwd`、第一个授权工作目录、用户主目录                                                                                |
| `spawnTerminal({cols, rows, cwd})` | 导出 | 启动 PTY，设置 `TERM=xterm-256color`/`COLORTERM=truecolor`，返回 `{proc, cwd, hook}`                                                |

---

## 三、AI 模块（`server/ai/`）

### `server/ai/index.js` — AI 聚合出口

重新导出 `chatStream` 与 `listModels`。

### `server/ai/chat.js` — 对话编排

授权校验、上下文拼装、多轮工具调用与中止检查。

| 方法                                                     | 类型 | 说明                                                                                                                                                       |
| -------------------------------------------------------- | ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `authorizedRoots(context)`                               | 内部 | 根据前端 `includeInAI` 请求从服务端 `workspace` 重新读取真实授权列表                                                                                       |
| `chatStream({messages, context, model}, res, isAborted)` | 导出 | 处理 `/api/ai/chat`：选模型 → 注入附件预览与系统提示 → 多轮工具调用循环；兜底包括「代码块自动落盘」「强制写工具」「只读不写提示」，最终 SSE 输出；支持中止 |

### `server/ai/ollama.js` — Ollama 通信层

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

| 名称                                          | 类型 | 说明                                                                                                                 |
| --------------------------------------------- | ---- | -------------------------------------------------------------------------------------------------------------------- |
| `TOOLS`                                       | 常量 | 暴露给 Ollama 的函数签名（`list_dir`/`read_file`/`write_file`/`patch_file`/`delete_file`/`run_command`/`open_file`） |
| `actionLabel(name, args)`                     | 导出 | 生成工具调用的中文简短说明                                                                                           |
| `resolveTarget(args, roots, attachedFiles)`   | 导出 | 根据附件与授权根目录推断省略的 `rootId`/`path`                                                                       |
| `applyToolDirect(name, args, roots, context)` | 导出 | 提案批准后直接执行写盘并调用 `markAiWrite` 标记来源                                                                  |
| `executeTool(name, args, roots, context)`     | 导出 | 执行工具调用并返回 `{ok, ...}`；写操作先生成带分块 diff 的提案，`open_file` 返回单命中或候选列表                     |

### `server/ai/diff.js` — 行级 diff 分块与部分应用

| 名称                                     | 类型 | 说明                                             |
| ---------------------------------------- | ---- | ------------------------------------------------ |
| `computeDiffHunks(before, after, ctx=3)` | 导出 | LCS 行级编辑序列按上下文分组为可逐块选择的 hunks |
| `applySelectedHunks(before, hunks, ids)` | 导出 | 从后往前仅应用选中分块，合成新文件内容           |
| `buildDiff(before, after)`               | 导出 | 生成最多 60 行的文本 diff 摘要                   |

### `server/ai/proposals.js` — 待确认写盘提案

| 名称                                            | 类型 | 说明                                                                                 |
| ----------------------------------------------- | ---- | ------------------------------------------------------------------------------------ |
| `createProposal({...})`                         | 导出 | 创建含 `hunks`/`before`/`diff` 的提案，TTL 10 分钟                                   |
| `getProposal(id)`                               | 导出 | 按 ID 获取未过期提案                                                                 |
| `approveProposal(id, context, selectedHunkIds)` | 导出 | 写盘前重新校验授权、只读与磁盘内容防止覆盖人工改动，仅应用选中 hunks，否则执行原工具 |
| `discardProposal(id)`                           | 导出 | 丢弃提案                                                                             |

### `server/ai/write-source.js` — AI 写盘来源标记

| 名称                                    | 类型 | 说明                                                                  |
| --------------------------------------- | ---- | --------------------------------------------------------------------- |
| `markAiWrite(rootId, relPath)`          | 导出 | 登记一次 AI 写盘（`rootId:relPath -> 时间戳`）                        |
| `consumeAiWrite(rootId, relPath, win?)` | 导出 | 消费标记，8 秒窗口内返回 `true` 并清除，供 watcher 附带 `source:'ai'` |
| `clearAiWrites()`                       | 导出 | 清空标记（供测试）                                                    |

### `server/ai/run-command.js` — 受控命令执行

| 名称                             | 类型 | 说明                                                                                           |
| -------------------------------- | ---- | ---------------------------------------------------------------------------------------------- |
| `parseCommand(command)`          | 导出 | 拆分 argv，拒绝 shell 元字符、重定向与超长参数                                                 |
| `validateCommand(command, root)` | 导出 | 校验命令白名单、危险命令/参数、npm/npx 子命令与脚本白名单、只读目录                            |
| `runCommand(root, command)`      | 导出 | `execFile` 参数数组在授权根目录执行，输出截断 8000 字符、超时 10 秒，返回 `{ok, output, code}` |

### `server/ai/write-fallback.js` — 无工具调用时的写提案兜底解析

| 名称                           | 类型 | 说明                                                                                                        |
| ------------------------------ | ---- | ----------------------------------------------------------------------------------------------------------- |
| `parsePathLabeledBlocks(text)` | 导出 | 解析「路径标注 + 代码块」配对（支持 `###`/`**`/`文件：` 前缀与 ` ```lang:path `），返回 `[{path, content}]` |
| `claimsFileWritten(text)`      | 导出 | 检测回复是否声称「已创建/已写入/已保存」，用于识别虚假落盘                                                  |

### `server/ai/open-file.js` — AI 查找并打开文件

| 名称                                           | 类型 | 说明                                                                        |
| ---------------------------------------------- | ---- | --------------------------------------------------------------------------- |
| `extractOpenQuery(text)`                       | 导出 | 从「找到并打开某文件」类请求中提取查询词，过滤过泛指代与主句                |
| `normalizePath(p)` / `scoreMatch(filePath, q)` | 导出 | 归一化分隔符并打分（精确路径 > 文件名 > 后缀 > 前缀 > 路径包含 > 逐段跳级） |
| `matchFilesInIndexes(indexes, query, limit?)`  | 导出 | 按相关度排序并限制候选数（默认 20）                                         |
| `findFilesForOpen(roots, query, limit?)`       | 导出 | 复用 `listIndex` 在授权根目录内查找（遵循 `root.ignore`、跳过符号链接）     |

`server/ai/prompts.js` 另导出 `buildDirNote` / `buildRootNote` / `buildGitNote` / `buildSearchNote` / `buildTerminalNote`（`@dir`/`@root`/`@git`/`@search`/`@terminal` 上下文摘要）；`server/ai/chat.js` 导出 `authorizedRoots` 并按 `priorityRoots` 排序。

---

## 四、后端路由层（`server/routes/`）

各模块统一导出 `register*Routes(app)` 或 `registerTerminalWs(server)` 完成挂载。

| 文件           | 导出方法                       | 注册接口                                                                                                                                                                                                   |
| -------------- | ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `health.js`    | `registerHealthRoutes(app)`    | `GET /api/health`（返回 `{ok:true, token}`）                                                                                                                                                               |
| `git.js`       | `registerGitRoutes(app)`       | `GET /api/git/status`、`GET /api/git/changes`、`GET /api/git/diff`、`POST /api/git/stage`、`/api/git/unstage`、`/api/git/restore`、`/api/git/commit`                                                       |
| `workspace.js` | `registerWorkspaceRoutes(app)` | `GET /api/workspace`、`POST/PATCH/DELETE /api/workspace/roots[/:id]`、`POST /api/workspace/switch`、`/api/workspace/create`、`/api/workspace/rename`、`/api/workspace/delete`                              |
| `fs.js`        | `registerFsRoutes(app)`        | `GET /api/fs/browse`、`/api/fs/tree`、`/api/fs/file`、`/api/fs/image`、`/api/fs/absolute`、`PUT/DELETE /api/fs/file`、`POST /api/fs/dir`、`/api/fs/rename`、`/api/fs/open-terminal`、`DELETE /api/fs/path` |
| `search.js`    | `registerSearchRoutes(app)`    | `POST /api/fs/search`、`POST /api/fs/replace`（客户端断开时中止扫描）                                                                                                                                      |
| `events.js`    | `registerEventRoutes(app)`     | `GET /api/events`（SSE：`file-change`/`git-change`/`root-added`/`root-removed`/`workspace-*`，关闭时解绑监听）                                                                                             |
| `ai.js`        | `registerAiRoutes(app)`        | `GET /api/ai/models`、`POST /api/ai/chat`、`POST /api/ai/proposals/:id/approve`、`/api/ai/proposals/:id/discard`                                                                                           |
| `terminal.js`  | `registerTerminalWs(server)`   | `WS /api/terminal/ws`（含内部辅助 `isLocalAddress`、`isLocalOrigin`、`send`）                                                                                                                              |

---

## 五、前端入口与工具

### `src/main.jsx` — 应用入口

设置 `document.documentElement.dataset.theme`、`initToastBridge()`、`bootstrapAuth()`，挂载 `<App />`，导入 `styles.css`。

### `src/App.jsx` — 根组件与布局

| 方法                                  | 类型 | 说明                                                                                                                                                                                                                      |
| ------------------------------------- | ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `App()`                               | 组件 | 顶层布局；加载工作区与 `hydrateTabs`/`reconcileAllTabs`、订阅 `root-added`/`root-removed`/`workspace-*`/`file-change`（含重连补齐）、注册 `Ctrl+B`/`Ctrl+Alt+B`/`Ctrl+反引号`/`Cmd+P`/F1/`?` 快捷键、装配 `buildCommands` |
| `toggleLeft()`                        | 内部 | 折叠/展开左侧面板                                                                                                                                                                                                         |
| `toggleRight()`                       | 内部 | 折叠/展开右侧面板                                                                                                                                                                                                         |
| `toggleTerminal()`                    | 内部 | 折叠/展开底部终端面板                                                                                                                                                                                                     |
| `emitLeftTab` / `emitTerminalCommand` | 内部 | 派发 `workbench:left-tab` / `workbench:terminal-command` 供命令面板驱动子组件                                                                                                                                             |

### `src/api.js` — HTTP/SSE/流式请求封装

失败时在 `Error` 上附加 `status` 与 `data`，并经 `notify` 推送统一通知（`{silent}` 或 409 抑制）。

| 方法                                               | 类型 | 说明                                                                                                                                      |
| -------------------------------------------------- | ---- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `bootstrapAuth()` / `getAuthToken()`               | 导出 | 从 `/api/health` 获取并缓存鉴权 token（sessionStorage），供 REST/SSE/WS 使用                                                              |
| `request(url, options)`                            | 内部 | 统一 `fetch` 封装、token 注入与错误处理                                                                                                   |
| `apiGet(url, opts)`                                | 导出 | GET 请求                                                                                                                                  |
| `apiPost(url, body, signal, opts)`                 | 导出 | POST JSON 请求，支持 `AbortSignal` 取消请求                                                                                               |
| `apiPut(url, body, opts)`                          | 导出 | PUT JSON 请求                                                                                                                             |
| `apiPatch(url, body, opts)`                        | 导出 | PATCH JSON 请求                                                                                                                           |
| `apiDelete(url, body?, opts?)`                     | 导出 | DELETE 请求                                                                                                                               |
| `subscribeEvents(handlers, {onOpen, onReconnect})` | 导出 | 建立带 token 的 `/api/events` EventSource 并按事件名分发，重连时触发 `onReconnect` 补齐状态                                               |
| `streamChat(body, callbacks)`                      | 导出 | 消费 `/api/ai/chat` SSE 流并回调 `onToken/onThinking/onToolCall/onToolResult/onProposal/onOpenFile/onDone/onError/onAbort`，支持 `signal` |

### `src/editor/setup.js` — CodeMirror 6 工厂

| 方法                                                                             | 类型 | 说明                                                                                                                                            |
| -------------------------------------------------------------------------------- | ---- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `getLangExt(language)`                                                           | 内部 | 按语言返回对应 CodeMirror 语言扩展                                                                                                              |
| `createEditor(container, {content, language, onChange, large, readOnly, theme})` | 导出 | 创建 `EditorView`，`large=true` 时跳过 `basicSetup` 与语言解析并支持只读；`theme='light'` 用 `defaultHighlightStyle` 与浅色主题，否则 `oneDark` |

### `src/editor/format.js` — 前端代码格式化

| 方法                                                      | 类型 | 说明                                                                                                                                |
| --------------------------------------------------------- | ---- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `formatContent({content, language, indent=2})`            | 导出 | JSON 用 `JSON.stringify`；JS/CSS/Markdown/HTML/XML 动态加载 Prettier standalone 与对应插件；Python 明确报错不支持；未知语言原样返回 |
| `formatJson(content, indent)` / `formatWithPrettier(...)` | 内部 | 格式化实现                                                                                                                          |

### `src/editor/diff.js` — 最小变更计算

| 方法                               | 类型 | 说明                                                                      |
| ---------------------------------- | ---- | ------------------------------------------------------------------------- |
| `minimalChanges(oldText, newText)` | 导出 | 计算公共前缀/后缀，返回 `{from, to, insert}` 供外部重载时局部替换以保光标 |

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

状态：`roots`、`activeRootId`、`workspaces`、`activeWorkspaceId`、`treeCache`、`treeVersion`、`loaded`。

| 方法                                                | 类型   | 说明                                                  |
| --------------------------------------------------- | ------ | ----------------------------------------------------- |
| `load()`                                            | Action | 拉取 `/workspace` 初始化 roots 与工作区列表           |
| `addRoot(payload)`                                  | Action | 添加工作目录并维护 `activeRootId`                     |
| `updateRoot(id, patch)`                             | Action | 更新指定根目录属性                                    |
| `removeRoot(id)`                                    | Action | 移除根目录并维护 `activeRootId`                       |
| `switchWorkspace(id)` / `createWorkspace(name)`     | Action | 切换/新建工作区并清空树缓存                           |
| `renameWorkspace(id, name)` / `deleteWorkspace(id)` | Action | 重命名/删除工作区                                     |
| `loadDir(rootId, relPath)`                          | Action | 加载并缓存目录列表                                    |
| `getDir(rootId, relPath)`                           | Action | 读取缓存的目录列表                                    |
| `invalidateTree(rootId, relPath='')`                | Action | 清除指定目录及子目录缓存并递增 `treeVersion` 触发重载 |

### `src/store/editorStore.js` — 编辑器标签与冲突状态

状态：`tabs`、`activeKey`、`pendingJump`；模块级 `pendingSaves`、`inflightChecks`、`saveTimer`。

| 方法                                                    | 类型          | 说明                                                                                  |
| ------------------------------------------------------- | ------------- | ------------------------------------------------------------------------------------- |
| `loadEditor()` / `hydrateTabs()`                        | 内部 / Action | 从 localStorage 恢复标签并补齐 `diskContent`/`reloadVersion`，启动补检                |
| `isImage(name)` / `detectLang(name)`                    | 内部          | 按扩展名判断图片 / 推断 CodeMirror 语言                                               |
| `saveEditor()` / `serializeEditor()`                    | 内部 / 导出   | 防抖持久化标签（剔除 `conflict` 字段）                                                |
| `openFile(rootId, relPath, line)`                       | Action        | 打开或激活标签，图片不请求文本内容，支持 `pendingJump` 行跳转；可预览文件默认开启分屏 |
| `togglePreview(key)` / `setPreview(key, open)`          | Action        | 维护 `previewKeys`（开启分屏预览的标签集合），关闭标签时同步清理                      |
| `setActive(key)`                                        | Action        | 设置激活标签                                                                          |
| `updateContent(key, content)`                           | Action        | 更新内容并标脏                                                                        |
| `save(key, {force})`                                    | Action        | 保存文件；默认带 `expectedContent` 做并发校验，409 时记录冲突，`force` 强制覆盖       |
| `markConflict(key, diskContent, deleted, source)`       | Action        | 标记标签存在外部修改冲突（区分 `ai`/`external` 来源）                                 |
| `reloadFromDisk(key, diskContent)`                      | Action        | 用磁盘内容重载标签并递增 `reloadVersion`                                              |
| `handleExternalChange(rootId, relPath, source)`         | Action        | 处理 `file-change`：区分自身保存、自动重载与标记冲突                                  |
| `reconcileAllTabs()`                                    | Action        | 启动时/重连后对标签逐一做磁盘同步检查                                                 |
| `resolveConflict(key, choice)`                          | Action        | 解决冲突（`keep-local` 覆盖磁盘 / `use-disk` 放弃本地）                               |
| `close(key)` / `closeTabs(keys)`                        | Action        | 关闭单个/批量标签并维护 `activeKey`（优先切到右侧最近标签）                           |
| `closeByPath(rootId, relPath)`                          | Action        | 按路径关闭标签及其子路径标签（删除时调用）                                            |
| `renameByPath(rootId, oldRelPath, newRelPath, newName)` | Action        | 重命名时同步已打开标签的 key/path/name                                                |

### `src/store/toastStore.js` — 统一通知中心

| 名称                    | 类型   | 说明                                                                           |
| ----------------------- | ------ | ------------------------------------------------------------------------------ |
| `useToastStore`         | Action | `push(type, message)` / `dismiss(id)` / `clear()`，最多保留 5 条、4 秒自动消失 |
| `notify(type, message)` | 导出   | 供非 React 模块派发 `workbench:notify` 事件                                    |
| `initToastBridge()`     | 导出   | 监听 `workbench:notify` 并写入 toastStore，幂等安装                            |

### `src/store/themeStore.js` — 主题偏好

| 名称                       | 类型   | 说明                                                                                               |
| -------------------------- | ------ | -------------------------------------------------------------------------------------------------- |
| `getInitialTheme()`        | 导出   | 从 localStorage `workbench.theme` 读取（默认 `dark`）                                              |
| `useThemeStore.setTheme()` | Action | 归一化并持久化主题，同步 `document.documentElement.dataset.theme` 与 `workbench:theme-change` 事件 |
| `useThemeStore.toggle()`   | Action | 在 `dark`/`light` 间切换                                                                           |

`src/styles.css` 以 CSS 变量定义深浅两套配色，CodeMirror 与 xterm 按主题同步。

### `src/store/aiStore.js` — AI 对话状态

状态：`messages`、`streaming`、`status`、`models`、`model`、`modelsError`、`loadingModels`、`panelTab`、`attachedFiles`、`attachedRefs`、`proposals`、`focusMessageId`、`focusSeq`。

| 方法                                                                                           | 类型        | 说明                                                                                                     |
| ---------------------------------------------------------------------------------------------- | ----------- | -------------------------------------------------------------------------------------------------------- |
| `loadMessages()` / `saveMessages()` / `trimMessages()`                                         | 内部 / 导出 | 恢复（补齐旧历史用户消息 `id`）、防抖持久化与裁剪对话历史（最多 60 条 / 500KB）                          |
| `setPanelTab(panelTab)`                                                                        | Action      | 切换「AI 对话 / 历史提问 / 工作目录」标签                                                                |
| `jumpToMessage(id)`                                                                            | Action      | 切回对话并递增 `focusSeq`，驱动 `AIPanel` 滚动高亮目标消息                                               |
| `attachFile(file)` / `removeAttachedFile(key)` / `clearAttachedFiles()`                        | Action      | 附件增删                                                                                                 |
| `clearMessages()`                                                                              | Action      | 清空对话历史并移除本地存储                                                                               |
| `loadModels()` / `setModel(name)`                                                              | Action      | 加载 Ollama 模型列表 / 设置并持久化选中模型                                                              |
| `removeProposal(id)` / `approveProposal(id, context, selectedHunkIds)` / `discardProposal(id)` | Action      | 管理待确认提案的逐块批准与丢弃                                                                           |
| `send(content, context)`                                                                       | Action      | 发送消息并通过 `streamChat` 处理思考/回答/工具/提案/打开文件/错误事件，以 `AbortController` 管理当前请求 |
| `stop()`                                                                                       | Action      | 中止当前生成与工具循环，复位 `streaming` 并提示「已停止生成」                                            |

---

## 七、前端组件（`src/components/`）

### `LeftPanel.jsx` — 左侧标签容器

`LeftPanel()`：在「项目」「搜索」「Git」间切换，支持 `Ctrl+Shift+F` 直接切到搜索；监听 `workbench:left-tab` 供命令面板切换标签。

### `FileTree.jsx` — 多根目录文件树

包含 Git 状态着色、工具栏、右键菜单与变更防抖/定时刷新。

| 方法/组件                                                        | 类型 | 说明                                                                                                                                       |
| ---------------------------------------------------------------- | ---- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `buildDirStatus(statuses)`（`src/components/git-status-map.js`） | 导出 | 一次性向上聚合各级祖先目录的 Git 状态，按优先级取最高，避免逐个目录全量扫描                                                                |
| `joinRel(dir, name)` / `dirOf(relPath)`                          | 内部 | 拼接相对路径 / 取父目录相对路径                                                                                                            |
| `copyText(text)` / `menuItemsFor(target)`                        | 内部 | 写入剪贴板（含回退）/ 按目标类型与只读属性生成右键菜单项                                                                                   |
| `FileTree()`                                                     | 组件 | 订阅 `file-change`（600ms 防抖刷新 Git 状态与目录缓存）与 `git-change`（300ms 防抖），窗口 focus/可见性与 60s 定时刷新，管理菜单/弹窗/提示 |
| `RootNode(...)` / `DirChildren(...)` / `TreeNode(...)`           | 组件 | 根节点、按 `treeCache`/`treeVersion` 懒加载并分页渲染目录子项、文件/目录行交互与 Git 标记                                                  |

### `GitPanel.jsx` — Git 变更与提交面板

`GitPanel()`：按根目录展示已暂存/未暂存/未跟踪变更，点击文件查看 diff，支持暂存、取消暂存、丢弃改动与提交，操作后刷新目录树与 Git 状态着色。

### `SearchPanel.jsx` — 全局搜索与替换

| 方法/组件                               | 类型 | 说明                                                                                                  |
| --------------------------------------- | ---- | ----------------------------------------------------------------------------------------------------- |
| `SearchPanel()`                         | 组件 | 搜索框、`Aa`/`ab`/`.*` 选项、路径筛选、替换行、按文件分组折叠与命中高亮；`AbortController` 取消旧请求 |
| `buildParams()` / `doSearch()`          | 内部 | 组装通用搜索参数 / 调用 `/fs/search`（防抖 250ms，带中止）                                            |
| `openMatch(file, match)`                | 内部 | 打开文件并跳到命中行                                                                                  |
| `handleReplaceOne` / `handleReplaceAll` | 内部 | 单条/全部替换后重新搜索                                                                               |
| `HighlightedLine({match})`              | 组件 | 渲染命中行并高亮 `<mark>` 片段                                                                        |

### `EditorArea.jsx` — 编辑器、标签栏、格式化与分屏容器

| 方法/组件                             | 类型 | 说明                                                                                                                                         |
| ------------------------------------- | ---- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `EditorArea()`                        | 组件 | 标签栏（含右键菜单）、文本/图片编辑器切换、按 `previewKeys` 渲染左右分屏与 `PreviewPane`、`ConflictDialog` 挂载                              |
| `runMenuAction(action)`               | 内部 | 执行「关闭/关闭所有/关闭其他/关闭左侧/关闭右侧」                                                                                             |
| `ImageViewer({tab})`                  | 组件 | 图片二进制流预览，带版本号防缓存                                                                                                             |
| `CodeEditor({tab, onChange, onSave})` | 组件 | CodeMirror 6 容器，处理 `Ctrl+S`、外部文档同步（`minimalChanges` 不标脏）、`pendingJump` 行跳转、格式化/预览工具栏与 `Shift+Alt+F`、主题切换 |

### `PreviewPane.jsx` — HTML / Markdown 沙箱分屏预览

`buildAssetBase(tab)` 内部生成带 token 的相对图片授权前缀；`PreviewPane({tab})` 对 `tab.content` 做 120ms 防抖后调用 `buildPreviewDoc`，以 `sandbox=""` 的 iframe `srcDoc` 实时渲染并随主题/内容更新。

### `ConflictDialog.jsx` — 保存冲突弹窗与差异视图

| 方法/组件                          | 类型 | 说明                                                          |
| ---------------------------------- | ---- | ------------------------------------------------------------- |
| `lineDiff(localText, diskText)`    | 内部 | 基于 LCS 计算行级差异，超大文件退化为整体替换展示             |
| `collapseContext(rows, context=3)` | 内部 | 折叠连续未变更行，仅保留变更上下文                            |
| `ConflictDialog()`                 | 组件 | 展示「覆盖磁盘 / 放弃本地 / 查看差异」三种处理方式及行级 diff |

### `ProposalDialog.jsx` — AI 写盘提案分块确认

`ProposalCard({proposal, onApprove, onDiscard})` / `ProposalDialog({proposals, onApprove, onDiscard})`：逐块渲染 `hunks` 的增删行与统计，支持逐块勾选、全选/全不选，仅把选中分块 ID 传给 `approveProposal`。

### `commands.js` / `CommandPalette.jsx` — 命令面板与快捷键帮助

`SHORTCUTS` 集中列出实际快捷键（含 `Ctrl+Shift+H` 打开 AI 历史提问列表、`Ctrl+Shift+V` 切换分屏预览）；`matchCommand`/`filterCommands` 支持子串与子序列模糊匹配；`buildCommands(actions)` 汇总面板切换、目录树/搜索/Git 标签、保存、终端新建/分屏、主题切换、工作区切换、历史提问列表与「跳转提问：…」命令项（最多 50 条）；`CommandPalette` 支持 ↑↓/Enter/Esc 与快捷键帮助视图。

### `AIPanel.jsx` — AI 对话面板

| 方法/组件           | 类型 | 说明                                                                                                                                                                                           |
| ------------------- | ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `formatSize(bytes)` | 内部 | 格式化模型体积（MB/GB）                                                                                                                                                                        |
| `AIPanel()`         | 组件 | 「AI 对话 / 历史提问 / 工作目录」切换、对话消息流（`data-msg-id` 锚点与高亮）、历史提问搜索与快捷跳转、文件选择列表（`file-picker`）、模型选择器、附件区、提案确认与上下文组装（`handleSend`） |

### `WorkspaceRootsPanel.jsx` — 工作区与工作目录管理面板

| 方法/组件                                       | 类型 | 说明                                                                                                  |
| ----------------------------------------------- | ---- | ----------------------------------------------------------------------------------------------------- |
| `joinBrowsePath(base, name)`                    | 内部 | 兼容 Windows 盘符与 POSIX 的路径拼接                                                                  |
| `WorkspaceRootsPanel()`                         | 组件 | 工作区选择器（新建/重命名/删除/切换）、浏览选择并添加工作目录、配置 `AI 上下文`/`只读` 开关、移除目录 |
| `handleBrowse` / `handleConfirmAdd` / `openAdd` | 内部 | 调用 `/fs/browse` 浏览目录 / 确认添加 / 打开添加表单并初始化浏览路径                                  |

### `ToastContainer.jsx` — 通知展示容器

`ToastContainer()`：渲染 `toastStore` 中的通知，按 `info/error/warning/success` 着色，点击可关闭。

### `TerminalSession.jsx` — 单个终端会话

| 方法/组件                                                       | 类型        | 说明                                                                                                                                  |
| --------------------------------------------------------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `decodeOsc7Path(raw)` / `extractCwd(data, carry)`               | 内部 / 导出 | 将 OSC 7 file URI 还原为本地路径并跨 chunk 解析，返回 `{cwd, carry}`                                                                  |
| `DARK_THEME` / `LIGHT_THEME`                                    | 常量        | xterm 深浅两套配色                                                                                                                    |
| `TerminalSession({sessionId, visible, theme, restartKey, ...})` | 组件        | 创建独立 xterm.js（Fit/WebGL/WebLinks、CJK 等宽字体、按主题配色），连接 `/api/terminal/ws?sid=...`，转发输入/尺寸/cwd；折叠时保持连接 |

### `terminalSessions.js` — 会话列表状态转换

`addSession` / `removeSession` / `ensureSplit`：纯函数维护会话 ID 递增、关闭时激活切换与分屏引用清理。

### `TerminalPanel.jsx` — 底部多会话/分屏终端面板

`TerminalPanel({collapsed, onToggle})`：管理多个 `TerminalSession` 标签（新建/切换/关闭）与左右分屏，提供重启/清屏/收起按钮，订阅 `workbench:terminal-command` 与 `themeStore`，同步会话元信息到 `terminalStore`。

### 输入补全与 `@` 引用模块

| 文件                 | 主要导出                                                                                                                                                                                                                                                                                                                     |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `slashCommands.js`   | `SLASH_COMMANDS`（5 个 `/` 模板）、`matchSlashCommands`、`detectTrigger`（识别 `/` 与 `@` 触发片段，`@` 允许含 `/` 路径）                                                                                                                                                                                                    |
| `InputCompleter.jsx` | 通用补全弹层（↑↓/Enter/Tab/Esc、鼠标选择）                                                                                                                                                                                                                                                                                   |
| `mentions.js`        | `matchMention`、`matchPathQuery`（逐段前缀匹配）、`collectFileCandidates`/`collectDirCandidates`（支持 `mentionIndex` 与路径匹配）/`collectRootCandidates`/`collectGitCandidates`/`collectSearchCandidates`/`collectTerminalCandidates`/`collectRunCandidates`、`buildMentionCandidates`、`extractRunCommand`、`removeToken` |
| `terminalTail.js`    | `registerTailReader`、`readTerminalTail`、`getTerminalTail`、`sanitizeTerminalText`（脱敏 + 截断）、`listTailSessions`                                                                                                                                                                                                       |
| `chatScroll.js`      | `shouldFollowBottom`（距底部 60px 内视为贴底）、`BOTTOM_THRESHOLD`；供 `AIPanel` 智能跟随流式输出                                                                                                                                                                                                                            |
| `chatHistory.js`     | `messageAnchor`、`buildHistoryPrompts`（提取用户提问，最新在前）、`matchHistoryPrompt`/`filterHistoryPrompts`（子串优先模糊过滤）、`formatHistoryTime`、`MAX_HISTORY_ITEMS`                                                                                                                                                  |
| `preview.js`         | `previewKind`、`escapeHtml`、`safeUrl`、`renderMarkdown`、`rewriteRelativeAssets`、`buildPreviewDoc`（HTML/Markdown 安全渲染与 iframe srcDoc 构建）                                                                                                                                                                          |

`src/store/` 另新增 `searchStore.js`（最近搜索命中，限 30 条）、`terminalStore.js`（终端会话元信息）；`workspaceStore.js` 增 `mentionIndex` 与 `loadMentionIndex(rootId)`（按需加载扁平索引，切换工作区/`invalidateTree` 时失效）。

---

## 八、汇总统计

| 分类           | 文件数 | 说明                                                                                                                                                                                               |
| -------------- | ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 后端入口与配置 | 9      | `index.js`、`auth.js`、`shutdown.js`、`atomic-write.js`、`config-dir.js`、`single-instance.js`、`logger.js`、`config.js`、`format-service.js`                                                      |
| 构建配置       | 1      | `vite.config.js`                                                                                                                                                                                   |
| 后端服务层     | 12     | 工作区、路径护栏、监听、Git 状态/操作、搜索、文件服务、终端等                                                                                                                                      |
| AI 模块        | 12     | 编排、通信、提示词、解析、工具、diff、提案、写盘标记、受控命令、写提案兜底、查找并打开、聚合出口                                                                                                   |
| 后端路由       | 8      | REST、SSE、WebSocket                                                                                                                                                                               |
| 前端入口与工具 | 13     | `main.jsx`、`App.jsx`、`api.js`、`editor/setup.js`、`format.js`、`diff.js`、`large-file.js`、`preview.js`、`slashCommands.js`、`mentions.js`、`terminalTail.js`、`chatScroll.js`、`chatHistory.js` |
| 前端状态管理   | 7      | `workspaceStore`、`editorStore`、`aiStore`、`themeStore`、`toastStore`、`searchStore`、`terminalStore`                                                                                             |
| 前端组件       | 18     | 左侧/搜索/Git/编辑/预览/冲突/提案/命令面板/输入补全/AI/工作目录/终端/通知等（含 `git-status-map.js`、`commands.js`、`terminalSessions.js`、`InputCompleter.jsx`）                                  |

合计 80 个 JS/JSX 源文件（后端入口与配置 9 + 服务层 12 + AI 12 + 路由 8 = `server/` 41 个；前端入口与工具 13 + 状态管理 7 + 组件 18 = `src/` 38 个；根目录 `vite.config.js`、`eslint.config.js` 2 个，其中 `vite.config.js` 见构建配置行）；对应 39 个测试文件、189 个测试用例。类中仅自定义错误类 `FileConflictError`；其余以模块函数、React 函数组件与 Zustand store action 形式组织。
