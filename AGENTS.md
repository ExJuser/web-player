# Project Rules

> 只留可执行约束与关键失败模式；过程与事故细节放 `docs/`。

## 工作流

- 计划与说明优先用中文；读取含中文的文件显式用 UTF-8。
- 完成需求或修 bug 后提交 git；PowerShell 分步执行命令，不用 `&&`。
- 未经用户明确要求，不做浏览器检查或过度验证；UI 改动只做静态自检。
- 新规则并入本文对应分类，不写流水账。
- 新建工作树后 `apply_patch` 必须确认目标路径在工作树内；完成后询问是否合并回主分支并删除工作树与分支。
- `rg` 搜含括号等正则特殊字符时用固定字符串或拆成多次简单搜索。
- 日志写根目录 `logs/`；运行时缓存、分片、临时文件写 `.local-web-player-data/` 对应分类，禁止系统临时目录与用户目录（尤其 C 盘）；测试脚本的隔离临时目录除外。
- `npm run build` 必须走 `scripts/build.mjs`（本机 esbuild 在 `os.tmpdir()` 建目录删不掉，裸 `vite build` 报 `remove …: Access is denied`）；日常开发用 `start.cmd`（`vite dev`，端口取 `config/app.json`），只有 `npm run preview` 读 `dist/`。
- 仓库混用 CRLF/LF：整文件重写会统一成 CRLF，部分测试按含 `\n` 的源码字面量定位（如 `tech-debt-guard-contract.test.mjs`）；改完 `src/App.tsx`、`src/styles.css` 跑全量 `node --test`，必要时转回 LF。
- 全量测试走 `npm test`（含 `--test-timeout=120000`）；卡住先查残留的 `node --test` 或投屏/ffmpeg 进程，不要并发第二轮。

## 开发服务器与 API 热加载

- `vite.config.ts` 不得静态 import `server/playerDataApiPlugin.mjs`（改 `server/**`、`shared/**`、服务端用的 `src/*Core.mjs` 会重启 vite → 断 WS → 整页 `location.reload()`）。`scripts/devApiRuntimePlugin.mjs` 把这些文件移出 `configFileDependencies`，同进程换 API 运行时：不关 http server、不断 WS、不刷新页面。
- 判定口径只有 `scripts/devApiRuntimePlan.mjs`：运行时模块范围（`server/**`、`shared/**`、真进服务端依赖图的 `src/*.mjs`）、变更合并窗口、能否换运行时。`src/` 不整目录监听。
- 换代在 `scripts/devApiRuntimeReload.mjs`：用 `module.registerHooks()` 按代次给依赖图加查询串，只重 import 入口会命中上一代缓存。运行时只拿到假 server（`middlewares.use()` 与 `httpServer.once("close")`），收尾走它自己挂在 close 上的那段。
- 换前用 `describeDevRuntimeWork` 看事实：影片任务在跑/取消、库外清理删文件中 → 排队等空闲后自动补；投屏不阻塞（可能连数小时），只在日志说明会断开电视。
- 装载失败（半截语法错误）保留上一份运行时继续服务，失败写日志与状态接口，改好自动恢复。
- 壳文件（`scripts/devApiRuntime*.mjs`、`vite.config.ts`）仍走 vite 整机重启。
- 同一 `dataRoot` 的 `LocalDataSqliteStore` 进程内只留一份（`resolveProcessLocalDataStore`）；跨代登记表挂 `globalThis`。
- 热加载状态查 `GET /api/dev/runtime-status`（仅回环）：代次、上次换代时间与耗时、在等什么、上次失败原因。
- `npm run dev` / `preview` 启动前必须用 `server/portGuard.mjs`（`scripts/devServerPortGuard.mjs` 只再导出）探测 `127.0.0.1:<server.port>`，被占就打印冲突状态码并退出。只能 connect 试连、不能试绑（SO_REUSEADDR 会误判）；Windows 上别人只绑 127.0.0.1 时 vite 仍能"成功"绑 0.0.0.0，用户会点到别人的服务。

## 打包为可执行程序

