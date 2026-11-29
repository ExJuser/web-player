# Local Web Player（本地 Web 播放器）

一个运行在浏览器里的本地视频播放器与个人媒体管理应用，基于 React 19 + TypeScript + Vite。选择本地文件夹或拖入文件即可扫描并播放视频，播放进度、收藏、标签、备注等数据保存在项目目录下，**视频文件不会上传到任何远程服务器**。

除了视频播放，项目还扩展了看图（图片媒体库）、演员视图、观看统计、AI 字幕问答、高能片段识别等能力，适合个人本地媒体库的整理与观看。

## 功能特性

### 视频播放

- 支持格式：`.mp4` `.webm` `.ogg` `.mov` `.m4v` `.mkv`；字幕 `.srt` / `.vtt`
- 字幕自动匹配：按影片文件名匹配同目录字幕；同目录 `-translated` 中文字幕自动关联为只读的"中文字幕"系统标签
- 外挂字幕（`.srt` / `.vtt`）：选择、切换、显示与字号 / 字体 / 字重样式；容器内字幕轨不提取（`PGS` / `VobSub` 等图片字幕同理）
- 播放模式：顺序播放、单集循环、列表循环、随机播放、只看收藏
- 倍速、音量、静音、画中画、全屏、影院模式、画面旋转、快捷键自定义
- 播放进度保存与断点续看；隐私模式一键快速隐藏播放内容；浅色 / 深色主题

### 交互层

- **命令面板（Ctrl / Cmd + K）**：把导航、播放、整理、字幕 / AI、看图、系统设置等 80+ 个入口注册到统一动作总线，支持关键词、拼音全拼与首字母检索、最近使用排序；不可用的命令仍会列出并显示原因，命令本身也带兜底守卫
- **自然语言命令**：输入一句话交给本地服务代理（DeepSeek）解析成候选命令集合内的一条，可带时间参数（"跳到 12:30"）或文本参数（"搜孤独摇滚"）；模型返回的 id 必须命中候选列表，否则整条丢弃，不展示自由文本解释
- **时间轴工作台**：在既有 34px 时间轴内新增"AI 摘要锚点"信息带（不改变轨道高度、不额外遮挡画面）；高能与剪辑标记支持拖动两端调整边界、拖动中段整体平移，松手才写库；鼠标悬停显示片段 / 锚点摘要
- AI 摘要锚点的时间由客户端用字幕文本反推，界面上明确标注"AI 推断"，不冒充模型输出的时间戳

### 媒体库与首页

- 通过 File System Access API 选择本地文件夹（浏览器媒体库），或为媒体库配置服务端可读的本机路径（`localPath`）由本地服务扫描
- 全局媒体库：多个媒体根合并为一个播放列表、搜索索引、进度、收藏与标签
- 首页：继续观看（按已保存进度精确取断点帧）、最近观看、收藏 / 稍后看、全局搜索实时浮层（含搜索历史）、媒体库卡片
- 片库：独立封面墙（2:3，桌面约 7 列），滚到底自动加载下一批（同时保留「加载更多」按钮）；按媒体库 / 标签 / 演员 / 观看状态 / 刮削状态 / 站点评分筛选（站点评分来自 Amane 刮削写进 NFO 的 `<rating>`，0–5 分制换算成 0–10 显示），作品详情抽屉复用现有元数据、站点评分、标签、演员与刮削动作
- 搜索历史：搜索框空着且聚焦时展开最近 20 条关键词（首页浮层与播放器侧边搜索共用），点标签回填重搜、可就地确认清空；只记"真的打开了结果"与显式发起的搜索，落 localStorage 不改 sqlite 偏好
- 排序（文件名 / 演员名称 / 站点评分 / 修改时间 / 大小 / 发行日期 / 播放时长与播放统计）、收藏筛选、播放列表分页
- 标签系统：手动标签、标签合并与统计、标签探索；影片备注（站点评分只读展示）
- 兼容性处理：ffprobe 探测编码 / 容器兼容性；对可安全 remux 的文件（如 H.264 + AAC/MP3 的非友好容器）生成兼容 MP4；HEVC、10-bit、DTS/TrueHD 等需转码的格式只提示、不处理

