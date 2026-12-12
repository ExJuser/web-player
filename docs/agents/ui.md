# UI、播放器与看图

改播放器、首页、片库、演员档案、看图模式或缩略图之前先读本文。

## 播放器与全局限层

- 移除播放器顶部入口只影响播放器视图，不删首页"看图""新增媒体库""本地缓存"入口。
- 播放器常驻顶部控件不得覆盖画面；压缩空间用画面外的紧凑信息轨；只有用户主动展开的临时面板可覆盖画面。
- "画面出不来"的原因与补救放画面区中央 `PlayerStageNotice`（与投屏、画中画同一套卡片），不塞进播放设置；只有"能播、只需修索引/时间戳"的维护动作留在播放设置。
- "画面出不来"三个口径缺一不可：`containerUndemuxable`（服务端 ffprobe，不按扩展名猜）、媒体元素 `error` 事件、`isVideoTrackUndecoded`（ffprobe 有视频轨 + `readyState >= HAVE_CURRENT_DATA` 却 `videoWidth === 0`）。第三个必须留：Chromium 播 mpeg4/MPEG-4 Part 2 时 `error` 为 null、`readyState` 4、音频照放、`videoWidth` 0、`totalVideoFrames` 0，只靠前两个就是有声黑屏无提示。`unsupported`（HEVC/10-bit）不能断言"播不了"，用户可能有硬解。
- 播放器底栏（`.control-bar`）分两行：进度行 + 一条控制坞 `.control-row`。材质统一在坞这一层（顶沿高光 + 收边描边 + 底部内阴影 + 外投影，走 `--bar-dock-*`），坞里四个分区 `.control-primary-playback`（传动键与音量）、`.control-secondary-strip`（倍速、字幕）、`.control-primary-view`（画面）、`.special-stats-control`（播放数据）只负责排布，各自不再带底与描边；分区之间靠一根 20px 上下渐隐的刻度线（`--bar-hairline`）分隔。分区是真实容器，不要再加 `display: contents` 把它解散回一排按钮；分区内控件一律无边无底（幽灵态），hover 才浮一层底，只有下拉芯片常驻一层极淡凹槽以便和"点一下执行"的图标区分。颜色只用两族语义：青色 `--bar-accent` 给控制与开关，金色 `--bar-gold` 只留给标记高能、标签这类影片资料动作，实心色与正圆只留主播放键 `.play-toggle` 一个（36px，其余键 `--bar-size` 32px + `--bar-radius` 8px）。倍速属于播放调节，跟字幕同一组，不占传动键的位置，但它不再是 `ControlSelect` 下拉：`src/PlayerRateMenu.tsx` 是一枚文字芯片（`.rate-menu-trigger`，「倍速」+ 青色当前档 `.rate-menu-value`），点开向上浮出深色竖向列表 `.rate-menu-list`（`role="listbox"`，降序、当前档青字、hover 项浮亮底、选中即生效并收起）；设置齿轮在画面区（跟全屏同一侧手边），全屏/影院藏 secondary-strip 时它仍可用。音量同样不再是常驻滑轨：底栏只留 `src/PlayerVolumePopover.tsx` 的喇叭图标（`VolumeX/Volume1/Volume2` 按 <50% 切换），hover（鼠标）或点击浮出 `54px` 宽的竖向浮层——顶端数值 `.volume-popover-value` + 旋转 `-90deg` 的 `.volume-popover-slider`，填充比例仍走 `--volume-fill`（静音按 0 显示）；鼠标点图标是静音开关，触屏点图标才是开合面板，离开延迟 300ms 收起、点外部或 Esc 收起并把焦点还给图标。底栏的悬停/按压动效按图标语义分开写（齿轮 rotate 90°、音量两下脉动、全屏四角外扩、画中画缩进、标签轻转、字幕两条线上下错位、其余上浮 1px + 底部青色微光），统一在 `src/styles/features/player-bar.css` 里以 `> svg` 为作用点，`prefers-reduced-motion` 全关。浅色主题与全屏/影院只换 `.control-bar` 上的 `--bar-*` 变量，不逐条重写控件规则；两个浮层都 portal 在 `.control-bar` 之外，自带 `--popover-*` 变量并在浅色主题下单独覆盖。宽度分级：≤1320 只收字幕下拉宽，≤720 转两行网格且尺寸由 `--bar-size` 派生（44px 触控）。
- 画面区（`.control-primary-view`）从左到右是一条完整的"看片动线"：投屏｜标签·画中画·播放与画面｜全屏，用 `--bar-hairline` 刻度线（`.control-primary-view-divider`）分组，按钮间距 6px（≤720 给 4px）。影院模式、隐私模式、画面旋转、高能开播、键盘快捷键全部进齿轮面板的「画面」「播放」「帮助」分区（`src/PlayerViewSettings.tsx` 提供开关与旋转键，`PlayerOptionControls.tsx` 负责行布局），每行带中文标签和开关状态；不要再往底栏补无字图标——曾经一排 8 个图标挤在一起，谁也认不出来。
- 播放设置只有一个入口（齿轮），面板标题「播放与画面」，分区固定为 画面（影院/隐私/旋转）→ 播放（片源/模式/快进快退/长按倍速/高能开播）→ 字幕样式 → 帮助（键盘快捷键）；不要再拆出第二个设置菜单。
- 底栏弹出的浮层只走 `src/useAnchoredPanel.ts` 定位：portal 到全屏元素或 `.app-shell`（控制条有 overflow 收起动画、坞有 `backdrop-filter` 层叠上下文，留在里面会被裁），fixed + 贴锚点向上、放不下翻下、四边夹 12px、<720 转整宽。窄浮层传 `align: "center"`（默认 `"end"` 是右对齐）配合 `sheetThreshold: 0` 就不会被拉成整宽——音量和倍速列表都这么用。以后再有底栏浮层沿用这一份，不要再各写一套 right/bottom。
- 站点评分与标签编辑不再占底栏文字芯片：评分只在详情/侧栏展示；标签编辑是 `.control-primary-view` 里的 `.tag-action` 图标按钮（有标签时 `active` 并带 `.tag-action-count` 数字角标），入口命令仍是 `player.tags.edit`。
- 桌面双栏：播放器边框从紧凑顶栏下方连续延伸到与侧边列表对齐的底边；`.player-frame`/`.player-top-rail` 始终占满播放器列，不按视频宽高比收窄或 `align-self: center`（否则竖屏下顶部操作栏和画面缩成屏幕中间一条浮岛）。侧边列表宽度手动与自适应都封顶 `playlistResizeMaxWidth`（否则竖屏会撑到 1500px+、条目卡片整片留白），腾出的宽度给播放器列。
- 禁用原生 `alert`/`confirm`/`prompt`，确认、错误、权限提示用应用内弹窗或就近状态。
- 全局提示条必须是固定定位浮层（不能进布局流）；进行中状态只更新文案不弹；默认 `pointer-events: none`，只让关闭按钮可点。播放器视图也要渲染它（`isNonPlayerViewVisible ? !isPhotoImmersive : !isPrivacyMode`），否则播放器内动作全无回执：贴画面左下角、`.is-player-stage` 抬到控制条上方、让位高度用 App 实测的 `--player-control-bar-height`（收起态的 5px 不采信），隐私模式与看图沉浸式不显示。离散回执（复制番号/演员名、片段边界）走提示条，音量/倍速/快进等连续反馈留画面中央 OSD。
- 顶栏标题（`relativePath`）要能拖选复制任意片段：`.player-top-current-title` 放开 `user-select: text`，拖选收尾的那一下 click 不得触发"复制番号"（`PlayerTopBar` 的 `handleTitleClick` 用"选区非空且落在标题内"拦），否则刚选好的选区会被番号覆盖进剪贴板。标题上不挂右键菜单，点击复制番号走 `videoAvidCore.mjs` 的 `extractFilenameAvid`。
- 时间轴新标记类型只能放既有 34px 轨道内的空带（高能带下方约 5px），不增轨道高度、不加覆盖画面的常驻行。拖拽过程只更新本地预览、松手才写库；命中区按标记宽度左右 28% 判边界、中间判平移；纯计算在 `src/timelineMarkerDrag.ts`。
- 长按倍速的上/下键与音量按 `isHoldSpeedActive` 分流：生效时走 `stepHoldPlaybackRate`（档位即 `holdRates`，两端夹住不回环）并写回 `holdPlaybackRate` 偏好；`holdRates` 上限 8x（普通倍速 3x）。定制小窗里一次调整只在松手时回报一次，否则主窗口会把倍速刷回固定值、长按倍速当场失效。
- 片段缩略图按各片段时间点独立取帧，不复用影片代表图；片段列表分页复用影片列表的分页交互与 UI；连播的"正在播放"放片段面板标题栏；连播以整个媒体库为队列，支持跨影片连播与跳段。
- 浏览器画中画与投屏同属"画面已搬走"（播放器只是 CSS 隐藏、小窗仍活着）：回首页/片库/探索不暂停，自定义小窗的 `activeVideoId` 不置空，只有隐私模式与投屏收小窗。后台任务列表显示播放/暂停/播完与「退出画中画 / 返回播放器 / 继续播放」，行数与显示门槛统一走 `src/backgroundTasksSummary.ts`；"返回播放器"是静默收窗（把画面搬回主窗口，不暂停、不提示），只有用户主动关窗才"关窗即暂停"。
- 定制画中画小窗搬的是同一个 `<video>`，它必须继续挂在主窗口 React 树里（`currentVideo` 清空时也留）：换成占位节点或摘掉会让 React 对已在小窗文档的节点 `removeChild` → `NotFoundError` → 无错误边界时整树卸载、画面落到 `document.body`。任何会整体卸载画面的入口先同步收小窗；小窗挂在该元素上的原生监听器（点击播放、play/pause）要逐个拆，否则退出后点画面 toggle 两次且每次开关多叠一层。

