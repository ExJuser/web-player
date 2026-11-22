# Project Rules

## 工作流

- 后续计划和说明优先用中文。
- 读取含中文的项目文件时显式使用 UTF-8。
- 完成任何需求开发或 bug 修复后提交 git；PowerShell 中分步执行命令，不使用 `&&`。
- 除非用户明确要求验证或浏览器检查，否则严禁过度验证、严禁打开浏览器检查；UI 改动默认只做静态自检。
- 将用户纠正过的项目规则继续记录到 `AGENTS.md`，但要合并归类，避免流水账。
- 新建工作树后，`apply_patch` 必须确认目标路径在新工作树内；完成后询问是否合并回主分支并删除工作树和分支。
- 使用 `rg` 搜索包含括号等正则特殊字符的内容时，优先用固定字符串或多次简单搜索。
- 项目运行、调试和性能分析产生的日志文件统一输出到根目录的 `logs/`，禁止直接写入项目根目录。
- 生产运行时生成的缓存、分片和临时工作文件统一放在项目根目录的 `.local-web-player-data/` 对应分类下，禁止使用系统临时目录或用户目录（Windows 下尤其不能写入 C 盘）；测试和一次性基准脚本的隔离临时目录除外。
- `npm run build` 必须走 `scripts/build.mjs`（已挂在 `package.json` 上），不要退回 `tsc --noEmit && vite build` 裸命令：本机 esbuild 会在 `os.tmpdir()`（C 盘 Temp）里建 `esbuild-<随机串>` 目录并删不掉，`vite build` 直接以 `[vite:esbuild-transpile] remove …: Access is denied` 失败；脚本把 `TMP`/`TEMP` 指到 `.local-web-player-data/build-tmp` 才构建得出来。日常开发不需要构建——`start.cmd` 跑的是 `vite dev`（端口取 `config/app.json`），前端源码由 dev server 直接服务并走 HMR，只有 `npm run preview` 才消费 `dist/`。
- 仓库里同一文件可能混着 CRLF 与 LF；整文件重写会把行尾统一成 CRLF，而部分测试用含 `\n` 的字面量按源码文本定位（如 `tech-debt-guard-contract.test.mjs` 找 `if (\n        !currentVideo`），行尾被改写后这些测试会以"应能定位…"失败。改完 `src/App.tsx`、`src/styles.css` 这类被测试读取的源码文件后要跑全量 `node --test`，必要时把文件转回 LF。
- 全量测试统一走 `npm test`（脚本已带 `--test-timeout=120000`）。全量卡住时先查是否有旧的 `node --test` 子进程或挂起的投屏/ffmpeg 测试进程占着资源，不要并发再起一轮；确认没有残留后再复跑。

## 开发服务器与 API 热加载

- `vite.config.ts` 不得再静态 import `server/playerDataApiPlugin.mjs`：它一进 vite 的 config 依赖，改任何 `server/**`、`shared/**`、服务端用的 `src/*Core.mjs` 都会 `restartServer()` → `server.close()` → 客户端收到 `vite:ws:disconnect` → 轮询到服务恢复后 `location.reload()`（"改一行就整页刷新、agent 干活时整个项目不可用"就是这么来的）。现在由 `scripts/devApiRuntimePlugin.mjs` 把这些文件从 `configFileDependencies` 摘掉，并在同一个进程里换一份 API 运行时：不关 http server、不断 websocket、不刷新页面。
- 判定口径集中在 `scripts/devApiRuntimePlan.mjs`（纯逻辑，别在运行时或 vite 胶水里再写一份）：哪些文件算运行时模块（`server/**`、`shared/**`，加上真的进了服务端依赖图的 `src/*.mjs`）、变更合并窗口、以及"现在能不能换运行时"。`src/` 不能整目录监听——前端组件改动不该把服务端运行时换掉，那会收掉正在跑的任务。
- 换运行时的机制在 `scripts/devApiRuntimeReload.mjs`：靠 `module.registerHooks()` 按**代次**给依赖图追加查询串，只重新 import 入口会让嵌套 import 命中上一代缓存（叶子模块的改动就不生效）。运行时只拿到一个假 server（它只用到 `middlewares.use()` 与 `httpServer.once("close")`），收尾仍旧走它自己挂在 close 上的那段（交接任务所有权、杀子进程、关投屏），不要在运行时里另开一条收尾路径。
- 换之前先问运行时"现在有什么活"（`describeDevRuntimeWork` 只报事实，判定只有一份）：影片处理任务在跑/取消中、或库外清理正在删文件时**排队等待**，任务空闲后自动补上这次热加载；投屏不阻塞（投屏会话可能连着几小时），只在日志里说明会断开电视。装载失败（保存写了一半的语法错误）必须保留上一份运行时继续服务，失败记进日志与状态接口，改好文件后自动恢复。
- 壳文件（`scripts/devApiRuntime*.mjs`、`vite.config.ts`）仍走 vite 整机重启，这是有意的：壳没法热加载自己；改完它们要接受一次重启。
- 同一个 `dataRoot` 的 `LocalDataSqliteStore` 在进程里只留一份（`resolveProcessLocalDataStore`）：sqlite 句柄不会因为对象被回收而关闭，每代新开一个就是泄漏，共享实例还免掉了换代后重跑建表与迁移。换代后 `server/*.mjs` 是另一份模块实例，这类登记表挂 `globalThis`。
- 热加载状态用 `GET /api/dev/runtime-status` 查（仅回环地址）：当前代次、上一次换运行时的时间与耗时、正在等什么、上一次为什么失败。
- `npm run dev` / `preview` 启动前必须先用 `server/portGuard.mjs`（`scripts/devServerPortGuard.mjs` 只是再导出）探测 `127.0.0.1:<server.port>`：被别的程序占用就打印端口冲突（带占用者的 HTTP 状态码，例如 426）并退出，不要让它继续启动。Windows 上别的程序只绑 `127.0.0.1` 时 vite 仍能"成功"绑 `0.0.0.0`，于是它打印的 Local 链接会连到那个程序，"打开首页显示 Upgrade Required"就是这么来的；同理，判断端口占用只能 connect 试连，不能试绑（SO_REUSEADDR 下第二次 bind 也会成功，会误判成空闲）。

## 打包为可执行程序

