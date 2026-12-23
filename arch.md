# 1. 总体架构
```text
┌──────────────────────────── 浏览器 UI（localhost） ────────────────────────────┐
│  TopBar / Toolbar                                                             │
│  ┌──────────────┐   ┌──────────────────────────┐   ┌──────────────────────┐  │
│  │ 左侧 Project │◀─▶│ 中间 Editor（多标签页）   │◀─▶│ 右侧 AI Assistant    │  │
│  │ 多根目录树    │拖拽│ CodeMirror 6             │拖拽│ 对话 + 工作目录管理  │  │
│  │ 可折叠        │   │ 可折叠/自适应             │   │ 可折叠               │  │
│  └──────────────┘   └──────────────────────────┘   └──────────────────────┘  │
│  StatusBar：当前根目录、文件状态、AI 流式状态                                  │
└───────────────────────────────────────────────────────────────────────────────┘
        │ HTTP REST        │ SSE/WebSocket          │ 静态资源
        ▼                  ▼                        ▼
┌──────────────────────── Node.js 本地后端（127.0.0.1） ────────────────────────┐
│ Fastify/Express + TypeScript                                                  │
│  ├─ Auth Guard（启动 token，仅本机）                                           │
│  ├─ WorkspaceService：多根目录配置、增删、只读、AI 上下文开关                  │
│  ├─ FileService：目录树懒加载、文件读写、路径安全校验                          │
│  ├─ Watcher：chokidar 监听多个根目录，推送文件变更                             │
│  ├─ AIService：LLM 代理、SSE 流式输出、工具调用（受根目录授权约束）            │
│  └─ ConfigStore：workspace.json 持久化到用户配置目录                           │
└───────────────────────────────────────────────────────────────────────────────┘
        │ fs/promises、chokidar、LLM API
        ▼
   用户本地磁盘的多个工作目录 + LLM 服务
```

技术选型建议：

层	选型	理由
后端	Node.js 20+、TypeScript、Fastify	轻量、SSE/WS 支持好、与前端同语言
前端	React 18 + Vite + Zustand	组件化、状态管理清晰
编辑器	CodeMirror 6	体积小、按语言懒加载
布局	react-resizable-panels	原生支持拖拽、折叠、持久化
文件监听	chokidar	跨平台、忽略规则成熟
通信	REST + SSE；文件变更可用 SSE/WS	AI 流式用 SSE 最简单
分发	pkg 打包单可执行文件	目标用户无需安装 Node.js

# 2. 多工作目录的数据模型
“右侧设置多个工作目录”落在右侧 AI 面板的 “工作区/上下文”折叠区，实际数据由后端 WorkspaceService 管理，左侧树同步展示。

```json
{
  "workspaceId": "default",
  "name": "我的工作台",
  "roots": [
    {
      "id": "root_a1",
      "name": "frontend",
      "path": "/Users/me/projects/web",
      "color": "#4f8cff",
      "readOnly": false,
      "includeInAI": true,
      "ignore": ["node_modules", ".git", "dist"]
    },
    {
      "id": "root_b2",
      "name": "backend",
      "path": "/Users/me/projects/api",
      "color": "#34c759",
      "readOnly": true,
      "includeInAI": false,
      "ignore": ["node_modules", ".git"]
    }
  ],
  "activeRootId": "root_a1",
  "aiContext": {
    "includedRootIds": ["root_a1"],
    "activeFile": { "rootId": "root_a1", "relPath": "src/App.tsx" }
  }
}
```

关键点：

文件唯一标识 = rootId + relPath，避免多个根目录下同名文件冲突。

编辑器标签页显示 root 短名 / 文件名，例如 frontend/App.tsx。

每个根目录可配置 只读、是否纳入 AI 上下文、忽略目录。

配置持久化到用户配置目录（如 ~/.workbench/workspace.json），不污染项目目录。

# 3. 前端架构
## 3.1 组件树
```text
App
├─ TopBar（工作区名、添加目录、打开设置）
├─ PanelGroup direction="horizontal"
│  ├─ Panel left（Project 工具窗口，collapsible）
│  │  └─ FileTree：按 roots 分组，懒加载目录
│  ├─ ResizeHandle
│  ├─ Panel center（EditorArea）
│  │  └─ TabBar + CodeMirror 6
│  ├─ ResizeHandle
│  └─ Panel right（AI Assistant 工具窗口，collapsible）
│     ├─ WorkspaceRootsPanel（设置多个工作目录）
│     ├─ ChatMessageList（流式渲染）
│     └─ ChatInput
└─ StatusBar
```

## 3.2 状态管理（Zustand）
Store	内容
workspaceStore	roots、activeRootId、目录树缓存、AI 上下文开关
editorStore	打开的标签页、当前文件、内容、dirty 状态、保存状态
layoutStore	左/中/右尺寸、左右折叠状态，持久化到 localStorage
aiStore	会话消息、流式 token、工具调用状态、错误
3.3 三栏拖拽与折叠
使用 react-resizable-panels：

```tsx
<PanelGroup direction="horizontal" autoSaveId="workbench-layout">
  <Panel collapsible minSize={12} defaultSize={20}>...</Panel>
  <ResizeHandle />
  <Panel minSize={30}>...</Panel>
  <ResizeHandle />
  <Panel collapsible minSize={15} defaultSize={28}>...</Panel>
</PanelGroup>
```

左右面板设置 collapsible，折叠后显示窄条/图标，类似 IDEA 工具窗口。