## 通用样式与布局

- 修 UI 溢出时同时检查文本横向约束、换行、行高、高度与实际裁切方向；用户要求调高统计栏时优先加容器及子项高度。
- 移动端按钮同排问题同时检查全局按钮宽度与 flex 收缩规则。
- 浅色/深色适配同时检查 `.app-shell.theme-light` 与 `:root[data-theme="light"]`。
- 自定义弹出菜单内的原生 `button` 必须显式设背景色与禁用态，两套主题都覆盖。
- 不暴露原生滚动条，滚动区用项目自定义样式。
- 不用 `input[type=file][webkitdirectory]` 选目录；用 File System Access API，不支持时给应用内提示。

## 首页与片库

- 首页"继续观看"左侧视觉容器严格保持 `16:9` 比例并使用 `object-fit: cover` 铺满画面（高度由左列 16:9 宽度自然撑开），主标题用文件名（去扩展名），不用推断系列名或文件夹名，文件夹只作辅助位置；标签自然换行。
- 标"断点"的画面按已保存进度精确取帧，代表图只能作回退并标"预览"；加载断点图用中性占位（不先显示代表图再切换），完成淡入，生成失败才回退"预览"。
- 首页主栏按「看片发射台」排布：续播主卡 → 最近在读 → 快捷场景胶囊与手气挑片（`HomeQuickLaunchSection`）→ 最近入库单行分页带（`HomeRecentAddsSection`，宽屏 4 列等分，标题栏 `‹ ›` 翻页）→ 常看演员发现带（`HomeDiscoverySection`，未满一行自适应铺满、超出按 6/5/4/3 列单行分页）→ 紧凑片单队列（`HomeQueueSection`，单行分页 + `还在看 / 收藏未看 / 最近观看` 三档 Tab 切换）；右栏保留媒体库、后台任务、影片库统计、可点击跳转片库的标签统计（`HomeTagStats`）、本地缓存与贴底局域网地址。首页快捷场景的数字口径直接复用 `libraryBrowse.ts` 的 `getLibraryWatchState` / `getLibraryScrapeState`。
- 首页搜索用顶部居中常驻输入框（桌面最大宽 1150px），同宽且不被父容器裁切的浮层实时展示全部媒体库结果，带 288×162 缩略图，字号与大图协调，不只跳转播放器搜索。
- 片库封面墙桌面 7 列（1500/1280/1040/820/620 → 6/5/4/3/2，≥1800→8、≥2240→9），无限加载 +「加载更多」兜底，无页码；屏外卡片不登记缩略图需求（`useVideoThumbnail` 的 `enabled`），否则滚几屏就塞几百张进队列。
- 片库顶部是「页头 → 筛选轨 → 结果条 → 封面墙」四段（设计稿与映射见 `docs/design/library-redesign.md`）：标题就是当前视图名（`全部影片 / 未刮削待整理 / 在看 / 收藏未看`，手动改条件回落到「全部影片」）；筛选轨上每个分面一个 chip，已设置时 chip 自己显示值并带独立 ×，不再有单独一行「已选条件」。
- 片库一个浮层只有一条滚动区（`.library-option-list` / `.library-sheet-body`）：分面面板与「全部筛选」抽屉内部禁止再套 `max-height + overflow`，否则就是滚动条套滚动条；重渲染要恢复 `scrollTop`，选择一项不该把人送回列表顶部。
- 标签/演员这类三位数以上的长列表不做「全部 N」一次性展开：默认一批 40 个、超过 13 个给搜索框、已选项置顶（上限 24），底部「再显示 N 个」。列表量级到几百时虚拟滚动只解决高度、不解决检索，别把它当替代方案。
- 侧边播放列表用任一排序口径时，卡片必须展示对应字段值，缺失给明确占位。
- 番号分组只合并相邻影片：文件名排序按番号聚块（块内按文件名），不被站点名/字幕组前缀拆散；不要改成跨位置全局收集（分组顺序与列表索引会错位）。"演员名称"排序按第一位演员归组，无演员的排末尾且不互并；不复制条目（索引、队列、缩略图、分页都按唯一影片计）。
- 影片卡片的操作菜单与详情箭头独立高亮，不靠整卡 hover 触发。
- 缩略图、扫描、刮削等共用后台任务组件：首页侧栏与顶部入口复用同一列表，不放媒体库展开区；顶部入口用悬停浮层而非弹窗。列表行类型只有 `thumbnail`/`scan`/`metadataScrape` 与投屏、画中画（离线兼容 MP4 行已随实时 HLS 切换下线，下载行已随迅雷下载链路一起下线，清理行已随库外清理一起下线）。