- `npm run package:exe` 必须走 `scripts/package-exe.mjs`：先跑 `scripts/build.mjs`，把 `server/standaloneMain.mjs` 用 esbuild 打成 CJS，收集 `dist/**` 与 `assets/shaders/**` 作为 SEA assets，用 postject 注入到 `node.exe` 的副本，产物是 `release/LocalWebPlayer.Server.exe`；再用系统 `csc.exe` 把 `launcher/LocalWebPlayerLauncher.cs` 编译成 `release/LocalWebPlayer.exe` 托盘启动器。`release/` 已被 git 忽略，不要提交二进制。
- 便携版是**目录**不是单文件：`LocalWebPlayer.exe`（WinForms 托盘壳，GUI 子系统）+ `LocalWebPlayer.Server.exe`（SEA 服务端，Console 子系统）+ `config/`。不要试图只改 PE 子系统来去掉控制台：那样没有托盘、退出入口和错误提示，启动失败只能去任务管理器。
- **SEA 入口只支持 CJS**：`server/standaloneMain.mjs` 及其依赖图里不能出现顶层 `await`；也不要新加 `import.meta.url`/`import.meta.dirname` 依赖，CJS 打包后它是空的（`server/processRunner.mjs` 已改成 `setProcessDefaultCwd()` / `LOCAL_WEB_PLAYER_PROJECT_ROOT` 兜底，构建脚本另有 define+banner 防御）。需要项目根就显式从 `runStandalone` 传下去。
- 静态资源口径只有一份在 `server/staticSite.mjs`（磁盘与 SEA 内嵌共用）：`assets/` 长缓存、其余 `no-cache`、ETag/304、目录穿越拒绝、只接受 GET/HEAD。打包后 dist 从 SEA 资源表按需读进内存，不复制到 `.local-web-player-data/`；着色器仍解压到 `<root>/assets/shaders`，因为 `server/casting/castEnhancementShaders.mjs` 按这个路径硬读，解压标记 `.local-web-player-data/runtime-shaders.json` 按 buildId 失效。
- 独立服务与 dev server 必须挂同一份 `playerDataApiPlugin`（`server/standaloneServer.mjs` 只提供 `{ middlewares.use, httpServer }` 假 server），不要为 exe 另写一套 API；关停时走插件自己的 `httpServer.once("close")` 收尾（任务所有权、ffmpeg 子进程、投屏），不要直接 `process.exit`。
- 托盘启动器只负责隐藏启动服务端（`UseShellExecute=false` + `CreateNoWindow=true`）、轮询 `/api/local-config`、托盘菜单和转发退出，不要在启动器里复制 API、扫描或清理逻辑。服务端优雅退出接口是 `POST /api/standalone/shutdown`，只接受回环地址和 `X-Standalone-Token`；token 由启动器随机生成、经 `LOCAL_WEB_PLAYER_CONTROL_TOKEN` 传给子进程，服务端读完后必须从自己的 env 删除（避免 ffmpeg 子进程继承），再走同一条 `close + 300ms` 收尾。
- 默认数据目录的判定只有一份，在托盘启动器 `ResolveDefaultRoot()`：从启动器目录向上最多 4 层查找 `.local-web-player-project` 标记，找到就用该目录，否则用启动器目录；`--root` 始终最高优先。打包脚本必须在项目根写入这个标记，`.gitignore` 已忽略它。不要改成按 `package.json` 名字或 `config/` 是否存在去猜，否则独立分发的 release 会误读上层目录。
- .NET Framework 的 `ProcessStartInfo.EnvironmentVariables` 在环境里同时存在 `NO_PROXY` 与 `no_proxy` 时会抛“已添加项”；不要用它注入 token，改为父进程 `Environment.SetEnvironmentVariable` 后立即 `Process.Start`，再在 `finally` 恢复。
- 便携版把 `<root>/tools/ffmpeg/bin` 在启动时排到 `process.env.PATH` 最前（`prependBundledToolPath`），ffmpeg/ffprobe 的探测与子进程共用这一份 PATH；不要在业务模块里另写工具路径解析。
- 打包最后必须把 `release/` 设为 High 完整性（`icacls <release> /setintegritylevel High /T`）。本仓库根目录在 DSH 沙箱下带 Low 标签，`release/` 会继承它，启动器会被 Windows 以低完整性启动，无法向高完整性 Explorer 注册 `NotifyIcon`——现象正是“启动器和服务端都在跑，但托盘里没有图标”，且 `NotifyIcon.Visible` 仍为 true。High 标签不会提权，普通环境下进程仍按父进程完整性启动；`setReleaseIntegrity()` 失败只告警，不要因此中断打包。
- 冒烟测试：`release/LocalWebPlayer.exe --root <临时目录> --smoke-test` 走完整的隐藏启动 → 就绪 → 优雅退出（`--smoke-test` 仅用于构建验证，不写进用户文档）；`release/LocalWebPlayer.Server.exe --root <临时目录> --port 0 --no-open` 验证 API、静态资源与重复实例检测。不要占用用户正在用的 3001。


## UI 与浏览器交互