- `npm run package:exe` 必须走 `scripts/package-exe.mjs`：`scripts/build.mjs` → esbuild 把 `server/standaloneMain.mjs` 打成 CJS → `dist/**` 与 `assets/shaders/**` 作 SEA assets → postject 注入 `node.exe` 副本得 `release/LocalWebPlayer.Server.exe` → `csc.exe` 编译 `launcher/LocalWebPlayerLauncher.cs` 得 `release/LocalWebPlayer.exe`。`release/` 已忽略，不提交。
- 便携版是目录：`LocalWebPlayer.exe`（WinForms 托盘壳，GUI 子系统）+ `LocalWebPlayer.Server.exe`（SEA，Console 子系统）+ `config/`。不要改 PE 子系统去掉控制台（会失去托盘与退出入口）。
- SEA 入口只支持 CJS：`server/standaloneMain.mjs` 依赖图不能有顶层 `await`，不用 `import.meta.url`/`import.meta.dirname`（打包后为空）；项目根从 `runStandalone` 传下去，`server/processRunner.mjs` 用 `setProcessDefaultCwd()`/`LOCAL_WEB_PLAYER_PROJECT_ROOT` 兜底。
- 静态资源口径只有 `server/staticSite.mjs`（磁盘与 SEA 共用）：`assets/` 长缓存、其余 `no-cache`、ETag/304、拒绝目录穿越、只接受 GET/HEAD。dist 从 SEA 资源表按需读入内存；着色器仍解压到 `<root>/assets/shaders`（`castEnhancementShaders.mjs` 硬读），标记 `.local-web-player-data/runtime-shaders.json` 按 buildId 失效。
- 独立服务与 dev server 挂同一份 `playerDataApiPlugin`（`server/standaloneServer.mjs` 只提供 `{ middlewares.use, httpServer }` 假 server）；关停走插件自己的 `httpServer.once("close")` 收尾，不 `process.exit`。
- 托盘启动器只做隐藏启动（`UseShellExecute=false`、`CreateNoWindow=true`）、轮询 `/api/local-config`、托盘菜单、转发退出。服务端退出接口 `POST /api/standalone/shutdown`（仅回环 + `X-Standalone-Token`）；token 由启动器随机生成经 `LOCAL_WEB_PLAYER_CONTROL_TOKEN` 传入，服务端读完立即从 env 删除，再走 `close + 300ms` 收尾。
- 默认数据目录只在启动器 `ResolveDefaultRoot()` 判定：向上最多 4 层找 `.local-web-player-project`，找到用它，否则用启动器目录；`--root` 最高优先。打包脚本必须写这个标记。不按 `package.json` 名或 `config/` 猜。
- .NET Framework 的 `ProcessStartInfo.EnvironmentVariables` 在 `NO_PROXY` 与 `no_proxy` 并存时抛"已添加项"：改用父进程 `Environment.SetEnvironmentVariable` 后立即 `Process.Start`，`finally` 恢复。
- 便携版启动把 `<root>/tools/ffmpeg/bin` 排到 `process.env.PATH` 最前（`prependBundledToolPath`），探测与子进程共用，不另写工具路径解析。
- 打包最后把 `release/` 设为 High 完整性（`icacls <release> /setintegritylevel High /T`）：否则继承仓库根的 Low 标签，启动器无法注册 `NotifyIcon`（进程在跑但托盘无图标）。High 不提权；失败只告警。
- 冒烟测试：`release/LocalWebPlayer.exe --root <临时目录> --smoke-test`（隐藏启动→就绪→退出）；`release/LocalWebPlayer.Server.exe --root <临时目录> --port 0 --no-open`（API、静态资源、重复实例检测）。不要占用用户的 3001。

## UI 与浏览器交互

