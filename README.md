# Local Workbench

Node.js 全栈本地工作台：左侧多根目录文件树与全局搜索，中间多标签代码编辑，右侧 AI 对话与工作目录管理，底部集成终端面板。上部三栏与底部终端均可拖拽调整、折叠，IDEA 风格深色主题。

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

聊天窗口右上角可选择已拉取的模型，选择结果保存在浏览器本地。

AI 可通过工具调用列目录、分段读取、创建/覆盖、局部修改（`patch_file`）和删除文件。工具仅作用于已勾选「AI 上下文」且非只读的工作目录；只读目录禁止写入与删除，所有路径均经过安全校验。`delete_file` 与大幅覆盖会生成待确认提案（含 diff），需在界面点击「确认执行」后才会落盘；代码块自动兜底落盘默认关闭，可通过 `AI_CODEBLOCK_FALLBACK=1` 开启（仅对附件目标生效）。

## 功能

- 右侧「工作目录」添加多个本地目录，可配置只读、是否纳入 AI 上下文与忽略规则
- 左侧多根目录树，懒加载；双击文件可添加到 AI 对话，后续对话默认围绕该文件操作；按 Git 状态显示不同颜色与标记；工具栏与右键菜单支持新建文件/文件夹、重命名、删除（含目录递归删除）、复制相对/绝对路径、在终端中打开目录
- 左侧「搜索」面板（Ctrl+Shift+F）：基于 `fast-glob` + 流式读取的跨文件搜索，支持区分大小写、全词、正则、路径筛选，结果按文件分组并高亮，支持单条与全部替换
- 中间多标签页 CodeMirror 6，Ctrl+S 保存；标签栏右键支持关闭、关闭所有、关闭其他、关闭左侧、关闭右侧；支持图片文件（png/jpg/gif/webp/svg 等）预览
- 外部文件变更同步：chokidar 监听经 SSE 推送到前端；无本地未保存更改时自动重载标签，有未保存更改时提示保存冲突（覆盖磁盘 / 放弃本地 / 查看行级差异）；保存时后端做乐观并发校验（409 冲突），写盘采用临时文件 → fsync → rename 的原子替换
- 右侧 AI 对话，SSE 流式输出，支持 Ollama 本地模型选择与文件增删改查工具；实时显示思考过程与工具执行状态；对话历史本地持久化，除非手动清空
- 底部可拖拽、可折叠终端面板（顶部按钮或 Ctrl+`）：node-pty + xterm.js（WebGL 渲染、中文宽字符、Web 链接），以当前用户身份运行本机 shell，自动持久化 cwd 与终端尺寸

## 快捷键

| 快捷键       | 功能               |
| ------------ | ------------------ |
| Ctrl+S       | 保存当前文件       |
| Ctrl+Shift+F | 切换到左侧搜索面板 |
| Ctrl+B       | 切换左侧面板       |
| Ctrl+Alt+B   | 切换右侧面板       |
| Ctrl+`       | 切换底部终端面板   |

## 说明

后端仅监听 127.0.0.1，所有 `/api` 请求经过 Host 白名单（防 DNS rebinding）、Origin/CORS 收紧与随机 token 校验（token 由 `/api/health` 在本机白名单内下发，前端自动握手），终端 WebSocket 同样校验 Host/Origin/token；所有文件操作经过路径安全校验（realpath 防路径穿越与符号链接逃逸），只读目录在 API 层拒绝写入与删除。

终端 WebSocket 仅接受本机回环地址与本地 Origin 连接，与文件 API 共享安全边界；终端以当前用户身份直接启动 shell，不拼接用户命令。

工作区配置、终端状态（cwd、尺寸）与鉴权 token 保存在系统用户配置目录（Windows `%APPDATA%\local-workbench`、macOS `~/Library/Application Support/local-workbench`、Linux `~/.config/local-workbench`），可通过环境变量 `WORKBENCH_CONFIG_DIR` 覆盖。首次启动会自动迁移项目内旧 `data/` 下的配置文件；同目录的 `instance.lock` 用于检测重复启动，避免多实例竞争。从只读目录启动也能正常工作。前端标签页、对话历史与模型选择保存在浏览器 localStorage。

## 质量检查

```bash
npm run lint         # ESLint
npm run format:check # Prettier 格式检查（npm run format 自动格式化）
npm run typecheck    # // @ts-check 模块 JSDoc 类型检查
npm test             # node --test 单元测试
```

GitHub Actions CI 在 push/PR 时依次执行 `lint`、`format:check`、`typecheck`、`test`、`build`。

更详细的模块划分、接口清单与关键流程见 [arch.md](arch.md)。