## 演员档案

- 演员档案与待归档片目用无限滚动，无分页/页码/每页数量；不设"主档案"大卡，所有演员卡同规格；封面（卡片与档案首图）2:3 竖幅、优先 Amane 头像，网格按 240px 最小宽度自适应（约 7 位/屏），演员详情内的影片缩略图仍用 800:538。
- Amane 头像必须经 `/api/player-data/actor-images/<id>` 代理缓存到 `amane-actor-covers/`，不下发外部 URL 或 token；无头像时回退影片同名海报/截帧。演员缩略图留白用当前主题的卡片正文背景色（不用紫色渐变）；由影片画面生成的缩略图用 `object-fit: cover` 并允许裁切，同名图片与独立封面完整显示。
- 换封面入口是「更换封面」弹窗（`src/ActorCoverPicker.tsx`），分 Amane 候选图 / 库内作品剧照 / 本地上传三区，点选即设为封面并关窗。候选图仍然只走本机接口：Amane 第 N 张是 `/api/player-data/actor-images/<id>/candidates/<index>`，服务端按 `createAmaneActorImageCacheKey(actorId, index)`（主图 `<id>`、候选 `<id>.c<index>`）各存一份，浏览器只拿服务端给的下标再拼本机 URL。Gfriends 官图源（`server/gfriendsActorImageSource.mjs`）目前只有服务端接口骨架（`/api/player-data/actor-images/gfriends`），前端分区尚未接。
- 所有封面入口（本地上传、服务端候选图、库内剧照）都过 `src/actorCoverImage.ts` 的同一个 2:3 裁切：480×720、横向居中、纵向按锚点取（`top` 默认给剧照与官图，`center` 给手动上传），别处不再自己算裁切框。
- 演员表弹窗里每位演员都能进自己的档案（按钮挂各自行尾，不只给第一位）；显示名与档案 id 按归一化 key 对齐，未收录的只保留复制。