- 移除播放器顶部入口只影响播放器视图，不删首页"看图""新增媒体库""本地缓存"入口。
- 播放器常驻顶部控件不得覆盖画面；压缩空间用画面外的紧凑信息轨；只有用户主动展开的临时面板可覆盖画面。
- "画面出不来"的原因与补救放画面区中央 `PlayerStageNotice`（与投屏、画中画同一套卡片），不塞进播放设置；只有"能播、只需修索引/时间戳"的维护动作留在播放设置。
- "画面出不来"三个口径缺一不可：`containerUndemuxable`（服务端 ffprobe，不按扩展名猜）、媒体元素 `error` 事件、`isVideoTrackUndecoded`（ffprobe 有视频轨 + `readyState >= HAVE_CURRENT_DATA` 却 `videoWidth === 0`）。第三个必须留：Chromium 播 mpeg4/MPEG-4 Part 2 时 `error` 为 null、`readyState` 4、音频照放、`videoWidth` 0，只靠前两个就是有声黑屏无提示。`unsupported`（HEVC/10-bit）不能断言"播不了"，用户可能有硬解。
- 桌面双栏：播放器边框从紧凑顶栏下方连续延伸到与侧边列表对齐的底边；`.player-frame`/`.player-top-rail` 始终占满播放器列，不按视频宽高比收窄或 `align-self: center`。侧边列表宽度手动与自适应都封顶 `playlistResizeMaxWidth`（否则竖屏会撑到 1500px+），腾出的宽度给播放器列。
- 禁用原生 `alert`/`confirm`/`prompt`，确认、错误、权限提示用应用内弹窗或就近状态。
- 全局提示条必须是固定定位浮层；进行中状态只更新文案不弹；默认 `pointer-events: none`，只让关闭按钮可点。播放器视图也要渲染它（`isNonPlayerViewVisible ? !isPhotoImmersive : !isPrivacyMode`），否则播放器内动作全无回执：贴画面左下角、`.is-player-stage` 抬到控制条上方、让位高度用 App 实测的 `--player-control-bar-height`（收起态的 5px 不采信），隐私模式与看图沉浸式不显示。离散回执（复制番号/演员名、片段边界）走提示条，音量/倍速/快进等连续反馈留画面中央 OSD。
- 不暴露原生滚动条，滚动区用项目自定义样式。
- 不用 `input[type=file][webkitdirectory]` 选目录；用 File System Access API，不支持时给应用内提示。
- 修 UI 溢出时同时检查文本横向约束、换行、行高、高度与实际裁切方向；调高统计栏优先加容器及子项高度。
- 移动端按钮同排问题同时检查全局按钮宽度与 flex 收缩规则。
- 浅色/深色适配同时检查 `.app-shell.theme-light` 与 `:root[data-theme="light"]`。
- 自定义弹出菜单内的原生 `button` 必须显式设背景色与禁用态，两套主题都覆盖。
- 标签输入触发大模型查询时，在按钮或就近控件显示 loading 与动态图标。
- 演员档案与待归档片目用无限滚动，无分页/页码/每页数量；不设"主档案"大卡，所有演员卡同规格；封面（卡片与档案首图）2:3 竖幅、优先 Amane 头像，网格按 240px 最小宽度自适应（约 7 位/屏），演员详情内的影片缩略图仍用 800:538。
- Amane 头像必须经 `/api/player-data/actor-images/<id>` 代理缓存到 `amane-actor-covers/`，不下发外部 URL 或 token；无头像时回退影片同名海报/截帧。演员缩略图留白用当前主题的卡片正文背景色；由影片画面生成的缩略图用 `object-fit: cover` 并允许裁切，同名图片与独立封面完整显示。
- 演员表弹窗里每位演员都能进自己的档案（按钮挂各自行尾，不只给第一位）；显示名与档案 id 按归一化 key 对齐，未收录的只保留复制。
- 首页"继续观看"高 540px，缩略图与文字层级同步放大；主标题用文件名（去扩展名），不用推断系列名或文件夹名，文件夹只作辅助位置；标签自然换行。
- 标"断点"的画面按已保存进度精确取帧，代表图只能作回退并标"预览"；加载断点图用中性占位（不先显示代表图再切换），完成淡入，生成失败才回退"预览"。
- "最近观看"最多 10 条、无"查看全部"；"收藏 / 稍后看"用全宽横向内容带放在它上方，两者单卡宽度一致（桌面半宽、移动整行）。
- 首页搜索用顶部居中常驻输入框（桌面最大宽 1150px），同宽且不被裁切的浮层实时展示全部媒体库结果，带 288×162 缩略图，字号与大图协调，不只跳转播放器搜索。
- 片库封面墙桌面约 7 列（1500/1280/1040/820/620 → 6/5/4/3/2），无限加载 +「加载更多」兜底，无页码；屏外卡片不登记缩略图需求（`useVideoThumbnail` 的 `enabled`）。
- 侧边播放列表用任一排序口径时，卡片必须展示对应字段值，缺失给明确占位。
- 番号分组只合并相邻影片：文件名排序按番号聚块（块内按文件名），不被站点名/字幕组前缀拆散；不要改成跨位置全局收集（分组顺序与列表索引会错位）。"演员名称"排序按第一位演员归组，无演员的排末尾且不互并；不复制条目（索引、队列、缩略图、分页都按唯一影片计）。
- 影片卡片的操作菜单与详情箭头独立高亮，不靠整卡 hover。

### 缩略图

