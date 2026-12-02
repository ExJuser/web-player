# Project Rules

> 本文件只放跨领域的常驻硬约束与索引；分领域细则在 `docs/agents/`，动到某个领域前先读对应文档。

## 工作流

- 计划与说明优先用中文；读取含中文的文件显式用 UTF-8。
- 完成需求或修 bug 后提交 git；PowerShell 分步执行命令，不用 `&&`。
- **每次提交后都要重新编译打包**：先 `Get-Process -Name 'LocalWebPlayer*' -ErrorAction SilentlyContinue | Stop-Process -Force` 释放 `release/` 里的 exe，再 `npm run package:exe`，最后启动 `release/LocalWebPlayer.exe` 并确认 `http://127.0.0.1:3001/api/local-config` 返回 200。打包失败先怀疑文件被占用（`EPERM … unlink … LocalWebPlayer.Server.exe`）。`release/` 不提交，产物哈希与重启状态写进当次汇报；细则见 `docs/agents/packaging.md`。
- 未经用户明确要求，不做浏览器检查或过度验证；UI 改动只做静态自检。
- 日志写根目录 `logs/`；运行时缓存、分片、临时文件写 `.local-web-player-data/` 对应分类，禁止系统临时目录与用户目录（尤其 C 盘）；测试脚本的隔离临时目录除外。
- `npm run build` 必须走 `scripts/build.mjs`（本机 esbuild 在 `os.tmpdir()` 建目录删不掉，裸 `vite build` 报 `remove …: Access is denied`）；日常开发用 `start.cmd`（`vite dev`，端口取 `config/app.json`），只有 `npm run preview` 读 `dist/`。
- 仓库混用 CRLF/LF：整文件重写会统一成 CRLF，部分测试按含 `\n` 的源码字面量定位（如 `tech-debt-guard-contract.test.mjs`）；改完 `src/App.tsx`、`src/styles.css` 跑全量 `node --test`，必要时转回 LF。
- 全量测试走 `npm test`（含 `--test-timeout=120000`）；卡住先查残留的 `node --test` 或投屏/ffmpeg 进程，不要并发第二轮。
- 新建工作树后 `apply_patch` 必须确认目标路径在工作树内；完成后询问是否合并回主分支并删除工作树与分支。
- `rg` 搜含括号等正则特殊字符时用固定字符串或拆成多次简单搜索。

## 分领域细则（动到该领域前先读）

| 领域 | 文档 |
| --- | --- |
| 开发服务器、API 热加载、端口探测、dev server 崩溃 | `docs/agents/dev-server.md` |
| 打包 exe、SEA 资源、托盘启动器、静态资源、提交后重打包 | `docs/agents/packaging.md` |
| 播放器、首页、片库、演员档案、缩略图、命令面板、投屏、看图 | `docs/agents/ui.md` |
| 扫描、媒体根目录、播放兼容判定、番号与标签持久化、库外清理 | `docs/agents/media-library.md` |
| 长任务、服务端任务队列、客户端嗅探、本地缓存清单 | `docs/agents/long-tasks.md` |

## 每次改动都要守的硬约束

- 禁用原生 `alert`/`confirm`/`prompt`；确认、错误、权限提示用应用内弹窗或就近状态；删除、全局屏蔽、覆盖、放弃下载这类操作必须有应用内确认或就地撤销。
- React state updater 必须纯函数（不改 ref 或外部状态）；设置 `isScanning` 的扫描函数在函数内用 `finally` 复位；用 runId/取消标记丢弃旧异步结果的 effect 不把 `loading` 当可跳过的终态。
- 新增用户入口必须同时注册到 `src/commandRegistry.ts`；不可用时保留条目并给 `disabledReason`。
- 同一判定只写一份：跨层复用的口径放进具名模块由各处 import（番号在 `src/videoAvidCore.mjs`、缩略图契约在 `shared/thumbnailCacheContract.mjs`、服务端接口路径在 `src/mediaRevealClient.ts`、本机路径在 `src/mediaPathUtils.ts`），禁止复制正则或另写一份。
- `label`、Tag、演员显示名都是可重复的元数据，不能当唯一标识；持久化关联用归一化 key、`videoId` 或全局 id。
- 长任务 / 批处理 / 缓存 / 筛选类改动自检四问：看得到在动（有 `done/total`，不是只转圈）、能自己退出（暂停/取消/重试 + 注册命令）、数字不撒谎（口径与真实状态一致）、异常有出口（可见、可重试、可恢复）。
- 播放器常驻顶部控件不得覆盖画面；"画面出不来"走 `PlayerStageNotice`，判定用服务端 `containerUndemuxable`、元素 `error` 事件、`isVideoTrackUndecoded` 三个口径，不按扩展名猜。
- 不暴露原生滚动条（滚动区用项目自定义样式）；不用 `input[type=file][webkitdirectory]` 选目录，用 File System Access API，不支持时给应用内提示。
- 依赖 `ffmpeg`/`ffprobe` 前先确认 `source !== "browser"` 或存在已验证的 `localPath`，不让入口可点后才报错。

## 维护本文档

- 新规则并入 `docs/agents/` 对应文件；AGENTS.md 只保留跨领域硬约束与索引，不写事故叙事与实现细节（"为什么会这样"写进对应文档首行）。
- 新领域先建 `docs/agents/<领域>.md`，再在索引表加一行。
