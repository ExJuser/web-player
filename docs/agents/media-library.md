# 媒体库、扫描与数据身份

改扫描、媒体根目录、播放兼容判定或番号/标签持久化之前先读本文。

## 媒体库与扫描

- 依赖 `ffmpeg`/`ffprobe` 前必须确认 `source !== "browser"` 或存在已验证的 `localPath`，不让入口可点后才报错。
- 媒体库身份不是目录名（browser 目录只给句柄和目录名，`F:\学习资料` 与 `G:\学习资料` 都叫"学习资料"）：新增目录必须先用句柄 `isSameEntry` 证明（句柄按 rootId 存 IndexedDB，见 `src/mediaRootDirectoryIdentity.ts`，移除媒体库时一起丢）；证明不了又同名由用户在"已有同名媒体库"弹窗选"重新扫描已有媒体库 / 添加为新媒体库"（判定在 `src/mediaRootDirectoryMatch.mjs`），**绝不按目录名替用户认定已添加**（那会让用户既加不进新目录，点"重新扫描"又拿旧 rootId 去装另一个目录的文件）。只有选了"添加为新库"客户端才带 `allowDuplicatePath`，服务端 `upsertMediaRoot` 也只对 `source === "browser"` 放行同名 `path`（browser 的 `path` 是目录名，真实路径只写 `localPath`）。
- 定位文件不要用 `explorer.exe /select,<路径>`（长中文/方括号路径如 `G:\番剧\约会大作战\[DBD-Raws]…` 会让 explorer 无视并把「文档」打开）：只传所在目录一个参数，接口同时回 `absolutePath` 与 `directory`，提示条按 `directory` 回话；一律 `shell: false`、路径作单个参数、cwd 固定为数据目录。
- 不在首页或全局扫描阶段批量跑 `ffprobe`/`ffmpeg`；兼容性探测按需触发、缓存或限并发。
- 服务端缩略图尺寸必须偶数（见 `ui.md` 的缩略图一节）；浏览器解不了画面时先退回服务端标准尺寸（`renderVariant`），服务端错误要与浏览器原因一起回传，不吞成一句英文失败。
- 刮削与整理归 Amane：库开 `automation=scrape` + `auto_organize=true` 时新影片由它改名/移动，本应用只在用户显式点"刮削元数据"时兜底；整理会换掉相对路径与影片 id，只有重扫才由 `migrateMovedVideoData` 按"番号 + 大小"接回进度/标签；回到页面且距上次成功扫描 ≥10 分钟必须自动重扫（判定只在 `src/libraryAutoRefresh.ts`），不退化成"只在启动时扫一次"。
- 服务端扫描必须复用小文件与特殊命名过滤规则（如 `theme_video`、`trailer`）。
- 改 `videoExtensions` 必须同步 bump `mediaScanDirectoryCacheVersion`，否则旧缓存继续复用、新格式永远扫不出来。
- 早期「马赛克修复 / 剪辑拼接」临时产物的命名口径只剩 `src/mediaTaskArtifactNames.mjs`（生成功能与清扫逻辑均已删除）：剪辑是 `.片名-edit-<pid>-<时间戳>.tmp*`，马赛克修复是 `.片名-lada-<pid>-<随机串>/`。扫描入库必须继续认它，否则残留被当成正式影片（`.X-lada-*/output.mp4`）。
- 「库外清理」（扫描结果里"不在媒体库根目录下的文件"的浏览、预览、分类、删除）整块已下线：前端 `src/libraryCleanup*`、`src/LibraryCleanup*`、`src/useLibraryCleanupPage.ts` 与服务端 `server/libraryCleanup.mjs`、`server/libraryCleanupTask.mjs` 以及 `/api/media-roots/cleanup*` 路由都不在了。**扫描也不再统计 `outOfLibrary`**（`media_scan_entries` 的 out-of-library 行、`media_scan_root_commits` 的写入、根状态的 `outOfLibrary` 汇总、缓存里的同名字段一起删光）：唯一消费方是清理页入口，随功能一起消失。旧表与旧列残留无害，不要为它加迁移、也不写 `DROP TABLE`。同批下线的还有 TIFF 转码预览（`server/imagePreviewService.mjs`、`/api/media/image-preview`、`shared/mediaConstants.mjs` 的 `IMAGE_PREVIEW_EXTENSIONS`、缓存分组 `image-previews`）：它唯一的使用方就是清理页预览面板；`.tif/.tiff` 现在既不进 `PHOTO_EXTENSIONS` 也不进 `mediaExtensions`，只在索引里可见、不提供预览。
- 浏览器不解封装的容器（`.wmv`/`.avi`/`.flv`）允许入库保证"看得见"，"能不能播"由 ffprobe 判定而非扩展名：内部是 H.264 的走实时换封装（`remuxRecommended` + `canRemux`），VC-1/WMV3/MPEG-4 ASP 才是 `unsupported`；`.mkv` 通常能播（Chromium 的 WebM 解封装器覆盖 Matroska），状态相同但原因不同，文案不能合并。
- 旧离线「兼容 MP4 生成/缓存/切换片源」整条链路已下线（`CompatibleMediaDialogs`、`useCompatibleMediaController`、`/api/media/compatible/*`、`/api/media-compatible/*` 全删），改为服务端实时流式转码（`server/liveHlsService.mjs` + `/api/media-live-hls/*` + 前端 `src/liveHlsPolicy.ts`/`src/useLiveHlsPlayback.ts` + `hls.js`）：`containerUndemuxable` 打开即自动起流，`videoTrackUndecoded` 或媒体元素报 3/4 错自动降级；临时切片写 `.local-web-player-data/live-hls/` 并登记进本地缓存清单，切换影片/页面卸载/空闲 60s/服务关停自动回收进程与目录。
- 播放兼容判定新增字段（如 `containerUndemuxable`）必须让客户端 `playability` 缓存失效重探：口径在 `src/mediaPlayabilityCache.ts` 的 `isUsableCachedPlayability`，落库、合并扫描结果、按需探测三处共用；只改服务端缓存校验会让"文件放不了却一声不吭"。
- 自动加载同目录 `-translated` 字幕不能只看扫描缓存，要即时检查当前影片真实目录（识别扫描后新生成的字幕）。
- 全局媒体库与看图扫描接口必须合并并发请求（StrictMode/重复操作会同时遍历大目录）。
- 「用迅雷/下载器下载磁力、ed2k、thunder 链接」整条链路已下线（唤起迅雷、下载进度监控、下载完成入库、重复下载提示全删）：服务端 `server/thunderLinkLauncher.mjs`、`server/thunderDownloadMonitor.mjs`、`server/thunderLinkDuplicateCheck.mjs`、`server/downloadLibraryMatch.mjs` 与前端 `src/thunderLink*`、`src/mediaDownload*`、`src/useMediaDownloadMonitor.ts` 都不在了。`.xltd`/`.!qb`/`.crdownload`/`.downloading`/`.aria2` 这类下载残留现在只是普通未知文件，扫描不收录。
- 片库搜索是**全部已配置媒体库**的全局搜索，不按媒体模式（追番/特殊）筛选媒体根或影片，不用继续观看卡片当主要候选；AI 搜索无有效 `matchIds` 时不展示模型对某个候选的自由文本解释。
- 侧边播放列表的路径动作是「打开所在文件夹」，不是「复制完整路径」；接口路径只在 `src/mediaRevealClient.ts`（`POST /api/media-roots/reveal`，`App.tsx` 不出现 `/api/` 字面量），服务端解析与拉起在 `server/fileManagerReveal.mjs`（只接受「媒体库根 + 相对路径」，拼出来的路径必须仍在根内）；本机路径口径只在 `src/mediaPathUtils.ts` 的 `localRootPathForMediaRoot`（browser 取 `localPath`、local 取 `path`）。
- 「删除磁盘文件」不是只删视频：哪些文件算这部影片的附件，口径只有一份 `src/videoSidecarCore.mjs`（服务端 `server/videoDeletion.mjs` 的 `deleteConfiguredVideo` 与 `App.tsx` 的浏览器 File System Access 删除共用）。删视频后一并删同主干 NFO、`-poster/-fanart/-thumb` 与同主干字幕（`<主干>.srt`、`<主干>.chs.srt`、`<主干>-translated.srt`）；文件夹级 `poster/fanart/thumb/folder.*` 只在目录里**只有这一部影片**时才删（`shouldUseFolderArtwork` 在"多部影片同番号"时也返回 true，用它会把另一部影片的图删掉），同目录的 `extrafanart/` 剧照目录同样只在**本目录只有这一部影片**时整目录递归删（同目录多部影片共用剧照时保留，删了会把别人的剧照清空），且要删目录本身而不只是里面的图，否则剧照会把影片目录顶成非空；目录只在完全空掉时 `rmdir`、永不删媒体根。视频删失败整笔报错、不动附件；附件逐个尽力删，失败进 `failedSidecars` 并在提示条点名，不把"视频已删掉"报成失败。浏览器来源的媒体库删不掉文件夹本身，确认文案要说明「空文件夹需手动删」。