- "哪些影片要缩略图"只能由渲染组件用 `useVideoThumbnail(video)` 登记（挂载 acquire / 卸载 release），禁止在 `App.tsx` 或视图里维护手写清单（Top 10 曾因此空白数月）。新界面用 `useVideoThumbnail` 或 `HomeCardThumbnail`，不在组件里直接读 `playlistThumbnailStore`（`thumbnail-demand-contract` 测试会拦）。
- 缩略图失败不能由 `<img onError>` 写终态：调 `thumbnailScheduler.reportThumbnailImageError`（先自动修复一次），按 2s/8s/30s 退避、三次后留原因；卡片给警示与重试，后台任务行保留「重试失败项」。
- 目标尺寸必须偶数（列表 320×180、标准 960×540），`src/playerConstants.ts` 与 `server/videoThumbnailService.mjs` 同改；`pad` 在 yuv420p 下不接受奇数。
- 清空缓存必须调 `invalidateThumbnailUrls()` 让客户端 URL 失效重排；只删盘会整列表 404 被误判成失败。
- 服务端查询口径只有 `POST /api/player-data/thumbnails/query`（批量答 `ready/queued/rendering/failed` 并入队），客户端不逐张 fetch 或 POST `/generate`；旧运行时保留 60 秒逐张兜底（`legacyThumbnailModeUntil`）。`thumbnailId` 过 `sanitizeStorageId`（禁 `../`），单批上限 200，失败带 `reason/retryable`，环境类错误不自动重试。
- 队列状态由 `videoThumbnailService` 的 `getStats/getStatus` 回答并上报 `describeDevRuntimeWork` 的 `thumbnailJobs`；手动重试要同时清客户端退避与服务端记录（`POST /thumbnails/retry`）。
- 缓存版本与键哈希只在 `shared/thumbnailCacheContract.mjs`；覆盖率按"扫描结果 × 缓存实际文件"算，不拿目录文件数冒充。
- 原生字幕 `::cue` 的字号/字体/粗细用明确宿主类与静态 CSS，不用自定义属性。字号必须**同时**下发到 `::cue` 与 `::-webkit-media-text-track-container`：Chromium 会用系统字幕外观生成 UA 样式表覆盖 `::cue` 的 font-size/color/background/font-family/text-shadow（`!important` 也压不过），`font-weight`/`visibility` 不受影响；缺容器那份就会出现"内封字幕加载后调不了字号"。
- 片段缩略图按各片段时间点独立取帧，不复用影片代表图；片段列表分页复用影片列表的分页交互与 UI；连播的"正在播放"放片段面板标题栏；连播以整个媒体库为队列，支持跨影片连播与跳段。
- 修大屏投屏进度必须查媒体容器时长索引、HTTP 文件长度与 Range，不能只补 DIDL 时长或用估算。
- 所有 DLNA 投屏会话必须能在首页/顶栏「后台任务」看到并手动断开（网页中断后电视仍在播，只回"该设备已有投屏会话"会让同一台电视再也投不上去）；`deviceBusy` 要指出断开入口，会话被别处断开要回退未投屏状态。电视失联（SOAP 异常）连续计数、标 `disconnected` 留痕，持续失联由服务端收掉会话。
- 浏览器画中画与投屏同属"画面已搬走"（播放器只是 CSS 隐藏、小窗仍活着）：回首页/片库/探索不暂停，自定义小窗的 `activeVideoId` 不置空，只有隐私模式与投屏收小窗。后台任务列表显示播放/暂停/播完与「退出画中画 / 返回播放器 / 继续播放」，行数与显示门槛统一走 `src/backgroundTasksSummary.ts`；"返回播放器"是静默收窗（不暂停、不提示），只有用户主动关窗才"关窗即暂停"。
- 库外清理按点击区域区分意图：文件名/路径/徽标/大小/时间的单击只预览，双击放大；勾选只由左侧整行高的宽选择带触发；右侧「打开 / 复制路径」只做各自动作；双击第二次 click 不重复刷新预览。
- 侧边播放列表的路径动作是「打开所在文件夹」，与库外清理页共用同一接口；接口路径只在 `src/mediaRevealClient.ts`（`App.tsx` 不出现 `/api/` 字面量）；本机路径口径只在 `src/mediaPathUtils.ts` 的 `localRootPathForMediaRoot`（browser 取 `localPath`、local 取 `path`）。
- 定制画中画小窗搬的是同一个 `<video>`，它必须继续挂在主窗口 React 树里（`currentVideo` 清空时也留）：换成占位节点或摘掉会让 React 对已在小窗文档的节点 `removeChild` → `NotFoundError` → 整树卸载、画面落到 `document.body`。任何会整体卸载画面的入口先同步收小窗；小窗挂在该元素上的原生监听器（点击播放、play/pause）要逐个拆，否则退出后点画面 toggle 两次且每次开关多叠一层。