折叠按钮放在各面板标题栏；支持快捷键，如 Ctrl+B 左、Ctrl+Alt+B 右。

布局尺寸和折叠状态通过 autoSaveId 自动持久化。

中间编辑器始终自适应剩余宽度；拖拽时 CodeMirror 自动重排。

# 4. 后端模块与 API
## 4.1 模块划分
```text
server/
├─ app.ts                 // Fastify 启动、静态资源、鉴权
├─ auth/token.ts          // 启动生成随机 token，仅本机
├─ workspace/
│  ├─ workspace.service.ts
│  └─ config.store.ts
├─ fs/
│  ├─ file.service.ts     // 树、读、写
│  ├─ path.guard.ts       // realpath 校验、防穿越、symlink 逃逸
│  └─ watcher.ts          // chokidar 多根监听
├─ ai/
│  ├─ ai.service.ts       // LLM 代理、SSE
│  └─ context.builder.ts  // 当前文件 + 选中目录 + 勾选 roots
└─ routes/
   ├─ workspace.routes.ts
   ├─ fs.routes.ts
   └─ ai.routes.ts
```

## 4.2 核心 API
方法	路径	说明
GET	/api/workspace	获取工作区与 roots
POST	/api/workspace/roots	添加工作目录 {path,name,readOnly,includeInAI}
PATCH	/api/workspace/roots/:id	修改别名、只读、AI 上下文开关
DELETE	/api/workspace/roots/:id	移除根目录（不删磁盘文件）
GET	/api/fs/browse?path=	浏览本机目录，用于右侧选择目录
GET	/api/fs/tree?rootId=&path=&depth=1	懒加载目录树
GET	/api/fs/file?rootId=&path=	读取文件
PUT	/api/fs/file	保存文件 {rootId,path,content}
GET	/api/events	SSE：文件变更、根目录变更
POST	/api/ai/chat	SSE 流式对话，携带 workspace 上下文
AI 流式事件建议：

```text
event: token        data: {"text":"..."}
event: tool_call    data: {"name":"read_file","args":{...}}
event: tool_result  data: {"ok":true,"summary":"..."}
event: done         data: {"usage":{...}}
event: error        data: {"message":"..."}
```

# 5. 关键流程
## 5.1 添加多个工作目录
用户在右侧 AI 面板的“工作目录”区点击“添加目录”。

前端调用 /api/fs/browse 选择本机目录，或直接输入绝对路径。

后端 path.guard 校验路径存在、是目录、可访问，生成 rootId。

WorkspaceService 写入配置，Watcher 开始监听该根目录。

通过 SSE 广播 root-added，左侧树新增一个根分组，右侧列表更新。

## 5.2 打开与编辑文件
左侧树点击文件 → GET /api/fs/file?rootId&path。

前端创建标签页，CodeMirror 按扩展名加载语言包。

编辑后 dirty=true；Ctrl+S 调 PUT /api/fs/file。

保存前后端再次做路径安全校验；只读根目录拒绝写入。

保存成功广播 file-changed，其他标签页/树同步刷新。

## 5.3 AI 对话与工具调用
前端发送消息，附带 includedRootIds、activeFile、选中目录。

后端 context.builder 收集上下文：活动文件内容（超长截断）、目录树摘要、勾选根目录。

AIService 调 LLM，SSE 流式返回 token。

若模型发起工具调用，只允许操作 includeInAI=true 且非只读的根目录；read_file/list_dir/write_file 都经过 path.guard。

写文件后通过 Watcher 或直接事件通知前端刷新编辑器；若文件有未保存修改，提示冲突。

# 6. 安全与本地服务边界
只监听 127.0.0.1，不暴露局域网。

启动时生成随机 auth token，前端通过 URL 或 cookie 携带；所有 API 校验 token，防止其他网页调用 localhost 服务。

所有文件操作基于 rootId + relPath，后端用 realpath 解析后确认仍在授权根目录内，拒绝 ../、符号链接逃逸。

browse 接口仅返回目录列表，不读文件内容；仍要求 token。

只读根目录在 API 层拒绝写入；AI 工具调用同样受约束。

写操作可配置二次确认（尤其 AI 写文件）。

# 7. 打包与分发
用 pkg 或 nexe 把 Fastify 服务 + 前端静态产物 打包为单可执行文件：

启动时：读取/创建用户配置目录 → 生成 token → 启动本地服务 → 自动打开浏览器 http://127.0.0.1:端口/?token=...。

目标用户无需安装 Node.js，双击即可使用。

工作目录由用户在右侧面板添加，路径指向其本机磁盘；程序升级只替换可执行文件，配置保留。

可选提供 --port、--no-open 参数，便于高级用户集成。

# 8. 设计要点总结
需求	架构落点
右侧设置多个工作目录	WorkspaceService 多根模型 + 右侧 WorkspaceRootsPanel
左侧显示文件夹/文件列表	多根分组、懒加载 FileTree
中间可编辑	CodeMirror 6 + 标签页 + dirty 状态
三块可拖拽	react-resizable-panels + autoSaveId
两侧可收起、类似 IDEA	collapsible Panel + 工具窗口标题栏/快捷键
AI 对话框	SSE 流式 + 上下文构建 + 受控工具调用
本地目录访问	Node.js 后端 fs + path.guard + 本机 token
分发	pkg 单可执行文件，浏览器访问 localhost
这套架构把“多工作目录”和“可拖拽可折叠三栏”作为一等公民，同时保持了 Node.js 全栈在文件操作和 AI 流式集成上的工程优势。