- 移除播放器顶部入口时只影响播放器视图，不要同时删除首页的“看图”“新增媒体库”“本地缓存”入口。
- 播放器常驻顶部控件不得覆盖视频画面；需要压缩空间时使用画面外的紧凑信息轨，只有用户主动展开的临时面板可以覆盖画面。
- 画面不能看的原因与补救操作放在画面区中央，走 `PlayerStageNotice`（和投屏、画中画同一套卡片），不要塞进播放设置弹层：那里用户不会为了黑屏去翻。只有"文件本来能播、只是索引/时间戳要修"这类维护动作才留在播放设置里。判定依据用服务端 ffprobe 给出的 `containerUndemuxable`，不要在前端按扩展名再猜一遍；编码层面的 `unsupported`（HEVC/10-bit）不能断言"播不了"，用户机器上可能有硬解。所以"画面出不来"有三个口径，缺一个就会有用户卡在纯黑屏上：容器不解封装（ffprobe 预判）、媒体元素报错（`error` 事件）、**引擎实测有视频轨却解不出画面**（`isVideoTrackUndecoded`：ffprobe 说有视频轨 + 元素 `readyState >= HAVE_CURRENT_DATA` 却 `videoWidth === 0`）。第三个口径必须留着——Chromium 播 mpeg4/MPEG-4 Part 2 这类它没有解码器的文件时**完全不报错**（headless Chrome 154 实测：`error` 为 null、`readyState` 4、时间在走、音频照放、`videoWidth` 0、`totalVideoFrames` 0、`canPlayType('mp4v.20.9')` 为空），只靠前两个会让用户永远停在"有声黑屏且一句话都没有"（259LUXU-714.mp4 就是这么被发现的）。
- 播放器视图桌面双栏布局中，播放器边框需从紧凑顶栏下方连续延伸到与侧边播放列表对齐的底边；播放器边框与紧凑信息轨始终占满整个播放器列，不得为了"贴合视频宽高比"把它们收窄或居中（曾按视频比例给 `.player-frame`/`.player-top-rail` 写宽度并 `align-self: center`，竖屏影片下顶部操作栏和画面会缩成屏幕中间一条浮岛）。侧边列表宽度手动与自适应都封顶在 `playlistResizeMaxWidth`：竖屏影片不封顶时列表会被撑到 1500px 以上、条目卡片整片留白，封顶腾出的宽度交给播放器列，画面在列内按原始画幅居中显示。
- 禁用原生 `alert`、`confirm`、`prompt`；所有确认、错误、权限提示都使用应用内弹窗或就近状态。
- 全局提示条必须是固定定位的浮层，不能放进布局流（出现/消失会把整页内容推下去再弹回来）；进行中的状态（"正在扫描…"）只更新文案不弹提示，浮层默认 `pointer-events: none` 只让关闭按钮可点，避免挡住底层按钮。
- 播放器视图也要渲染全局提示条（`App.tsx` 里 `isNonPlayerViewVisible ? !isPhotoImmersive : !isPrivacyMode`）：`setMessage`/`notify` 的提示在播放器里只喂给"没有当前影片"的占位和空播放列表，不渲染这一层就等于所有播放器内动作都没有回执。播放器里它贴画面左下角（右下角是侧边播放列表底栏）并用 `.is-player-stage` 抬到控制条上方，让位高度由 App 实测控制条写到 `--player-control-bar-height`（收起状态的 5px 不采信，否则提示条会跟着控制条上下跳）；隐私模式（提示会带片名）与看图沉浸式阅读不显示。复制番号/演员名、片段边界调整这类离散回执走提示条，音量/倍速/快进这类连续反馈继续留在画面中央 OSD。
- 不暴露原生浏览器滚动条；滚动区域使用项目自定义滚动条样式。
- 不使用 `input[type=file][webkitdirectory]` 作为目录选择 fallback；目录选择使用 File System Access API，不支持时给应用内提示。
- 修复 UI 溢出时同时检查文本横向约束、换行策略、行高、高度和实际裁切方向；用户明确要求调高统计栏时，优先增加容器及子项高度。
- 移动端按钮同排问题要同时检查全局按钮宽度和 flex 子项收缩规则。
- 浅色/深色适配必须同时检查 `.app-shell.theme-light` 与 `:root[data-theme="light"]`。
- 自定义弹出菜单内的原生 `button` 必须显式设置背景色及禁用态，不能依赖浏览器默认按钮样式；深色与浅色主题都要覆盖。
- 标签输入触发大模型 API 查询时，在按钮或就近控件显示 loading 状态和动态图标。
- 演员档案与待归档片目使用无限滚动自动加载，不提供分页、页码或每页数量；不设“今日主档案/本批主档案”大卡，所有演员卡同规格。
- 演员档案的演员封面（卡片与档案首图）使用 2:3 竖幅，优先 Amane 演员头像；卡片网格按 240px 最小宽度自适应（一屏约 7 位），不要退回 4 列大卡；演员详情里的影片目录、待归档片目等影片缩略图仍使用 800:538，不跟着改。
- Amane 演员头像必须经服务端 `/api/player-data/actor-images/<id>` 代理并缓存到 `amane-actor-covers/`，不把外部图片 URL 或 token 下发浏览器；没有 Amane 头像时回退影片同名海报/截帧。
- 演员缩略图的留白区域使用当前明暗主题下的卡片正文背景色，不使用紫色渐变或同图柔化背景。
- 演员视图中由影片画面生成的缩略图使用 `object-fit: cover` 填满容器并允许裁切；同名图片和独立演员封面仍完整显示。
- 演员表弹窗里每一位演员都要能进自己的档案：档案按钮挂在各自行尾，不要把“查看演员档案”做成只指向第一位的一个出口；显示名与档案 id 按归一化 key 对齐，没收录档案的演员只保留复制。
- 首页“继续观看”区域高度使用 540px，并同步放大缩略图和右侧文字层级。
- 首页“继续观看”主标题使用影片文件名（去扩展名），不要把推断系列名或所在文件夹作为主标题；文件夹仅作为明确标注的辅助位置。标签允许自然换行并保留合理数量，不用过低上限制造无意义留白。
- 首页“继续观看”标为“断点”的画面必须按已保存播放进度精确取帧；普通代表性缩略图只能作为回退并标为“预览”，不能与断点时间组合造成误导。
- 首页“继续观看”加载断点画面时使用中性占位，不能先显示代表性缩略图再切换；断点图加载完成后淡入，生成失败才回退“预览”。
- 首页“最近观看”最多显示 10 条，不显示“查看全部”入口。
- 首页“收藏 / 稍后看”使用全宽横向内容带，“最近观看”置于下方；两者单卡宽度保持一致，桌面端均为半宽，移动端均为整行宽度。
- 首页搜索入口使用顶部居中的常驻输入框，桌面端最大宽度为 1150px，并用同宽且不受父容器裁切的浮层实时展示匹配结果（范围为全部已配置媒体库）；结果带 288×162px 的缩略图，标题、路径、标签、评价和评分字号需与大图协调，不要只跳转到播放器搜索框。
- 片库封面墙桌面约 7 列（1500/1280/1040/820/620 断点降到 6/5/4/3/2 列），使用无限加载：滚到底自动补一批，保留「加载更多」按钮作为键盘/兜底出口，不再提供页码、跳页或每页数量。屏外卡片不登记缩略图需求（`useVideoThumbnail` 的 `enabled`），否则滚几屏就会把几百张图塞进后台队列。
- 播放器侧边播放列表使用任一排序口径时，影片卡片必须展示该口径对应的字段值；字段缺失时也显示明确占位，保证排序结果可解释。
- 播放列表按番号分组只合并相邻影片，因此文件名排序必须把同番号排成连续块：比较口径要按番号聚块（块内再按文件名），不能被文件名开头的站点名/字幕组前缀拆散，否则同一个系列会出现多个分组标题。不要把分组改成跨位置全局收集，否则分组顺序与播放列表索引会错位。
- “演员名称”排序沿用同一套相邻分组：按**第一位演员**归组，同一演员的影片必须连续成块，没有演员的影片排末尾且不互相并组。不要为了让多演员影片出现在每个演员的分组里而复制播放列表条目——列表索引、播放队列、缩略图和分页计数都按唯一影片计数，复制会让它们一起错位；多演员的完整归属由演员视图提供。
- 影片卡片的操作菜单与详情箭头独立高亮，不通过整张卡片的悬停状态触发操作按钮高亮。