## 交互层扩展

- 新增用户入口同时注册到 `src/commandRegistry.ts`（`createAppCommands` 接收 App 组装的 `CommandRegistryContext`）；不可用时保留条目并给 `disabledReason`，`run` 由注册表兜底。
- 命令面板 Ctrl/Cmd+K 挂在 `App.tsx` 全局 keydown 的 `defaultPrevented` 之后、Escape 特判之前，不放进 `!isFormControl` 分支。
- 命令检索覆盖中文、拼音全拼与首字母；`pinyin-pro` 走 `preloadPinyinSearch` 按需加载并缓存，不进主包。
- AI 意图只在候选命令集合内选择，`commandId` 未命中整条丢弃，不展示模型自由文本。
- 纯 UI 便利数据（最近使用命令）放 localStorage，不改 `playerDataStoreVersion`（须与 `server/sqliteStorage.mjs` 同步）。
- 搜索历史（`src/videoSearchHistory.ts` + `useVideoSearchHistory`，只落 localStorage）只记真的打开过结果与显式发起的搜索，不逐条注册成命令（AI 候选上限 80 条）；清空走应用内确认；聚焦判定挂整块 `section.video-search`，挂输入框会让浮层在 Tab 到历史标签时先卸载。
- 时间轴新标记类型只能放既有 34px 轨道内的空带（高能带下方约 5px），不增轨道高度、不加覆盖画面的常驻行。拖拽过程只更新本地预览、松手才写库；命中区按标记宽度左右 28% 判边界、中间判平移；纯计算在 `src/timelineMarkerDrag.ts`。
- AI 摘要/问答的时间戳由客户端从字幕反推，必须带 `inferred` 并标"AI 推断"。
- 长按倍速的上/下键与音量按 `isHoldSpeedActive` 分流：生效时走 `stepHoldPlaybackRate`（档位即 `holdRates`，两端夹住）并写回偏好；`holdRates` 上限 8x（普通倍速 3x）。定制小窗里一次调整只在松手时回报一次，否则主窗口会把倍速刷回固定值。

## 长任务与状态自检

新增或修改"长任务 / 批处理 / 缓存 / 筛选"功能后逐条自检：

- **能否看到它在动**：要有 `done/total`，不是只转圈；总量未知给"当前在做什么 + 已处理多少"；让路、暂停、空转、失败、缺条件分别说明原因。
- **能否自己退出**：暂停/继续/取消/重试入口并注册 `commandRegistry.ts`、按状态给 `disabledReason`；中断不记失败、不写退避；失败项留痕可重试。
- **数字会不会撒谎**："已完成"只算当前版本产出；分母覆盖从没处理过的对象；数据源变了重新对齐。
- **异常有没有出口**：读不到/解析失败/权限失效/文件消失要可见、可重试；被静默丢弃或屏蔽的东西能查出来并撤销；派生缓存有清理或自愈路径。

服务端长任务（高能识别等）走同一条队列，不退回"单槽 + 已有任务正在运行"：