## 缩略图

- "哪些影片要缩略图"只能由渲染组件用 `useVideoThumbnail(video)` 登记（挂载 acquire / 卸载 release），禁止在 `App.tsx` 或视图里维护手写清单（累计排行 Top 10 曾因此空白数月，卡片看起来和"生成失败"一样）。新界面用 `useVideoThumbnail` 或 `HomeCardThumbnail`，不在组件里直接读 `playlistThumbnailStore`（`thumbnail-demand-contract` 测试会拦）。
- 缩略图失败不能由 `<img onError>` 写终态：调 `thumbnailScheduler.reportThumbnailImageError`（先自动修复一次），按 2s/8s/30s 退避、三次后留原因；卡片给警示与重试，后台任务行保留「重试失败项」。
- 目标尺寸必须偶数（列表 320×180、标准 960×540），`src/playerConstants.ts` 与 `server/videoThumbnailService.mjs` 同改；`pad` 在 yuv420p 下不接受奇数（历史上的 240×135 让所有真实影片报 `Padded dimensions cannot be smaller than input dimensions`）。
- 清空缓存必须调 `invalidateThumbnailUrls()` 让客户端 URL 失效重排；只删盘会整列表 404 被误判成失败。
- 服务端查询口径只有 `POST /api/player-data/thumbnails/query`（批量答 `ready/queued/rendering/failed` 并入队），客户端不逐张 fetch 或 POST `/generate`；旧运行时保留 60 秒逐张兜底（`legacyThumbnailModeUntil`）。`thumbnailId` 过 `sanitizeStorageId`（禁 `../`），单批上限 200，失败带 `reason/retryable`，环境类错误（源文件不存在、未绑定本机路径、无 ffmpeg）不自动重试。
- 队列状态由 `videoThumbnailService` 的 `getStats/getStatus` 回答并上报 `describeDevRuntimeWork` 的 `thumbnailJobs`，不在路由里另建队列状态；手动重试要同时清客户端退避与服务端记录（`POST /thumbnails/retry`）。
- 缓存版本与键哈希只在 `shared/thumbnailCacheContract.mjs`；覆盖率按"扫描结果 × 缓存实际文件"算，不拿目录文件数冒充。
- 原生字幕 `::cue` 的字号/字体/粗细用明确宿主类与静态 CSS，不用自定义属性。字号必须**同时**下发到 `::cue` 与 `::-webkit-media-text-track-container`：Chromium 会用系统字幕外观生成 UA 样式表覆盖 `::cue` 的 font-size/color/background/font-family/text-shadow（`!important` 也压不过；`font-weight`/`visibility` 不受影响），缺容器那份就会出现"文本字幕轨加载后调不了字号"。