### 缩略图

- "哪些影片要缩略图"只能由渲染缩略图的组件通过 `useVideoThumbnail(video)` 登记（挂载 acquire / 卸载 release），禁止再在 `App.tsx` 或任何视图里维护手写清单。累计排行 Top 10 曾因为清单漏掉而空白了几个月，卡片看起来和"生成失败"一模一样。
- 缩略图失败不能由 `<img onError>` 直接写终态：统一调 `thumbnailScheduler.reportThumbnailImageError`（先自动修复一次），调度器按 2s/8s/30s 退避、三次后留原因；卡片要给警示与重试出口，后台任务行保留「重试失败项」。
- 缩略图目标尺寸必须保持偶数（当前列表 320×180、标准 960×540）。`src/playerConstants.ts` 与 `server/videoThumbnailService.mjs` 两处同改；`pad` 在 yuv420p 下不接受奇数目标尺寸。
- 清空"缩略图"缓存时必须调用 `invalidateThumbnailUrls()`，把客户端 store 里仍标记 ready 的 URL 失效并重新排队；只删盘会让整列表 404 后被误判成失败。
- 新增缩略图界面不要再改 App 的清单：用 `useVideoThumbnail` 或 `HomeCardThumbnail` 即可自动登记；不要在组件里直接读 `playlistThumbnailStore`（会绕过登记与失败自愈，`thumbnail-demand-contract` 测试会拦）。
- 服务端缓存/生成的查询口径只有一份：`POST /api/player-data/thumbnails/query` 批量回答 `ready/queued/rendering/failed` 并入队，客户端不要再逐张 `fetch` 成 blob 或逐张 POST `/generate`。旧运行时没有该接口时，客户端保留 60 秒的逐张兜底（`legacyThumbnailModeUntil`），保证先升级客户端不会整屏空白。
- 批量 query 的 `thumbnailId` 必须过 `sanitizeStorageId`（禁止 `../` 落盘），单批上限 200；失败要带 `reason/retryable`，环境类错误（源文件不存在、未绑定本机路径、无 ffmpeg）不自动重试。
- 服务端缩略图队列的并发/状态由 `videoThumbnailService` 的 `getStats/getStatus` 回答，并上报到 `describeDevRuntimeWork` 的 `thumbnailJobs`；不要再在路由里另建一份队列状态。
- 手动重试要同时清客户端退避与服务端失败记录（`POST /thumbnails/retry`），否则服务端 3 秒失败窗口会把刚放回队列的项又答成 failed。
- 缩略图缓存版本与键哈希只在 `shared/thumbnailCacheContract.mjs`：客户端槽位 id、服务端诊断覆盖率共用这一份，禁止再在两端各写版本字符串。覆盖率要按"当前片库扫描结果 × 缓存目录实际文件"算，不能拿目录文件数冒充（历史文件/别的 id 会把它算高）。

- 原生视频字幕 `::cue` 的可配置字号、字体和粗细使用明确的宿主类与静态 CSS 规则，不通过 CSS 自定义属性传值。字幕字号必须**同时**下发到 `::cue` 与 `::-webkit-media-text-track-container`：Chromium 会用系统字幕外观现场生成一张 UA 样式表 `video::cue { font-size/color/background-color/font-family/text-shadow }`（`CSSDefaultStyleSheets::EnsureDefaultStyleSheetsForElement`），页面样式连 `!important` 也压不过它，这些属性在 Chrome/Edge 里整条失效（`font-weight`、`visibility` 不受影响，所以表现是"只有粗细能调"）；只有 text track 容器没被那张表覆盖，字号挂在容器上才真的生效。少了容器那份，就会退回"内封字幕加载后调不了字号"。
- 片段缩略图按各片段时间点独立取帧，不能让同一影片的多个片段重复使用影片级代表图。
- 片段列表分页复用影片列表分页交互与 UI，包括页码跳转、跨页按钮和每页数量选择。
- 片段连播的“正在播放”状态放在片段面板标题栏，不在分页下方单独占用底栏。
- 片段连播以整个媒体库为队列范围，不局限当前影片；高能片段需支持跨影片连续播放及跨影片跳段。
- 修复大屏端投屏进度时，必须检查实际媒体容器的时长索引、HTTP 文件长度与 Range 支持；不能仅补 DIDL 时长或用网页/服务端估算进度代替电视端进度修复。
- 所有 DLNA 投屏会话必须能在首页/顶栏「后台任务」里看到并手动断开：网页异常中断后服务端会话仍在推进、电视还在播，只回一句“该设备已有投屏会话”会让同一台电视再也投不上去；报 `deviceBusy` 时要同时指出断开入口，会话被别处断开后界面要回退到未投屏状态，而不是一直报错。
- 电视失联（SOAP 异常）不能静默吞掉：连续计数、把会话标成 `disconnected` 并留痕，持续失联后服务端自己收掉这条会话（否则会话一直占着设备，同一台电视再投只会拿到 `deviceBusy`）。
- 浏览器画中画与投屏同属“画面已经搬走”：播放器在非播放视图只是被 CSS 隐藏、小窗仍然活着；回首页 / 片库 / 探索属允许后台播放的视图（用户要边看边粘磁力、找下一部），经路由离开播放器时不得暂停，自定义小窗的 `activeVideoId` 也不能置空，只有隐私模式、投屏才收掉小窗。后台任务列表（首页侧栏 + 顶栏浮层）必须显示它的播放/暂停/播完状态并给出“退出画中画 / 返回播放器 / 继续播放”；任务行数与卡片显示门槛统一走 `src/backgroundTasksSummary.ts`，不要在卡片、顶栏入口、侧栏三处各写一份（否则会出现“入口显示 0、点开有一行”或“只有画中画在跑首页不出卡”）。“返回播放器”是静默收窗（把画面搬回主窗口，不暂停、不提示），只有用户主动关小窗才按“关窗即暂停”处理。
- 库外文件清理清单按点击区域区分意图：文件名、路径、徽标、大小、时间的单击只在右侧预览，不改变选择；双击打开放大预览。勾选/取消勾选只由左侧整行高的宽选择带触发，不能逼用户瞄准 14px 的复选框。右侧「打开 / 复制路径」区域只处理各自动作，不影响预览或选择。双击的第二次 click 不重复刷新预览；不可放大的文件仍可单击查看详情。
- 侧边播放列表的路径动作是「打开所在文件夹」，不是「复制完整路径」：复制出来还得用户自己贴进文件管理器，等于把定位动作留给用户。动作与库外清理页共用同一个服务端接口，接口路径只写在 `src/mediaRevealClient.ts` 一份里（`App.tsx` 不许出现 `/api/` 字面量）；媒体库本机路径的口径也只有一份，在 `src/mediaPathUtils.ts` 的 `localRootPathForMediaRoot`（browser 源取 `localPath`、local 源取 `path`），只认 `localPath` 会让 local 源媒体的按钮永远是灰的。
- 定制画中画小窗搬走的是同一个 `<video>`，它在主窗口的 React 树里必须继续挂着：画中画期间不要把 React 渲染的 `<video>` 换成占位节点或摘掉（`currentVideo` 被清空时也要留），否则 React 卸载这个 fiber 会对一个已经在小窗 document 里的节点 `removeChild` → `NotFoundError` → 没有错误边界就整棵树一起卸载，收尾又把画面还到已不存在的原容器（落到 `document.body`），表现正是“点了画中画没弹出小窗，整页只剩一个影片画面”；任何会让播放器画面整体卸载的入口必须先同步收掉小窗；小窗挂在这块 `<video>` 上的原生监听器（点击播放、play/pause 状态刷新）也必须在小窗收尾时逐个拆掉——元素关窗后要回主窗口继续用，留着的点击监听会和 React 的 `onClick` 叠成“一次点击 toggle 两次”（表现：“退出画中画、回到播放器后点画面无法恢复播放”），而且每开关一次小窗就多叠一层。