### AI 与在线能力（本地服务代理）

- AI 字幕摘要与字幕问答、无剧透回顾（DeepSeek，流式输出）
- AI 标签合并建议
- 命令面板自然语言意图解析（`/api/ai/command/intent`，只在候选命令内选择）

### 创作与处理

- 长任务可观测：兼容 MP4 生成、缩略图生成、媒体库扫描、元数据刮削各自带 done/total，可暂停 / 取消（失败项可重试），异常有可见出口
- 缩略图：浏览器端生成 + 服务端 ffmpeg 生成，磁盘缓存 + 内存 LRU

### 看图模式

- 独立于影片媒体库的图片媒体库：可手动添加多个本地文件夹并合并展示，新增目录为追加模式
- 分页 / 窗口化渲染，避免一次性渲染全部图片；按需创建并回收 blob URL（封面、当前页、可见缩略图）
- 连续阅读（竖向）：方向键单次滚动当前视口高度的 5%，按住方向键逐帧连续滚动
- 图片删除：应用内确认弹窗，只用 `queryPermission` 检查权限；无权限时保留媒体库身份并支持逐库重新授权
- 图片标签、收藏、标记已读 / 重读、搜索、统计

### 演员视图与统计

- 演员视图：解析同目录 NFO（演员名、别名）、演员封面与发现；缩略图统一 800:538 容器
- 观看活动：观看日历（月度网格）、最近观看统计、观看时长趋势
- 特殊洞察：特殊媒体库的播放统计（播放过 / 数量 / 发射 / 活跃度）

## 技术栈

- 前端：React 19、TypeScript、Vite 7、lucide-react、opencc-js（简繁转换）、pinyin-pro（拼音排序 / 搜索）
- 后端：Node.js 原生 http/https、`node:sqlite`（本地存储）、ffmpeg / ffprobe（可选，子进程调用）
- 测试：`node --test`

## 环境要求

- Node.js ≥ 22.12（推荐 24；本地存储使用 `node:sqlite`，Node 22.5+ 可用，23.4+ 起无需实验标志）
- npm（项目只使用 npm，锁文件为 `package-lock.json`）
- 现代浏览器：推荐 Chromium 系（Chrome / Edge）。目录选择与持久化目录访问依赖 File System Access API（`showDirectoryPicker`），并非所有浏览器都支持
- 可选外部依赖：
  - ffmpeg / ffprobe：兼容性探测、服务端缩略图（媒体库需有服务端可读路径）

## 快速开始

```bash
npm install
npm run dev
```

Windows 用户也可以直接双击根目录的 `start.cmd` 一键启动（自动检查 Node 版本、首次自动装依赖、启动后自动打开浏览器）。默认绑定 `0.0.0.0`，局域网内其他设备可通过打印的局域网地址访问；若只想本机访问，运行 `start.cmd --local`。

默认地址 `http://127.0.0.1:3001`（端口在 `config/app.json` 的 `server.port` 配置）。

### 打包为便携版目录（托盘程序）

如果不想让目标机器装 Node，可以生成 Windows 便携版：

```bash
npm run package:exe
```

产物是 `release/` 目录，而不是单个文件：

- `LocalWebPlayer.exe`：托盘启动器（约 20 KB，WinForms），双击后常驻托盘
- `LocalWebPlayer.Server.exe`：内嵌前端与本地服务的 SEA 程序（约 90 MB），由启动器隐藏启动
- `config/app.json`、`.env.local.example`、`README.txt`

关闭浏览器窗口不会停止服务；请使用托盘菜单的“打开 Web UI / 打开数据目录 / 打开设置文件 / 打开日志目录 / 重启服务器 / 退出 Local Web Player”。默认数据目录是启动器所在目录；如果 `release/` 位于源码项目内（打包脚本会在项目根目录写 `.local-web-player-project` 标记），启动器会向上找到项目根目录，直接使用现有的 `config/app.json` 与 `.local-web-player-data/`。把 `release/` 单独复制到别处后标记不存在，就使用自身目录；也可以用 `--root` 强制指定。

