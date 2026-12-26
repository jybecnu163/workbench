# Local Workbench

Node.js 全栈本地工作台：左侧多根目录文件树、全局搜索与 Git 面板，中间多标签代码编辑，右侧 AI 对话与工作目录/工作区管理，底部多会话分屏终端面板。上部三栏与底部终端均可拖拽调整、折叠，支持深色/浅色主题切换与命令面板。

## 启动

需要 Node.js 20+，终端面板使用原生模块 `node-pty`（Windows 依赖 ConPTY，macOS/Linux 需要可用的 C++ 编译工具链）。

```bash
npm install
npm run dev
```

打开 http://localhost:5173（Vite 开发服务器将 `/api` 代理到后端，并支持 WebSocket 代理）。

生产模式：

```bash
npm run build
npm start
```

访问 http://127.0.0.1:3001

可通过环境变量 `PORT` 修改后端端口，默认 `3001`。

## AI 配置

AI 对话默认连接本机 Ollama（`http://127.0.0.1:11434`）。先启动服务并拉取模型：

```bash
ollama serve
ollama pull qwen2.5:7b
```

如果 Ollama 不在默认地址，可通过环境变量指定：

```bash
# Windows PowerShell
$env:OLLAMA_HOST="http://127.0.0.1:11434"

# macOS / Linux
export OLLAMA_HOST=http://127.0.0.1:11434
```

另可设置 `OLLAMA_TIMEOUT_MS`（默认 `120000`）调整单次请求超时；`AI_CODEBLOCK_FALLBACK=1` 开启代码块兜底落盘。

聊天窗口右上角可选择已拉取的模型，选择结果保存在浏览器本地。

AI 可通过工具调用列目录、分段读取、创建/覆盖、局部修改（`patch_file`）、删除文件与执行受控命令（`run_command`）。工具仅作用于已勾选「AI 上下文」且非只读的工作目录；只读目录禁止写入、删除与执行命令，所有路径均经过安全校验。写操作（`write_file`/`patch_file`/`delete_file`）及大幅覆盖会生成待确认提案（含 LCS 行级 diff 分块），需在界面勾选分块并点击「应用所选」后才会落盘；落盘前会重新比对磁盘内容，防止覆盖人工改动。`run_command` 与 `@run` 同样需二次确认，仅允许命令白名单（node/npm/npx/git/python/pytest 及只读查询命令），拒绝 shell 元字符、危险命令与任意 `npm run` 脚本，以 `execFile` 参数数组在授权根目录内执行。若模型未调用写工具却只在回复里打印文件内容并声称「已创建/已写入」，后端会解析带路径标注的代码块、逐个生成待确认写入提案（或强制模型调用工具并提示澄清），确保文件只有经确认后才真正落盘。用户让 AI「找到并打开某个文件」时，后端基于授权根目录索引按文件名/路径片段匹配：单文件命中直接在编辑区打开，多文件命中在 AI 输出区显示可点击候选列表，点击后在编辑区打开。生成过程中可随时点击「停止生成」中止当前请求与工具循环。

输入框支持 `/` 斜杠命令模板（`explain`/`fix`/`test`/`refactor`/`review`）与 `@` 上下文引用，↑↓ 选择、Enter/Tab 确认、Esc 关闭，选中后生成可单独移除的 chip。`@` 补全按需加载各根目录的扁平索引，可输入路径片段（含 `/`）逐段下钻，触达任意层级目录及其下的文件与目录，例如 `@src/comp/Button` 命中 `src/components/ui/Button.jsx`、`@src/components/` 浏览子目录：

| 引用           | 说明                                                                     |
| -------------- | ------------------------------------------------------------------------ |
| `@文件名/路径` | 引用文件内容（来自已打开标签、已加载目录树与扁平索引），复用附件预览机制 |
| `@目录/路径`   | 引用目录两级树摘要（路径 + 文件列表 + 大小，不含文件内容）               |
| `@root:名称`   | 优先排序已授权工作区，并附带 `package.json`/`README.md` 项目概览         |
| `@git:名称`    | 引用 Git 变更摘要（分支、最近提交、状态）；`@git:文件` 附带单文件 diff   |
| `@search`      | 引用最近一次搜索的命中结果（文件 + 行号 + 文本）                         |
| `@terminal:N`  | 引用终端会话最近 50 行输出（脱敏并截断）                                 |
| `@run <命令>`  | 请求执行受控命令，经提案确认后执行并回传输出                             |

## 功能