## 交互层扩展

- 新增用户入口时同时注册到 `src/commandRegistry.ts` 的动作总线（`createAppCommands` 接收 App 组装的 `CommandRegistryContext`），不要只新增一个按钮或弹窗入口。
- 命令不可用时保留条目并给出 `disabledReason`；`run` 由注册表统一兜底，保证被 AI 意图或程序化调用时不会执行。
- 命令面板快捷键 Ctrl/Cmd+K 挂在 `App.tsx` 全局 keydown 的 `defaultPrevented` 判定之后、Escape 特判之前，且不能放进 `!isFormControl` 分支，否则面板输入框内无法再按 Ctrl+K 关闭。
- 命令检索必须覆盖中文、拼音全拼与首字母；`pinyin-pro` 走 `preloadPinyinSearch` 按需加载，并缓存命令标题的拼音结果，不进主包、不每个渲染重算。
- AI 意图解析只在候选命令集合内选择；`commandId` 未命中就整条丢弃，不展示模型的自由文本解释（与 AI 搜索同一口径）。
- “最近使用命令”这类纯 UI 便利数据放 localStorage，不改 `playerDataStoreVersion`（该版本必须与 `server/sqliteStorage.mjs` 同步）。
- 搜索历史（`src/videoSearchHistory.ts` + `useVideoSearchHistory`，只落 localStorage）只记**真的打开了结果**的搜索与显式发起的搜索，不逐条注册成命令——服务端 AI 候选上限 80 条，逐条注册会把常用命令挤出模型视野；清空必须走应用内就地确认。搜索区的聚焦判定挂在整块 `section.video-search` 上，挂到输入框会让 Tab 移到历史标签时浮层先被卸载。
- 时间轴新增标记类型只能放进既有 34px 轨道内的空带（高能带下方约 5px），不增加轨道高度、不新增覆盖视频画面的常驻行。
- AI 摘要 / 问答结果没有可靠时间戳：锚点时间由客户端从字幕反推，必须带 `inferred` 并在 UI 标注“AI 推断”，不能冒充模型输出的时间点。
- 时间轴标记拖拽只在过程中更新本地预览、松手才写库；命中区按标记宽度左右 28% 判定调整边界、中间判定整体平移，纯计算集中在 `src/timelineMarkerDrag.ts`。
- 长按倍速期间的加速倍率调整与音量共用上/下方向键，按 `isHoldSpeedActive` 分流：倍速生效时走 `stepHoldPlaybackRate`（档位就是设置里的 `holdRates`，两端夹住不回环）并写回 `holdPlaybackRate` 偏好，不生效时仍是音量；反馈沿用画面中央 OSD 的“倍速 Nx”。`holdRates` 上限为 8x（音频变速失真与磁盘持续读取能力折中，普通倍速仍只到 3x），不要再擅自往 12x/16x 放。定制画中画小窗里同一次调整**只在松手时回报一次**：主窗口的长按状态只认它自己的右键，小窗按住期间主窗口并不知道倍速正在临时生效，逐次回报会让主窗口按“没有长按”把元素倍速刷回固定倍速，长按倍速当场失效。

## 长任务与状态自检

新增或修改任何"长任务 / 批处理 / 缓存 / 筛选"类功能后，必须逐条自检这四件事（这一节的规则来自多次返工，按它检查能提前拦住同类问题）：

- **能不能看到它在动**：进度必须有分子与分母（`已完成 done/total`），不能只有转圈；总工作量未知时给"当前在做什么 + 已处理多少"，不要给恒为 0% 的假百分比。让路、暂停、空转、失败、缺条件（如目录未绑定本机路径）要分别说清原因，不能合并成一句"处理中"。
- **能不能自己退出**：长任务要有暂停/继续/取消/重试入口，并同时注册到 `commandRegistry.ts`、按状态给 `disabledReason`。中断（暂停、取消、用户操作打断）不得记成失败或写退避；失败项要留痕并可重试，不能只弹一次提示就消失。
- **数字会不会撒谎**：计数口径要和真实状态一致——"已完成"只算当前版本产出的结果；计数分母要覆盖"从没处理过"的对象，不能只遍历缓存行；数据源变了要重新对齐（如按当前媒体库的扫描结果统计）。
- **异常有没有出口**：读不到 / 解析失败 / 权限失效 / 文件消失这类状态必须可见、可重试、可恢复，不能显示成"没有数据"或永远"加载中"；被静默丢弃或全局屏蔽的东西（下载条目、屏蔽标签、失败任务）必须能查出来并撤销。派生的缓存（失败标记、曝光记录）要有清理或自愈路径。