## 搜索历史

- 搜索历史（`src/videoSearchHistory.ts` + `useVideoSearchHistory`，只落 localStorage）只记真的打开过结果与显式发起的搜索；清空走应用内确认；聚焦判定挂整块 `section.video-search`，挂输入框会让浮层在 Tab 到历史标签时先卸载。
- 2026-12 已下线 Ctrl/Cmd+K 命令面板（`src/CommandPalette.tsx`、`src/commandRegistry.ts` 等），不再要求所有入口同步注册到动作总线。

## 投屏

- 修大屏投屏进度必须查媒体容器时长索引、HTTP 文件长度与 Range 支持，不能只补 DIDL 时长或用网页/服务端估算代替。
- 所有 DLNA 投屏会话必须能在首页/顶栏「后台任务」看到并手动断开（网页中断后电视仍在播，只回"该设备已有投屏会话"会让同一台电视再也投不上去）；`deviceBusy` 要指出断开入口，会话被别处断开要回退未投屏状态。电视失联（SOAP 异常）连续计数、标 `disconnected` 留痕，持续失联由服务端收掉会话。

## 书架（原「看图」）

- 看图媒体库与影片媒体库独立维护，支持添加多个本地文件夹并合并；新增用追加模式，旧单目录句柄自动迁移为第一个看图库，不扫描影片库或其他本机目录作回退。
- 刷新后首次进入先立即显示缓存，再后台扫描已保存且仍有权限的看图库；完成前保留现有卡片与封面，无权限目录保留身份并提示重新授权。
- 目录选择用 `showDirectoryPicker({ mode: "readwrite" })`；无写权限只清该库的授权与扫描条目，保留媒体库身份并提供逐库重新授权。
- 书架顶部不显示影片模式的全局"新增媒体库"；管理抽屉提供新增、刷新全部、逐库状态、重新授权与移除，空状态保留"新增书架媒体库"。
- 图片多时用分页/窗口化，不一次渲染全部卡片或缩略图；blob URL 只为当前分页封面、阅读图片与可见缩略图按需创建，翻页/切换时回收。
- 阅读页顶部不显示图集名称/路径；收藏、标记已读、重读靠右同一行。
- 低分辨率图放大时图片元素占满舞台，用 `object-fit: contain` 保持比例；阅读舞台不用遮挡图片的原生 `title`。
- 沉浸式阅读同时隐藏全局顶栏（不保留标题/首页/主题切换占位），隐藏规则要覆盖 `.app-shell.home-view .top-bar` 的 `display: grid`。
- 竖向连续阅读时上下键单次滚动视口高度的 5%；按住用逐帧连续滚动，不依赖系统按键重复事件。
- 删除浏览器目录里的视频或图片只用 `queryPermission`，不调 `requestPermission({ mode: "readwrite" })`；无权限用应用内提示中止。
- 图片删除必须应用内确认；缓存图缺 `parentDirectory` 时用已保存根目录 + 相对路径重解析；删除后只更新当前图集缓存条目（数量/大小/更新时间，必要时移除空图集），不重扫整个目录；确认后反查文件是否仍存在，失败原因显示在弹窗内。
- 一本书的坐标只由 `shared/photoBookModel.mjs` 定义：根下第一级 = 系列，第二级 = 话（压缩包是去扩展名的文件名），更深的目录压平进同一话；根目录直属的图集没有系列，自己就是一张卡。服务端 `server/mediaRoots.mjs` 与浏览器 `src/photoAlbumScan.ts` 都必须调 `describePhotoBook`，不许各写一份「哪一级算一本」。
- ZIP/CBZ 只认 ZIP 容器：结构解析在 `shared/zipArchiveCore.mjs`（唯一一份），服务端 IO 在 `server/zipArchive.mjs`，浏览器走 `src/photoArchiveReader.ts` 的 File 切片 + `DecompressionStream("deflate-raw")`。压缩包页不进 `photoExtensions`，其 url 是 `/api/photo-albums/archive-entry?root=&archive=&entry=` 或用 `archiveFile`/`archiveEntryName` 现场解压，别把包内条目名字当成真实文件路径喂给 `resolvePhotoPath`。
- 书架根层就是书架：`src/photoShelf.ts` 把章节聚成系列卡（复用 `.photo-album-card` 骨架），点系列卡是进章节层而不是开阅读器；卡片角标显示话数，进度只算真正翻到末页的话。
- 首屏四段固定：`PhotoShelfHeader`（标题 + 全量计数 + 管理入口）→ `PhotoResumeBand`（只在根层、只收真翻过页的书）→ `PhotoShelfFilterTrack`（状态五档 + 来源 + 标签 + 排序 + 方向 + 搜索）→ `.photo-shelf-grid` + `.photo-shelf-sentinel`；管理抽屉不占路由。
- 层级、状态、来源、标签、排序、方向、搜索词与页码全部住在 `#/photos?status=&root=&tag=&sort=&dir=&q=&page=&series=`，`src/appRoute.ts` 的 `PhotosRoute` 是唯一序列化处；筛选/排序/搜索/翻页用 replace，进系列与阅读器用 push；等于默认值的参数不写进地址。
- 分面过滤必须在聚合之后（`buildPhotoShelfView`）：先按图集过滤会把系列拆成剩下几话。状态计数永远跑全量，来源/标签计数在其余分面生效下算。
- 「未读 / 在读 / 已读」只在 `src/photoShelfState.ts` 判定一次，单本与系列各一个函数；卡片状态角标、chip 计数、空态都用它，不许另写一份。
- 卡片只有封面 + 角标 + 状态 + 标题 + 一行进度；路径、大小、更新时间、标签、收藏、从头读、删除进 `.photo-book-menu`，⋯ 按钮 / 右键 / Shift+F10 三路可达，Esc 关闭且焦点回到触发点。系列卡不给删除。
- 书架网格是**瀑布流**：分列由 `PhotoShelfSection` 用 JS 算（按估算高度挑最矮的一列追加，列容器 `.photo-shelf-column`），卡片封面按原图比例 `aspect-ratio: var(--photo-cover-ratio, 0.75)` 定高，横图不再被裁成 3:4。**不要改回 CSS 多列**：`column-count` 在追加内容时会整块重新平衡，已画出的卡片集体换位置，滚到底加载时页面会剧烈抖动。比例只来自 `src/photoCoverThumbs.ts` 解码时量到的 `ratio`（宽/高，收敛 0.5–1.8），不在别处另算一份；分列时第一次见到某本书就取一次比例快照（`columnRatioSnapshots`），之后不再改，避免缩略图陆续解码导致整片重排。
- 书架不做页码翻页，改成「滚到底再铺一批」：地址里的 `page` 记的是已经铺到第几批（每批 = 当前实际列数 × 固定 3 行），刷新/后退还停在同一深度；`.photo-shelf-sentinel` 的 IntersectionObserver 自动加一批，同一个 `loadedCount` 只触发一次，按钮留着给键盘与自动没触发时兜底。密度是本机偏好 `shelfColumns`（每屏列数，4–10，默认 6，入口在书架管理抽屉的「书架密度」），不进地址；实际列数 = `min(偏好, 屏宽 ÷ --shelf-card-min 140px)`。
- 筛选轨不做横向滚动（`overflow` 会把 `ControlSelect` 的浮层一起裁掉），窄视口折行；列数只由 `--shelf-card-min` 与容器宽度算出，不再写 `--photo-album-card-width`。分面 chip 的前缀（「标签：」）走 `ControlSelect` 的 `prefix`，触发器是三列栅格（前缀 / 值 / 箭头），多出的一列不许把箭头挤到第二行。
- 空态按六种分：加载中 / 从未添加库 / 扫到 0 本 / 需重新授权 / 搜索无结果 / 筛选无结果，每种都要给可执行按钮。
- 系列层只留排序与搜索（搜索词筛章节），状态 / 来源 / 标签分面收进书架层：留着按不动的 chip 比不显示更糟。
- 书架封面一律走 `src/photoCoverThumbs.ts` 的 `usePhotoCoverThumb`：原图直接进网格会把同屏几十张几千万像素的位图一起解码（单张几十 MB），滚动必然掉帧；缩略图没做好时画占位底，失败才回退原图。滚动容器 `overflow-y` 用 `scroll` 常驻滚动条，避免滚动条出现/消失抖动列数。
- 管理抽屉里复用 `PhotoTagStats` / `PhotoRootStatusCard` 时传 `variant="embedded"`：它们自己不再渲染标题与折叠开关，抽屉只提供小标题，否则会出现两层标题加错位按钮。
- 坏包/加密包/空包只写 `scanIssues` 并在界面如实说明「无法读取压缩包」，绝不生成空图集或静默丢弃；扫描缓存版本 `PHOTO_ALBUM_SCAN_CACHE_VERSION` 随 album 字段一起升。
- 首页「最近在读」只收真翻过页的书（`imageIndex > 0` 或已读完），按 `progress.updatedAt` 倒序，点整行走 `openPhotoAlbum(album)` 的默认续读（不带 `fromBeginning`）；该卡不进看图视图，封面预取由 `usePhotoObjectUrls` 的 `homeResumeAlbums` 在 `activeView === "home"` 分支负责，否则浏览器句柄库与压缩包的封面显示不出来。