## 数据身份与持久化

- `label`、Tag 都是可重复的显示元数据，不能当唯一标识；关联、合并、相似关系用归一化 key、`videoId` 或全局 id。
- 全局媒体库下 `video.id` 必须含 `mediaRootId`；旧数据用旧相对路径 id 映射，不假设单库内唯一。
- 浏览器添加的媒体根只有目录句柄与相对路径；补本机绝对路径写 `localPath`，不覆盖 `path`。
- 自动"中文字幕"是同目录 `-translated.srt/vtt` 派生的只读系统标签，与手动同名标签身份独立；展示去重，搜索/排除/统计按归一化标签视为等价。
- 搜索 `-关键词` 排除要覆盖普通标签、演员名称与别名（不能因标签被归入演员而漏过）。
- 番号识别（复制与分组共用）排除 `HEVC-10bit`、`X264-10bit`、`YYDM-11FANS` 这类"数字后粘技术词"；数字后只粘 1~2 个字母的 `ABP-123C`/`MXGS-846UC` 仍算番号；有真番号时照常识别。
- 番号提取口径只有一份：`src/videoAvidCore.mjs`（`extractFilenameAvid`/`normalizeAvidKey`），`playerSeriesUtils.ts` 与 `mediaPathUtils.ts` 只再导出，服务端 `import` 它，不复制正则；比较键归一大小写、分隔符与全角。
- 影片标签"删除"是软删除：隐藏清单在偏好 `hiddenVideoTags`（归一化 key），`videoTags`、播放进度、时长不动；只在 `App.tsx` 的 `effectiveVideoTags` 一层过滤（`filterHiddenVideoTags` → `mergeVideoTagStores`），系统标签不参与隐藏，读标签的界面都走这个口径。
- 标签"修改"是真改：`renameVideoTag` 全库替换（同影片已有目标标签就合并），同一笔保存同步 `recentVideoTags`、隐藏清单与按标签筛的片单 key；删除/恢复只写偏好。
- 删除标签要应用内确认 + 提示条"撤销"；隐藏清单能在标签管理弹窗查出并恢复（`src/tagManager.ts` 纯逻辑，`TagManagerDialog`，控制器 `useVideoTagManager`）。
- 标签管理只管影片标签；`actorTagDefinitions` 的演员标签只读（改名会让演员归属失效）；看图标签走图集自己的弹窗。
- 旧的 `embedded_subtitles` 表（内嵌字幕索引）随「内封字幕提取」功能下线：代码不再建表、不再读写，也不写 `DROP TABLE` 迁移——库里残留的旧表无害，别为它加迁移。