服务端长任务（高能识别这类可能跑很久的任务）走**同一条队列**，不要再退回"单槽 + 已有任务正在运行"：
- 任务状态必须落库并带 `startedAt/updatedAt/finishedAt/attempt`，整条队列一起落（`saveMediaProcessingTaskQueue` / `loadMediaProcessingTaskQueue`，表 `media_processing_tasks` 上限 200 条）：只写"当前那条"的话，排队中的任务在重启后连身份都没有；只留 20 条会把还没跑的任务连行删掉。
- 调度口径只有一份，在 `server/mediaProcessingQueuePolicy.mjs`：默认串行，CPU 核数（`availableParallelism` ≥ 4）与内存余量足够且用户并发上限 > 1 时才放行第二个重任务；高能识别不占重任务额度。核数/内存这两条只拦"再来一个并发"，**不能拦住第一个任务**，否则任务会永远停在"排队中"而用户毫无办法。
- 排队中的任务也要有出口：取消（排队态直接移出队列，不是 abort）、置顶（`POST /api/media/processing-task/priority`），并注册到 `commandRegistry.ts`（`player.task.priority`）。入口的禁用口径按 `running/cancelling` 判断（`isActiveMediaProcessingTask`），拿"有没有任务记录"去禁用会变成"上次失败的行没关掉，这次永远跑不了"；发起方也不再因"已有任务在跑"被拦下。
- 重启后未完成的任务标 `interrupted`（不是 `failed`，也不是完成），并把残留产物的清扫结果写进原因里；`interrupt` 必须按持久化那批任务的 id 收尾，用户重启后立刻又发起的新任务不能被一起标成"上次中断"，有活运行体（`activePromise`）或 `externalOwner` 的任务同样不许动。
- 同一进程里任务队列只能有**一个所有者**：dev server 重建插件实例（`vite.config.ts`/壳文件变化导致整机重启，或 `server/*.mjs` 变化导致进程内热加载，见"开发服务器与 API 热加载"）时，旧实例的任务、定时器与 ffmpeg 子进程都还活着。新实例必须先用 `server/mediaProcessingTaskOwnership.mjs` 收掉上一个所有者（`manager.shutdown()`：abort 运行体、停掉一切回写、不放行新任务；再 `terminateActiveChildProcesses` 杀进程树），并 `await` 它的收尾 Promise 之后才清扫残留。旧实例还要自己活下来，就会出现"任务明明在跑到 7.9GB、界面却显示已中断 0%"的假失败。模块级变量挡不住这件事（换代后 `server/*.mjs` 是另一份模块实例，vite 重启还会重新打包配置模块图），登记表必须挂 `globalThis`。
- 关停时**不写终态**：数据库留在 `running`/`queued`，下一个实例的恢复逻辑才认得出"上次没跑完"并清扫残留产物；写 `failed`/`cancelled` 会让几 GB 的僵尸目录永远留在媒体库（`loadUnfinishedMediaProcessingTaskSnapshots` 只认未完成态）。
- 清扫残留产物要**逐条任务**做（`sweepMediaTaskArtifacts` 只认与源片同名的产物，按目录去重会漏掉同目录另一部影片的残留），清扫结果里的 `kept`（文件还被活着的进程占着）是"另一个进程正在跑它"的证据：这类任务按**外部任务**恢复（`externalOwner`，状态保持 `running`、进度从数据库刷新、取消要说清"去那个进程取消"），绝不能标成 `interrupted`。
- 客户端嗅探拿的是整条队列（响应里 `tasks`，`task` 保留为"主要那条"以兼容旧调用方），排队行要有自己的行、排队位置与等待原因；去重记录（结果/提示只交付一次、关过的行不再出现）必须按 id 集合存，只记"上一条 id"会让并发第二条的结果再弹一次。这些口径集中在 `src/mediaProcessingTaskSyncPlan.ts`。
- 落库节流按**每条任务各自计时**：并发两个任务共用一份时间戳时，一个任务写完会把另一个任务的进度挡掉，重启后它只剩很旧的百分比。

客户端对这些任务的嗅探必须是**常驻电平触发**（`useMediaProcessingTaskSync` 的轮询循环不许把 `task?.id` 放进 effect 依赖）：只在"自己刚发起过"时去问服务端，请求往返里刷新、或任务由另一个标签页发起，界面就永远发现不了它在跑。节奏与阈值口径集中在 `src/mediaProcessingTaskSyncPlan.ts`——有任务 1 秒心跳、空闲 5 秒嗅探、页面不可见不轮询（回到可见立刻补一次）、连续失败 3 次标"失去联系"（读不到状态必须说出来，不能让进度条挂着旧百分比装作在跑）；结果与提示只交付一次、失败/取消/中断的行留痕到用户关闭（关过的 id 记在 localStorage，刷新不再出现）。**嗅探到的任务只进后台任务列表，不自动弹详情弹窗**（`resolveSniffedMediaProcessingTaskDialogOpen`）：只有用户这一次主动发起的那条才弹（走 `mergeMediaProcessingTaskState`）。曾经默认"本地第一次见到就 `isDialogOpen: true`"，而详情弹窗一次只显示第一条 `isDialogOpen` 的任务——后台有三条高能识别任务时，刷新后关掉一个又冒出下一个，像是连弹三个弹窗。

破坏性或难以察觉的操作（删除、全局屏蔽、覆盖、放弃下载）必须有应用内确认或就地撤销。

### 本地缓存状态

- 缓存清单要完整：应用真正会落盘/落库的每一类缓存（磁盘目录、sqlite 表分组、浏览器内存）都要有自己的条目，**没有内容也要列出并显示 0**，否则用户分不清"没缓存"和"没这个缓存"；未归类的文件保留"其他本地数据"兜底项。
- 每条缓存必须带 `note`（一句话说明这是什么、清了会怎样）和落点（磁盘 / 数据库 / 浏览器内存）、数量口径（文件 / 记录 / 内存条目）。数量是记录数时写清"条"，体积只报实测值，不按表估算字节数。
- sqlite 表分组定义集中在 `server/sqliteStorage.mjs` 的 `databaseCacheGroupDefinitions`（表名写死，不拼外部输入）；新增表要么进已有分组，要么新建分组，不能留在 `meta` 之外无人认领。
- 清除数据库分组只能走 `clearDatabaseCacheGroup`，绝不按 path 删：`storage === "database"` 的条目 path 指向 sqlite 文件本体，按路径 rm 会把整库删掉。
- 磁盘总量与文件数用 `dataRoot` 的真实统计，数据库分组只贡献逻辑记录条数，`sqlite-database` 那 1 个物理文件不重复计入；"看图扫描缓存"这类没有独立文件的项只做只读汇总，不重复列出。
- 一次性迁移产物（如旧版本遗留的 JSON）导入完成后要删除，否则会一直算进"其他本地数据"。

## 数据身份与持久化