## 阅读器（书架里的阅读页）

- `PhotoViewerSection` 只收 3 个 prop：`controller` / `thumbnails` / `getImageUrl`。状态与动作的形状只写在 `src/usePhotoReaderController.ts`（`PhotoReaderState` / `PhotoReaderActions`），加一个动作改三处（类型、controller、Toolbar），不许再把开关一项项往下传。controller **不做副作用**：保存偏好、写进度、删图确认仍在 `App.tsx`。
- 阅读设置只有一份：选项表、缩放区间、沉浸常量、进度文案都在 `src/photoReaderState.ts`，面由 `getPhotoReaderSettingsGroups()` 决定（单页才有显示方式、连续才有间距）；面板只有 `src/PhotoReaderSettings.tsx`（`variant: "menu" | "inline"`），别在顶栏与沉浸条各写一套，也别再手写 `role="menuitemradio"` / `aria-checked`。
- 阅读器动作表只在 `src/PhotoReaderToolbar.tsx`：`variant: "bar" | "floating"` 决定容器类名与文案长短，动作与禁用判定写一次。沉浸悬浮条的触发按钮不给 class——`.photo-immersive-toolbar > .photo-action-menu > button` 已经能命中。
- 沉浸显隐只有一份：`src/useImmersiveControls.ts`（指针移动、触屏点击、边缘进入、聚焦、1.8s 自动隐藏、设置浮层开合），阈值与延迟用 `photoReaderState.ts` 的常量，别在组件里写字面量 72 / 96 / 1800。
- `PhotoViewerStage` / `PhotoContinuousReader` / `PhotoViewerFilmstrip` 的入参保持扁平值：连续阅读靠 `memo(PhotoContinuousPage)` 挡重渲染，把 controller 对象渗进去会让每页都跟着重渲染。

## 浏览器检查（如确有必要）

- in-app browser 的 `evaluate` 不一定暴露 `CSSStyleRule` 构造器；检查样式用 `selectorText`/`style` 判断，不依赖 `instanceof`。