打包脚本只支持 Windows；它先走 `npm run build`，再把服务端打成 SEA，最后用系统自带的 `csc.exe` 编译托盘启动器。默认监听 `0.0.0.0`，可用 `LocalWebPlayer.exe --local` 只允许本机访问。目标机器需要 Windows 自带的 .NET Framework 4.x（Windows 10/11 默认包含）来运行托盘启动器；服务端本身是 Node SEA，不需要安装 Node。目标机器没有 ffmpeg 时，可把 `ffmpeg.exe` / `ffprobe.exe` 放到启动器同目录的 `tools/ffmpeg/bin/`，启动时会自动加入 PATH。

使用步骤：

1. 打开应用，在首页添加媒体库：选择浏览器文件夹，或为已有媒体库配置本机路径（`localPath`）
2. 等待扫描完成，从播放列表选择视频播放
3. 可按需加载字幕、标记高能片段、查看 AI 摘要等
4. 看图模式从首页"看图"入口进入，可单独添加图片媒体库

## 常用命令

| 命令 | 说明 |
| --- | --- |
| `npm run dev` | 启动 Vite 开发服务器（绑定 127.0.0.1，端口见配置） |
| `npm run build` | `tsc --noEmit` 类型检查 + Vite 生产构建到 `dist/` |
| `npm run preview` | 本地预览生产构建（本地 API 同样可用） |
| `npm run package:exe` | 打包 Windows 便携版到 `release/`（托盘启动器 + SEA 服务端；`--skip-build` 可复用现有 `dist/`） |
| `npm test` | 运行 `node --test` 单元测试 |
| `npm run benchmark:large-library` | 大媒体库性能基准 |

## 配置

### config/app.json

本地服务端口与媒体根配置（`config/app.json` 已被 git 忽略，属于个人数据）。示例：

```json
{
  "server": { "port": 3001 },
  "media": {
    "roots": [
      { "id": "anime", "label": "Anime", "path": "D:\\Media\\Anime" }
    ]
  }
}
```

浏览器添加的媒体库保留浏览器文件夹名在 `path` 中；如需让本地服务使用 ffmpeg / ffprobe，请为其配置服务端可读的 `localPath`（可在应用内"配置本机路径"对话框设置）：

```json
{
  "id": "anime",
  "label": "Anime",
  "path": "Anime",
  "source": "browser",
  "localPath": "D:\\Media\\Anime"
}
```

### 环境变量（.env.local）

AI 与联网功能通过本地服务代理调用，密钥只保存在本机环境文件，不会暴露给浏览器。在项目根目录创建 `.env.local`：

```text
# AI（字幕摘要 / 问答 / 回顾 / 标签建议）
DEEPSEEK_API_KEY=your_api_key
DEEPSEEK_BASE_URL=https://api.deepseek.com
DEEPSEEK_MODEL=deepseek-chat
```

> 应用只把"是否已配置"这类状态暴露给浏览器，不会下发 token 或请求头。

## 数据存储与隐私

- 视频文件只从你选择的文件夹 / 文件播放，**本应用不会上传视频**
- 播放进度、收藏、标签、备注、偏好、观看活动、缩略图、AI 缓存、兼容 MP4 等保存在项目目录 `.local-web-player-data/`：
  - `web-player.sqlite`：进度、收藏、标签、备注、偏好、观看记录等（`node:sqlite`）
  - `thumbnails/`：视频缩略图缓存；`actor-covers/`：手动演员封面；`amane-actor-covers/`：Amane 演员头像缓存
  - `ai/`：AI 缓存
  - `compatible-media/`：兼容 MP4 产物
- 不会向所选媒体文件夹写入进度 / 收藏 / 偏好 / 缩略图
- 最近使用的文件夹句柄存于浏览器 IndexedDB（浏览器不提供可序列化的文件系统句柄格式）
- 应用必须通过 `npm run dev` / `npm run preview` / `npm run package:exe` 产出的程序启动，本地项目数据 API 才能写入 `.local-web-player-data/`；直接打开构建后的 HTML 无法持久化数据

## 本地 API（server/）