- `label`、Tag 都是用户可重复的显示元数据，不能作为唯一标识；持久化关联、合并或相似关系使用归一化 key、`videoId` 或全局 id。
- 全局媒体库下 `video.id` 必须包含 `mediaRootId`；旧数据迁移用旧相对路径 id 映射到全局 id，不能假设单库内唯一。
- 浏览器添加的媒体根目录只有目录句柄和相对路径，不等于服务端本机绝对路径；补本机绝对路径时写入 `localPath`，不要覆盖 `path`。
- 自动“中文字幕”是由同目录 `-translated.srt/vtt` 派生的只读系统标签，与用户手动同名标签保持独立身份；展示去重，搜索、排除筛选和标签统计按归一化标签视为等价。
- 搜索 `-关键词` 排除需覆盖普通标签、演员名称和别名；不能因标签被归入演员而漏过排除。
- 番号识别（一键复制与分组共用同一份提取）必须排除编码/发布标记：`HEVC-10bit`、`X264-10bit`、`YYDM-11FANS` 这类“数字后粘着技术词的标记”不是番号；数字后只粘 1~2 个字母的 `ABP-123C`/`MXGS-846UC` 仍算番号。同一文件名里存在真番号时必须照常识别。
- 番号提取口径前后端只有一份：本体在 `src/videoAvidCore.mjs`（`extractFilenameAvid`/`normalizeAvidKey`），`playerSeriesUtils.ts` 与 `mediaPathUtils.ts` 只做再导出。服务端（下载查重等）要用同一口径时必须 `import` 这个 `.mjs`，不要复制逻辑或另写一份正则；比较键要归一大小写、分隔符与全角写法。
- 影片标签的“删除”是软删除：隐藏清单存在偏好 `hiddenVideoTags`（按归一化 key），影片的 `videoTags`、播放进度与播放时长数据一律不动。展示/统计/搜索只在 `App.tsx` 的 `effectiveVideoTags` 一层过滤（`filterHiddenVideoTags` → `mergeVideoTagStores`），系统标签不参与隐藏；新增任何读标签的界面都必须走这个口径，不要直接读 `videoTags` 渲染。
- 标签“修改”是真改：`renameVideoTag` 全库替换（同一影片里已有目标标签就去重合并），并在同一笔保存里同步 `recentVideoTags`、隐藏清单与按标签筛出的片单 key；删除/恢复只写偏好，不要顺手写 `videoTags`。
- 删除标签要有应用内确认 + 提示条“撤销”，隐藏清单必须能在标签管理弹窗里查出来并恢复（`src/tagManager.ts` 是纯逻辑，弹窗 `TagManagerDialog`，控制器 `useVideoTagManager`）。
- 标签管理只管影片标签；`actorTagDefinitions` 里的演员标签只能查看不能改名/删除（改名会让影片的演员归属失效），看图标签仍走图集自己的标签弹窗。

## 媒体库与扫描

- 依赖 `ffmpeg`/`ffprobe` 前必须确认 `source !== "browser"` 或存在已验证的 `localPath`；不要让入口可点击后才报错。
- 影片媒体库的身份不是目录名：浏览器目录只给句柄和目录名（不提供盘符），`F:\学习资料` 与 `G:\学习资料` 在配置里都叫“学习资料”。新增目录时必须先用句柄 `isSameEntry` 证明（句柄按 rootId 存 IndexedDB，见 `src/mediaRootDirectoryIdentity.ts`，移除媒体库时一起丢掉）；证明不了又存在同名库时由用户在“已有同名媒体库”弹窗里选“重新扫描已有媒体库 / 添加为新媒体库”（纯判定在 `src/mediaRootDirectoryMatch.mjs`），**绝不按目录名替用户认定“该媒体库已添加”**——那会让用户既加不进新目录，点“重新扫描”还会拿旧库的 rootId 去装另一个目录扫出来的文件。只有用户明确选了“添加为新库”，客户端才带 `allowDuplicatePath`，服务端 `upsertMediaRoot` 也只对 `source === "browser"` 放行同名 `path`（browser 的 `path` 仍是浏览器目录名，真实路径只写 `localPath`）。
- 拉起系统文件管理器定位文件时不要用 `explorer.exe /select,<路径>`：实测它对 `G:\番剧\约会大作战\[DBD-Raws]…` 这类长中文/方括号路径会被 explorer 完全无视并把「文档」打开（同一个 `/select,` 换成 `C:\Windows\notepad.exe` 却正常），表现就是“点「打开」跳到文档目录”；改为只传**所在目录**这一个参数，接口同时回 `absolutePath` 与 `directory`，提示条按 `directory` 回话。该类调用一律 `shell: false`、路径作为单个参数、cwd 固定为数据目录。
- 不要在首页或全局扫描阶段批量对每个视频运行 `ffprobe`/`ffmpeg`；兼容性探测按需触发、缓存结果或限制并发。
- 服务端缩略图的目标尺寸必须保持偶数（当前列表 320×180、标准 960×540）：`pad` 在 yuv420p 下不接受奇数目标尺寸，历史上的 240×135 会让 ffmpeg 对所有真实影片报 `Padded dimensions cannot be smaller than input dimensions`。`src/playerConstants.ts` 与 `server/videoThumbnailService.mjs` 两处同改，`format=yuv444p` 分支只作为以后误加奇数尺寸的防御。这类失败以前被客户端“浏览器兜底”吞掉（能解码的文件照样出图）；浏览器解不了画面时要先退回服务端标准尺寸（`renderVariant`），且服务端错误要与浏览器原因一起回传，不能又退回一句无信息的英文失败。
- 刮削与整理归 Amane：库开 `automation=scrape` + `auto_organize=true` 时新影片由 Amane 自动刮削并改名/移动，本应用只在用户显式点“刮削元数据”时兜底；Amane 整理会换掉相对路径与影片 id，只有重扫才会由 `migrateMovedVideoData` 按“番号 + 大小”接回进度/标签——回到页面且距上次成功扫描 ≥10 分钟必须自动重扫（判定只在 `src/libraryAutoRefresh.ts`），不要退化成“只在启动时扫一次”。
- 全局媒体库服务端扫描必须复用小文件和特殊命名视频过滤规则，如 `theme_video`、`trailer`。
- 改 `videoExtensions`（增删可入库的扩展名）时必须同步 bump `mediaScanDirectoryCacheVersion`：目录级缓存存的是"当时按旧白名单筛出来的文件"，不 bump 会继续复用旧记录，新格式永远扫不出来。
- 早期版本「马赛克修复 / 剪辑拼接」的临时产物（剪辑的 `.片名-edit-<pid>-<时间戳>.tmp*`、马赛克修复的 `.片名-lada-<pid>-<随机串>/`）命名口径只有一份：本体在 `src/mediaTaskArtifactNames.mjs`，`server/mediaTaskArtifacts.mjs` 只补路径与清扫。生成功能已移除，但历史残留仍要识别：扫描入库、库外清理分类、重启后的残留清扫都必须认这一份；不认会让半成品变成"幽灵影片"（`.X-lada-*/output.mp4` 尤其隐蔽），或让死进程留下的残留永远删不掉。
- 浏览器不解封装的容器（`.wmv`/`.avi`/`.flv`）要允许入库保证"看得见"，但"能不能播"必须由 ffprobe 判定而不是扩展名：内部是 H.264 的走无损转封装（`remuxRecommended` + `canRemux`），VC-1/WMV3/MPEG-4 ASP 才是 `unsupported`。`.mkv` 在 Chromium 里通常能播（WebM 解封装器覆盖 Matroska），和它们状态相同但原因不同，文案不能合并成一句。
- "生成兼容 MP4"这类既有能力必须确认真有 UI 入口：`getCompatibleMediaAction` 与 `compatibleMediaConfirm` 一度只有弹窗和控制器、没有任何地方调用 setter，功能整体处于死代码状态。
- 播放兼容判定新增字段（如 `containerUndemuxable`）时必须让客户端缓存的 `playability` 同步失效重探：口径集中在 `src/mediaPlayabilityCache.ts` 的 `isUsableCachedPlayability`，客户端落库、合并扫描结果、按需探测三处共用；只改服务端缓存校验的话，旧记录仍会被当成“已探测过”，文件放不了却一声不吭。
- 播放时自动加载同目录 `-translated` 字幕不能只依赖媒体库扫描缓存；需即时检查当前影片真实目录，以识别扫描后新生成的字幕。
- 全局媒体库和看图扫描接口必须合并并发请求，避免 React StrictMode 或重复操作同时遍历大目录。
- 下载、缩略图等共用后台任务组件，首页侧栏和顶部任务入口复用同一列表，不放在媒体库展开区；顶部入口采用类似影片信息的悬停浮层，不使用任务列表弹窗；下载检测不依赖当前视图或媒体库展开状态，检测到影片下载完成后主动刷新媒体库并移除下载条目。
- 迅雷 BT 完成检测需兼容按任务名创建的子目录，不能只拼接 SavePath 与 FilePath/FileName；等待阶段文案使用“等待文件就绪”。
- Vite dev server 必须忽略 `.local-web-player-data`、`dist` 等本地生成目录监听，避免 `EMFILE`；编辑器原子保存产生的 `.文件名.<pid>.<uuid>.tmpdir/` 这类写完即删的临时目录同样要忽略（`**/*.tmpdir{,/**}`，要连目录本身一起匹配），否则 Windows 上 `fs.watch` 会因拿不到锁/文件已删抛 `EBUSY`，而 FSWatcher 的 error 事件没人接管，会直接崩掉整个 dev server。
- 片库搜索是**全部已配置媒体库**的全局搜索：所有库统一展示，不再按媒体模式（追番 / 特殊）筛选媒体根或影片；不要用继续观看卡片当主要候选范围。
- AI 搜索没有有效 `matchIds` 时，不展示模型对某个候选的自由文本解释。