- 右侧「工作目录」支持多工作区配置（新建/切换/重命名/删除），每个工作区可添加多个本地目录，并配置只读、是否纳入 AI 上下文与忽略规则
- 左侧多根目录树，懒加载、按 200 条分页；双击文件可添加到 AI 对话，后续对话默认围绕该文件操作；按 Git 状态显示不同颜色与标记；工具栏与右键菜单支持新建文件/文件夹、重命名、删除（含目录递归删除）、复制相对/绝对路径、在终端中打开目录
- 左侧「搜索」面板（Ctrl+Shift+F）：基于 `fast-glob` + 流式读取的跨文件搜索，支持区分大小写、全词、正则、路径筛选，带候选/命中上限与可中止扫描，结果按文件分组并高亮，支持单条与全部替换
- 左侧「Git」面板：按根目录展示已暂存/未暂存/未跟踪变更，点击文件查看 diff，支持暂存、取消暂存、丢弃改动与提交；监听 `.git` 索引与引用变化实时刷新状态着色
- 中间多标签页 CodeMirror 6，Ctrl+S 保存；标签栏右键支持关闭、关闭所有、关闭其他、关闭左侧、关闭右侧；支持图片文件（png/jpg/gif/webp/svg 等）预览；HTML/HTM/Markdown 文件打开时自动进入左右分屏实时预览（`Ctrl+Shift+V` 或工具栏按钮开关），预览运行在 `sandbox=""` 隔离 iframe 中，禁用脚本与同源访问，相对图片经授权接口加载；内置格式化按钮与 `Shift+Alt+F` 快捷键（JSON/JS/TS/CSS/Markdown/HTML/XML，动态加载 Prettier 插件）
- 外部文件变更同步：chokidar 监听经 SSE 推送到前端；无本地未保存更改时自动重载标签（最小 diff 保持光标），有未保存更改时提示保存冲突（覆盖磁盘 / 放弃本地 / 查看行级差异）；保存时后端做乐观并发校验（409 冲突），写盘采用临时文件 → fsync → rename 的原子替换
- 右侧 AI 对话，SSE 流式输出，支持 Ollama 本地模型选择与文件增删改查工具；实时显示思考过程与工具执行状态；流式生成时仅在用户贴近底部时自动跟随，上拉阅读历史会暂停跟随并显示「回到底部」按钮；「历史提问」标签页集中列出过往提问（按时间倒序、支持关键词模糊搜索与「填入输入框」复用），点击条目或按 Enter 可快捷跳转到对话中对应提问并高亮定位，也可通过 `Ctrl+Shift+H` 或命令面板「跳转提问」直达；对话历史本地持久化，除非手动清空
- 底部可拖拽、可折叠终端面板（顶部按钮或 Ctrl+`）：支持多会话标签与左右分屏，node-pty + xterm.js（WebGL 渲染、中文宽字符、Web 链接），以当前用户身份运行本机 shell，自动持久化 cwd 与终端尺寸；折叠时保持后台连接
- 命令面板（Ctrl+P / F1）与快捷键帮助（?），支持模糊搜索与工作区切换；顶栏一键切换深色/浅色主题，编辑器与终端同步配色

## 快捷键

| 快捷键                     | 功能                        |
| -------------------------- | --------------------------- |
| Ctrl+S                     | 保存当前文件                |
| Ctrl+Shift+F               | 切换到左侧搜索面板          |
| Ctrl+B                     | 切换左侧面板                |
| Ctrl+Alt+B                 | 切换右侧面板                |
| Ctrl+`                     | 切换底部终端面板            |
| Ctrl+P / Ctrl+Shift+P / F1 | 打开命令面板                |
| Ctrl+Shift+H               | 打开 AI 历史提问列表        |
| Ctrl+Shift+V               | 切换 HTML/Markdown 分屏预览 |
| ?                          | 查看快捷键帮助（非输入态）  |
| Shift+Alt+F                | 格式化当前文件              |

## 说明

后端仅监听 127.0.0.1，所有 `/api` 请求经过 Host 白名单（防 DNS rebinding）、Origin/CORS 收紧与随机 token 校验（token 由 `/api/health` 在本机白名单内下发，前端 `bootstrapAuth` 握手后注入所有 REST/SSE/WS 请求），终端 WebSocket 同样校验 Host/Origin/token；所有文件操作经过路径安全校验（realpath 防路径穿越与符号链接逃逸），只读目录在 API 层拒绝写入与删除。

终端 WebSocket 仅接受本机回环地址与本地 Origin 连接，与文件 API 共享安全边界；终端以当前用户身份直接启动 shell，不拼接用户命令。

工作区配置、终端状态（cwd、尺寸）与鉴权 token 保存在系统用户配置目录（Windows `%APPDATA%\local-workbench`、macOS `~/Library/Application Support/local-workbench`、Linux `~/.config/local-workbench`），可通过环境变量 `WORKBENCH_CONFIG_DIR` 覆盖。首次启动会自动迁移项目内旧 `data/` 下的配置文件；同目录的 `instance.lock` 与端口占用检测用于避免多实例竞争。从只读目录启动也能正常工作。前端标签页、对话历史、模型选择与主题偏好保存在浏览器 localStorage。

## 质量检查

```bash
npm run lint         # ESLint
npm run format:check # Prettier 格式检查（npm run format 自动格式化）
npm run typecheck    # // @ts-check 模块 JSDoc 类型检查
npm test             # node --test 单元测试（189 个）
```

GitHub Actions CI 在 push/PR 时依次执行 `lint`、`format:check`、`typecheck`、`test`、`build`。

更详细的模块划分、接口清单与关键流程见 [arch.md](arch.md)，类与方法清单见 [code-index.md](code-index.md)。