- 任务状态落库并带 `startedAt/updatedAt/finishedAt/attempt`，整条队列一起落（`saveMediaProcessingTaskQueue`/`loadMediaProcessingTaskQueue`，表 `media_processing_tasks` 上限 200）：只写当前那条，排队任务重启后没身份；只留 20 条会删掉没跑的任务。
- 调度口径只有 `server/mediaProcessingQueuePolicy.mjs`：默认串行；`availableParallelism ≥ 4` 且内存足够、用户并发上限 > 1 才放行第二个重任务；高能识别不占重额度。核数/内存只拦并发、不能拦第一个任务（否则永远"排队中"）。
- 排队任务也要有出口：取消（排队态直接移出）、置顶（`POST /api/media/processing-task/priority`），并注册 `commandRegistry.ts`（`player.task.priority`）；禁用口径按 `isActiveMediaProcessingTask`（`running/cancelling`），不要看"有没有任务记录"；发起方也不因"已有任务在跑"被拦。
- 重启后未完成任务标 `interrupted`（不是 `failed`/完成），残留清扫结果写进原因；只按持久化的那批 id 收尾，新发起的任务不一起标，有 `activePromise`/`externalOwner` 的不动。
- 同进程队列只能有一个所有者：dev 重建插件实例时旧实例的任务、定时器、ffmpeg 都还活着；新实例先用 `server/mediaProcessingTaskOwnership.mjs` 收掉上一个（`shutdown()` 中止运行体、停回写，再 `terminateActiveChildProcesses`）并 `await` 后才清扫残留。登记表挂 `globalThis`。
- 关停不写终态：留 `running`/`queued`，下一个实例才认得出"上次没跑完"（`loadUnfinishedMediaProcessingTaskSnapshots` 只认未完成态）；写 `failed`/`cancelled` 会让几 GB 僵尸目录永远留下。
- 清扫残留逐条任务做（`sweepMediaTaskArtifacts` 只认同名产物，按目录去重会漏同目录另一部影片）；`kept` 表示文件被活进程占着，这类任务按外部任务恢复（`externalOwner`，保持 `running`、进度从库刷新、取消说明去那个进程取消），绝不标 `interrupted`。
- 客户端嗅探拿整条队列（响应 `tasks`，`task` 保留为主要那条）；排队行要有自己的行、位置与等待原因；去重按 id 集合存（只记"上一条 id"会让并发第二条再弹一次）。口径集中在 `src/mediaProcessingTaskSyncPlan.ts`。落库节流按每条任务各自计时，否则一个任务会挡掉另一个的进度。
- 客户端嗅探必须常驻电平触发（`useMediaProcessingTaskSync` 的轮询循环不许把 `task?.id` 放进 effect 依赖），否则请求往返或别的标签页发起就永远发现不了。节奏/阈值在 `src/mediaProcessingTaskSyncPlan.ts`：有任务 1 秒、空闲 5 秒、不可见不轮询（回可见立刻补）、连续失败 3 次标"失去联系"；结果只交付一次，失败/取消/中断留痕到用户关闭（id 记 localStorage）。嗅探到的任务只进后台任务列表，不自动弹详情（`resolveSniffedMediaProcessingTaskDialogOpen`），只有本次主动发起的才弹（`mergeMediaProcessingTaskState`）。
- 破坏性或难察觉的操作（删除、全局屏蔽、覆盖、放弃下载）必须有应用内确认或就地撤销。

### 本地缓存状态

- 清单要完整：每类真正落盘/落库的缓存（磁盘目录、sqlite 表分组、浏览器内存）都列条目，没有内容也显示 0；未归类文件保留"其他本地数据"兜底。
- 每条带 `note`（是什么、清了会怎样）、落点、数量口径（文件/记录/内存条目）；体积只报实测值。
- sqlite 分组定义集中在 `server/sqliteStorage.mjs` 的 `databaseCacheGroupDefinitions`（表名写死）；新增表要么进已有分组，要么新建。
- 清除数据库分组只能走 `clearDatabaseCacheGroup`，绝不按 path 删（`storage === "database"` 的 path 是 sqlite 本体，rm 会删库）。
- 磁盘总量与文件数用 `dataRoot` 真实统计；数据库分组只贡献逻辑记录数，`sqlite-database` 物理文件不重复计；无独立文件的项只做只读汇总。
- 一次性迁移产物（旧版遗留 JSON）导入后删除，否则一直算"其他本地数据"。

## 数据身份与持久化