本地服务以 Vite 插件形式实现（`vite.config.ts` 注册 `playerDataApiPlugin`），在 dev / preview 时挂载 `/api/*` 接口，覆盖：媒体库与看图扫描、播放数据读写、媒体探测与兼容 remux、元数据刮削任务、AI 摘要 / 问答 / 回顾、缓存状态与清理、缩略图服务等。

打包后的便携版使用同一份 `playerDataApiPlugin`，由 `server/standaloneServer.mjs` 挂到原生 http server 上；静态页面从 SEA 内嵌资源读取，开发时的 `dist/` 与打包后的资源语义一致。托盘启动器只负责隐藏启动服务端、轮询就绪与转发退出，不复制任何 API 逻辑。

## 目录结构

```text
.
+-- config/
|   +-- app.json              # 端口与媒体根配置（git 忽略，个人数据）
|   +-- app.example.json      # 配置示例
+-- launcher/
|   +-- LocalWebPlayerLauncher.cs  # WinForms 托盘启动器（隐藏启动服务端、菜单、优雅退出）
|   +-- app.ico                    # 启动器与托盘图标
+-- scripts/
|   +-- dev-server.mjs        # Vite 包装：按配置绑定 127.0.0.1:port
|   +-- package-exe.mjs       # 打包便携版（构建 + esbuild CJS + SEA 注入 + csc 编译托盘壳）
|   +-- performance-baseline.mjs / large-library-fixtures.mjs   # 大媒体库基准
+-- server/                   # 本地 Node 服务端（.mjs，Vite 插件形式）
|   +-- playerDataApiPlugin.mjs   # /api/* 本地 API 插件
|   +-- standaloneServer.mjs      # 便携版 http 服务（API + 静态资源 + 托盘控制接口）
|   +-- standaloneMain.mjs        # SEA 入口（CJS 打包，不能有顶层 await）
|   +-- staticSite.mjs / seaRuntime.mjs / portGuard.mjs
|   +-- sqliteStorage.mjs         # SQLite 存储（node:sqlite）
|   +-- mediaRoots.mjs            # 媒体库 / 看图扫描、NFO 解析
|   +-- mediaCompatibility.mjs    # ffprobe 探测、兼容 MP4 remux
|   +-- videoThumbnailService.mjs # 服务端视频缩略图
|   +-- deepSeekClient.mjs / aiLibraryService.mjs / aiStreamCache.mjs
|   +-- metadataScrapeTaskQueue.mjs / cacheStatus.mjs ...
+-- src/                      # 前端（React 19 + TS）
|   +-- App.tsx               # 主应用：路由、状态编排、控制器挂载
|   +-- main.tsx / styles.css / responsive.css
|   +-- playerTypes.ts / playerStorage.ts / playerUiState.ts / playerConstants.ts
|   +-- useXxxController.ts   # 各功能控制器 hook（AI、看图等）
|   +-- *Section.tsx / *Dialog.tsx / *Card.tsx   # 各视图与组件
+-- tests/                    # node --test 单元测试（server 模块 + 前端逻辑）
+-- docs/                     # 架构、接入与基准文档
+-- public/                   # 静态资源（favicon 等）
+-- index.html / vite.config.ts / package.json
```

## 测试

```bash
npm test
```

测试位于 `tests/`，覆盖服务端模块（媒体库扫描、sqlite 存储、AI / 混剪、兼容性等）与前端逻辑（播放器状态、标签、缩略图、看图运行时等）。

## 注意事项与已知限制

- 目录选择依赖浏览器对 `showDirectoryPicker` 的支持；浏览器媒体库授权失效时需要重新授权（看图模式支持逐库重新授权）
- 某些媒体格式可能取决于浏览器内置编解码器；无法直接播放时可用兼容 MP4 生成（仅限可安全 remux 的文件）
- 大文件夹扫描与缩略图生成可能较慢；扫描结果与缩略图均有缓存
- `node:sqlite` 需要较新 Node 版本；AI 功能需要配置对应密钥
- 托盘启动器与服务端 exe 均未做代码签名，Windows SmartScreen 可能提示“未知发布者”；这是直接用 `node.exe` 注入 SEA blob 的预期表现

## License

暂未包含 License 文件。发布前请补充许可证。