## 看图模式

- 看图媒体库与影片媒体库独立维护，支持用户手动添加多个本地文件夹并合并展示；新增目录采用追加模式，旧单目录句柄自动迁移为第一个看图媒体库，不扫描影片媒体库或其他本机目录作为回退。
- 刷新页面后首次进入看图模式时先立即显示缓存内容，再后台扫描已保存且仍有权限的看图媒体库；后台扫描完成前保留现有卡片与封面，不要求用户手动“刷新全部”，无权限目录保留媒体库身份并提示重新授权。
- 看图目录选择使用 `showDirectoryPicker({ mode: "readwrite" })`；目录无写权限时只清除对应媒体库的目录授权和扫描条目，保留媒体库身份并提供逐库重新授权。
- 看图界面顶部不显示影片模式的全局“新增媒体库”；看图媒体库管理区提供新增、刷新全部、逐库状态、重新授权和移除入口，空状态保留“新增看图媒体库”入口。
- 图集数量或单个图集图片过多时使用分页、窗口化或同等策略，避免一次性渲染全部卡片或缩略图。
- 浏览器目录扫描不要为所有图片提前创建 blob URL；只为当前分页封面、当前阅读图片和可见缩略图按需创建，并在翻页或切换视图时回收。
- 阅读页顶部不显示图集名称/路径；收藏、标记已读、重读按钮靠右并保持同一行。
- 低分辨率图片等比放大时，图片元素本身占满舞台尺寸，再用 `object-fit: contain` 保持比例。
- 看图阅读舞台不使用会遮挡图片的原生 `title` 悬浮提示。
- 看图沉浸式阅读同时隐藏应用全局顶部栏，不保留标题、首页和主题切换区域占位；隐藏规则必须覆盖桌面端 `.app-shell.home-view .top-bar` 的 `display: grid`。
- 本子/漫画竖向连续阅读模式下，上下方向键单次滚动距离使用当前视口高度的 5%；按住方向键时使用逐帧连续滚动，不依赖系统按键重复事件分段跳动。
- 删除浏览器目录里的视频或图片时，只用 `queryPermission` 检查权限，不调用 `requestPermission({ mode: "readwrite" })`；无权限用应用内提示中止。
- 看图图片删除必须用应用内确认弹窗；缓存图片缺少 `parentDirectory` 时，通过已保存根目录和图片相对路径重新解析父目录。
- 删除图片后仅更新当前图集缓存条目：移除图片、更新数量/大小/更新时间，必要时移除空图集；不要为单张删除重扫整个看图目录。
- 删除确认后反查文件是否仍存在，失败原因显示在当前弹窗内。

## React 与异步状态

- React state updater 必须保持纯函数；不要在 updater 内修改 ref 或其他外部状态。
- 设置 `isScanning` 的扫描函数必须在函数内部用 `finally` 复位，覆盖权限拒绝、用户取消和提前返回。
- 使用 runId 或取消标记丢弃旧异步结果的 effect，不能把 `loading` 当成可跳过的终态；新一轮 effect 必须重新发起请求或接管旧请求。

## 浏览器检查

- in-app browser 的 `evaluate` 运行时不一定暴露 `CSSStyleRule` 构造器；检查样式规则时用 `selectorText`/`style` 字段判断，不要依赖 `instanceof CSSStyleRule`。