- `label`、Tag 都是可重复的显示元数据，不能当唯一标识；关联、合并、相似关系用归一化 key、`videoId` 或全局 id。
- 全局媒体库下 `video.id` 必须含 `mediaRootId`；旧数据用旧相对路径 id 映射，不假设单库内唯一。
- 浏览器添加的媒体根只有目录句柄与相对路径；补本机绝对路径写 `localPath`，不覆盖 `path`。
- 自动"中文字幕"是同目录 `-translated.srt/vtt` 派生的只读系统标签，与手动同名标签身份独立；展示去重，搜索/排除/统计按归一化标签视为等价。
- 搜索 `-关键词` 排除要覆盖普通标签、演员名称与别名。
- 番号识别（复制与分组共用）排除 `HEVC-10bit`、`X264-10bit`、`YYDM-11FANS` 这类"数字后粘技术词"；数字后只粘 1~2 个字母的 `ABP-123C`/`MXGS-846UC` 仍算番号；有真番号时照常识别。
- 番号提取口径只有一份：`src/videoAvidCore.mjs`（`extractFilenameAvid`/`normalizeAvidKey`），`playerSeriesUtils.ts` 与 `mediaPathUtils.ts` 只再导出，服务端 `import` 它；比较键归一大小写、分隔符与全角。
- 影片标签"删除"是软删除：隐藏清单在偏好 `hiddenVideoTags`（归一化 key），`videoTags`、进度、时长不动；只在 `App.tsx` 的 `effectiveVideoTags` 一层过滤（`filterHiddenVideoTags` → `mergeVideoTagStores`），系统标签不参与隐藏，读标签的界面都走这个口径。
- 标签"修改"是真改：`renameVideoTag` 全库替换（同影片已有目标标签就合并），同一笔保存同步 `recentVideoTags`、隐藏清单与按标签筛的片单 key；删除/恢复只写偏好。
- 删除标签要应用内确认 + 提示条"撤销"；隐藏清单能在标签管理弹窗查出并恢复（`src/tagManager.ts` 纯逻辑，`TagManagerDialog`，控制器 `useVideoTagManager`）。
- 标签管理只管影片标签；`actorTagDefinitions` 的演员标签只读（改名会让演员归属失效）；看图标签走图集自己的弹窗。

## 媒体库与扫描

- 依赖 `ffmpeg`/`ffprobe` 前必须确认 `source !== "browser"` 或存在已验证的 `localPath`，不让入口可点后才报错。
- 媒体库身份不是目录名（browser 目录只给句柄和目录名，`F:\学习资料` 与 `G:\学习资料` 同名）：新增目录必须先用句柄 `isSameEntry` 证明（句柄按 rootId 存 IndexedDB，见 `src/mediaRootDirectoryIdentity.ts`，移除时一起丢）；证明不了又同名由用户在"已有同名媒体库"弹窗选"重新扫描 / 添加为新库"（判定在 `src/mediaRootDirectoryMatch.mjs`），**绝不按目录名替用户认定已添加**。只有选了"添加为新库"客户端才带 `allowDuplicatePath`，服务端 `upsertMediaRoot` 也只对 `source === "browser"` 放行同名 `path`（browser 的 `path` 是目录名，真实路径只写 `localPath`）。
- 定位文件不要用 `explorer.exe /select,<路径>`（长中文/方括号路径会打开「文档」）：只传所在目录一个参数，接口回 `absolutePath` 与 `directory`，提示条按 `directory` 回话；一律 `shell: false`、路径作单个参数、cwd 固定为数据目录。
- 不在首页或全局扫描阶段批量跑 `ffprobe`/`ffmpeg`；兼容性探测按需触发、缓存或限并发。
- 服务端缩略图尺寸必须偶数（见"缩略图"）；浏览器解不了画面时先退回服务端标准尺寸（`renderVariant`），服务端错误要与浏览器原因一起回传，不吞成一句英文失败。
- 刮削与整理归 Amane：库开 `automation=scrape` + `auto_organize=true` 时新影片由它改名/移动，本应用只在用户显式点"刮削元数据"时兜底；整理会换掉相对路径与影片 id，只有重扫才由 `migrateMovedVideoData` 按"番号 + 大小"接回进度/标签；回到页面且距上次成功扫描 ≥10 分钟必须自动重扫（判定只在 `src/libraryAutoRefresh.ts`）。
- 服务端扫描必须复用小文件与特殊命名过滤规则（如 `theme_video`、`trailer`）。
- 改 `videoExtensions` 必须同步 bump `mediaScanDirectoryCacheVersion`，否则旧缓存继续复用、新格式扫不出来。
- 早期「马赛克修复 / 剪辑拼接」临时产物命名口径只有 `src/mediaTaskArtifactNames.mjs`（`server/mediaTaskArtifacts.mjs` 只补路径与清扫）；扫描入库、库外清理分类、重启清扫都要认它，否则出现"幽灵影片"（`.X-lada-*/output.mp4`）或残留删不掉。
- 浏览器不解封装的容器（`.wmv`/`.avi`/`.flv`）允许入库保证"看得见"，"能不能播"由 ffprobe 判定而非扩展名：内部 H.264 走无损转封装（`remuxRecommended` + `canRemux`），VC-1/WMV3/MPEG-4 ASP 才是 `unsupported`；`.mkv` 通常能播（Chromium 的 WebM 解封装器覆盖 Matroska），状态相同但原因不同，文案不合并。
- 既有能力必须确认真有 UI 入口（`getCompatibleMediaAction` 与 `compatibleMediaConfirm` 曾只有弹窗和控制器，整体死代码）。
- 播放兼容判定新增字段（如 `containerUndemuxable`）必须让客户端 `playability` 缓存失效重探：口径在 `src/mediaPlayabilityCache.ts` 的 `isUsableCachedPlayability`，落库、合并扫描结果、按需探测三处共用。
- 自动加载同目录 `-translated` 字幕不能只看扫描缓存，要即时检查当前影片真实目录。
- 全局媒体库与看图扫描接口必须合并并发请求（StrictMode/重复操作会同时遍历大目录）。
- 下载、缩略图等共用后台任务组件：首页侧栏与顶部入口复用同一列表，不放媒体库展开区；顶部入口用悬停浮层而非弹窗；下载检测不依赖当前视图或展开状态，完成后主动刷新媒体库并移除条目。
- 迅雷 BT 完成检测要兼容按任务名创建的子目录，不能只拼 SavePath 与 FilePath/FileName；等待阶段文案用"等待文件就绪"。
- Vite dev server 必须忽略 `.local-web-player-data`、`dist` 等生成目录（避免 `EMFILE`）与 `.文件名.<pid>.<uuid>.tmpdir/`（`**/*.tmpdir{,/**}`，连目录本身一起匹配），否则 Windows 上 `fs.watch` 抛 `EBUSY` 且没人接管 error 事件会崩 dev server。
- 片库搜索是**全部已配置媒体库**的全局搜索，不按媒体模式（追番/特殊）筛选，不用继续观看卡片当主要候选；AI 搜索无有效 `matchIds` 时不展示自由文本解释。

## 看图模式

- 看图媒体库与影片媒体库独立维护，支持添加多个本地文件夹并合并；新增用追加模式，旧单目录句柄自动迁移为第一个看图库，不扫描影片库或其他本机目录作回退。
- 刷新后首次进入先立即显示缓存，再后台扫描已保存且仍有权限的看图库；完成前保留现有卡片与封面，无权限目录保留身份并提示重新授权。
- 目录选择用 `showDirectoryPicker({ mode: "readwrite" })`；无写权限只清该库的授权与扫描条目，保留媒体库身份并提供逐库重新授权。
- 看图界面顶部不显示影片模式的全局"新增媒体库"；管理区提供新增、刷新全部、逐库状态、重新授权与移除，空状态保留"新增看图媒体库"。
- 图片多时用分页/窗口化，不一次渲染全部卡片或缩略图；blob URL 只为当前分页封面、阅读图片与可见缩略图按需创建，翻页/切换时回收。
- 阅读页顶部不显示图集名称/路径；收藏、标记已读、重读靠右同一行。
- 低分辨率图放大时图片元素占满舞台，用 `object-fit: contain` 保持比例；阅读舞台不用遮挡图片的原生 `title`。
- 沉浸式阅读同时隐藏全局顶栏（不保留标题/首页/主题切换占位），隐藏规则要覆盖 `.app-shell.home-view .top-bar` 的 `display: grid`。
- 竖向连续阅读时上下键单次滚动视口高度的 5%；按住用逐帧连续滚动，不依赖系统按键重复。
- 删除浏览器目录里的视频或图片只用 `queryPermission`，不调 `requestPermission({ mode: "readwrite" })`；无权限用应用内提示中止。
- 图片删除必须应用内确认；缓存图缺 `parentDirectory` 时用已保存根目录 + 相对路径重解析；删除后只更新当前图集缓存条目（数量/大小/更新时间，必要时移除空图集），不重扫整个目录；确认后反查文件是否仍存在，失败原因显示在弹窗内。

## React 与异步状态

- React state updater 必须纯函数，不修改 ref 或外部状态。
- 设置 `isScanning` 的扫描函数在函数内用 `finally` 复位，覆盖权限拒绝、取消与提前返回。
- 用 runId/取消标记丢弃旧异步结果的 effect，不能把 `loading` 当可跳过的终态；新一轮 effect 要重新发请求或接管旧请求。

## 浏览器检查

- in-app browser 的 `evaluate` 不一定暴露 `CSSStyleRule` 构造器；检查样式用 `selectorText`/`style` 判断，不依赖 `instanceof`。
