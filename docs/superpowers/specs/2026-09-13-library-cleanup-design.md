# 影片批量清理(库外文件清理)开发设计

- 日期:2026-09-13
- 状态:已完成首轮设计修订,待用户确认(本文档不含任何业务代码改动)
- 关联需求:影片批量清理
- 相关既有设计:`docs/superpowers/specs/2026-08-30-route-derived-state-architecture.md`(路由)、`docs/media-library-info-edit-design.md`(媒体库信息编辑)、`docs/superpowers/plans/2026-09-12-tech-debt-remediation.md`(D-E 派生缓存清理、路径 realpath 校验)

### 评审修订摘要

首轮评审发现并修正了以下会影响安全性或可实现性的设计问题:

1. **修正保护规则冲突**:受保护的不是笼统的“≥50 MiB 白名单视频”,而是 `isVideoFileEligibleForLibrary()` 判定为库内影片的文件;因此按名被忽略的 `trailer/theme_video` 不会一边进清单、一边又被删除接口拒绝。
2. **收紧默认选择**:永久删除场景下,`.tmp/.bak/.old`、下载临时文件、`trailer/theme*` 和仅凭 `fanart*` 文件名命中的文件证据不足,不再默认勾选。首次加载不自动选择;用户主动执行“选择低风险项”时也只覆盖位于明确素材目录中的素材文件。
3. **补齐跨页选择协议**:分页页面不可能仅靠前端 `Set` 获得“全类别/低风险项”的全部路径。改为服务端创建短期清单快照并返回 `inventoryId`,批量选择使用“查询条件 + 排除项”描述,确认统计与实际删除均基于同一快照。
4. **补齐防误删身份校验**:每项删除携带扫描时的 `size + mtime`,服务端删除前重新 `lstat/stat + realpath` 并比较;文件被替换、变成链接或身份变化时拒绝,不能只凭路径重分类后删除。
5. **隔离陈旧扫描行**:清单只读取当前已配置根在最近一次完整成功提交中的行;失权、扫描失败、已移除根的旧行不得继续显示为新鲜数据。
6. **拆开“不可读文件”与可删除条目**:无法 `stat` 的文件没有可靠大小与身份,只作为扫描问题展示并重试,不进入可勾选删除集合;目录 `readdir` 失败也按目录问题单独记录。
7. **修正长任务所有权**:删除任务由服务端 `taskId` 持有,App 级服务负责订阅;离开或刷新清理页不终止任务。暂停/继续/取消作用于服务端任务队列,页面 hook 只订阅状态。
8. **修正接口复用假设**:现有 `/api/media/*` 与 `/api/media/probe` 只接受既有媒体扩展名。试看仅覆盖白名单小视频;其他后缀不承诺试看或“系统播放器打开”,除非另行实现受限接口。

---

## 1. 背景

当前影片库统计会主动剔除大量小文件:`server/mediaRoots.mjs` 用 `smallVideoFileThresholdBytes = 50 MiB` 与 `ignoredVideoBasenames = { theme_video, trailer }` 过滤候选影片,客户端 `src/playerLibraryUtils.ts` 的 `shouldFilterLocalVideoFile` 保持同一口径。被过滤掉的文件:

- 库里**看不见**(不在 `videos` 列表、没有卡片、没有搜索入口);
- 但**实打实占着磁盘**;
- 当前系统**没有任何入口**能对它们做操作。

结果是用户只知道"已过滤 N 个小文件或特殊命名视频"这一句转瞬即逝的提示,既看不到是哪些文件,也不知道占了多大,更没法清理。

## 2. 现状核实(实测,非估算)

### 2.1 过滤规则与相关变更

| 位置 | 规则 |
|---|---|
| `server/mediaRoots.mjs` | `videoExtensions`(含新入库的 `.wmv/.avi/.flv`)、`smallVideoFileThresholdBytes = 50 MiB`、`ignoredVideoBasenames = {theme_video, trailer}`、`shouldFilterVideoFile()` |
| `src/playerLibraryUtils.ts` + `src/playerConstants.ts` | `MIN_LOCAL_VIDEO_SIZE_BYTES`、`IGNORED_VIDEO_BASENAMES`、`shouldFilterLocalVideoFile()` |
| `server/mediaRoots.mjs` | `mediaScanDirectoryCacheVersion = 5`(刚因 `.wmv/.avi/.flv` 入库被 bump) |

**必须记入本设计的一条现状**:HEAD `3cfb5a4` 前后,并行的另一个任务已经让 `.wmv/.avi/.flv` **入库**(`videoExtensions` 扩容 + `containerUndemuxable` 画面区提示卡 + 兼容 MP4 转封装)。所以:

- `.wmv/.avi/.flv` **不再是库外文件**,它们现在是"看得见但可能播不了"的库内影片;
- 仍未进白名单的 `.rm/.rmvb/.ts/.m2ts/.mts/.mpg/.mpeg/.vob/.iso/.f4v/.3gp/.asf/.divx/.ogv/.m2v` 依然是彻底的库外文件,但实测只剩 **1 个 / 100 MB**;
- 因此本功能**不做**"不支持格式转码入库",那是另一条已完成的线;清理页只处理"媒体库目录里、库看不见的东西"。

### 2.2 库外文件实测盘点(2026-09-13,8 个媒体库真实遍历)

脚本:`logs/cleanup-recon.mjs`(旧白名单口径)与 `logs/cleanup-recon-v2.mjs`(新口径)。

| 类别 | 数量 | 体积 | 默认勾选 |
|---|---|---|---|
| A 影片素材小文件:`fanart*`/`theme*` 命名,或位于 `behind the scenes`/`backdrops`/`extrafanart` 目录内,且 <50 MiB | 4,297 | 10.0 GB | 仅明确素材目录内建议选择 |
| B 被忽略名挡掉的大素材:`trailer.mp4` ×104、`theme_video.mp4` ×89(单个 100~435 MB) | 193 | 20.9 GB | ❌ 只列出 |
| C 未知小视频:白名单格式、<50 MiB、非素材(实测含真短片,如 `F:\国产` 74 个 / 2.4 GB、`F:\3D` 5 个) | 99 | 3.1 GB | ❌ 只列出 |
| D 影片周边:`menu`/`sample`/`preview`/`NCOP`/`NCED`/`PV`/`SP`/`特典` 命名的短片 | 131 | 2.6 GB | ❌ 只列出 |
| E 库外图片(剧照、封面原图等非 `-poster/-fanart/-thumb` 命名) | 8,543 | 1.2 GB | ❌ 只列出 |
| F 压缩包(`.rar/.zip/.7z`) | 21 | 0.92 GB | ❌ 只列出 |
| G 其他字幕(`.ass/.sup/.ssa` 等,是真实外挂字幕) | 315 | 0.52 GB | ❌ 只列出 |
| H 音频/字体/`.tif`/`.torrent`/`.cue` 等杂项 | 77 | 0.31 GB | ❌ 只列出 |
| I 下载/临时残留(`.xltd` 迅雷临时文件等) | 1~3 | 7.8~16 GB(浮动) | ❌;确认非活动任务后可建议 |
| J 未支持视频后缀(`.rmvb`) | 1 | 100 MB | ❌ 只列出 |

- **库外合计 ≈ 13,678 个 / 约 47 GB**(不含受保护项)。
- 原盘点中的“默认勾选集合(A+B+I)≈ 38.7 GB”仅是容量估算,**不再作为产品默认选择规则**。修订后默认不会在首屏加载时自动勾选任何文件;用户点击“选择低风险项”时,也只选择位于明确素材目录且身份稳定的素材文件。
- 受保护但仍不可见(只读展示,不进清单):库在用素材 `-poster/-fanart/-thumb` 1,091 个 / 977 MB、`.nfo` 2,498 个。
- 目录/`stat` 读取失败:0 处(仍要设计异常出口,见 §8)。

### 2.3 必须同时修的数字口径缺陷

**现象**:库里显示的"已过滤 N 个小文件或特殊命名视频"远大于真实值。当前 sqlite 目录缓存汇总为 `18,636`,真实约 `4,720`(膨胀 ≈ 3.95 倍);扫描进度里的"已检查 N 个媒体文件"同样虚高。

**根因**:`server/mediaRoots.mjs` 的 `walk()` 中,`directoryScannedFilesStart` / `directoryFilteredStart` 在 `for (const entry of entries)` 循环**之前**取值,而子目录递归发生在**循环之内**,于是子目录的计数被算进父目录的 delta——每条目录记录存的是**整棵子树**的计数。缓存复用分支又会"父目录的子树值 + 每个子目录的子树值"层层相加。

**实测复现**(`logs/scan-count-probe.mjs`,隔离临时目录,根目录 1 个文件、子树 3 个文件):

```
filteredSmallVideos(total) = 3      ← 根级总数是对的
status.scannedFiles = 4
dir="a/b" scanned=2 filtered=1 videos=1
dir="a"   scanned=3 filtered=2 videos=0   ← 应为 scanned=1 filtered=1
dir=""    scanned=4 filtered=3 videos=0   ← 应为 scanned=1 filtered=1
```

**影响面**:界面计数、扫描进度、`visitedFiles` 统计,以及**即将建设的清单本身**(如果清单建立在目录级计数上,数字本身就是假的)。

**结论**:清理功能上线前必须先修这个 bug 并 bump 版本号,否则清单和"已过滤 N"都不可信。这构成 Phase 0。

### 2.4 受保护文件(永不进清单)

- `-poster/-fanart/-thumb` 命名的图片:媒体库卡片封面在用,删了封面全丢。
- `.nfo`:演员名/元数据来源。
- `.srt/.vtt`:媒体库字幕列表在用。
- ≥50 MiB 的白名单视频:就是库内影片,删除要走既有「删除影片」入口。
- `.ass/.sup` 等:虽然库不支持,但它们是**真实外挂字幕**(`G:\番剧` 308 个、`H:\Anime` 7 个 / 439 MB),删掉剧集就没字幕了 → 只列出、强提示、默认不勾选。

## 3. 决策记录(已确认)

| # | 决策 | 结论 |
|---|---|---|
| 1 | 删除语义 | **默认永久删除 + 应用内二次确认**;不做回收站、不做同目录暂存 |
| 2 | 清单范围 | **全量列出**;首次加载不自动勾选,提供“选择低风险项”显式动作 |
| 3 | 入口形态 | **独立清理页面**(不是弹窗) |
| 4 | 是否就地试看 | **需要**,可播的小文件能直接预览 |
| 5 | 未知小视频是否默认勾选 | **不默认勾选**(实测含真短片),靠试看逐条处理 |
| 6 | 是否顺带修计数 bug | **修**,作为 Phase 0 |

## 4. 分类口径(单一事实来源)

### 4.1 模块落点

新增 **`src/libraryCleanupCore.mjs`**(纯 JS,前后端共用,做法对齐既有的 `src/actorNfoCore.mjs`;`src/browserMediaScan.ts` 已经用同样方式 import `.mjs`)。导出:

```js
export const OUT_OF_LIBRARY_CATEGORIES;            // [{ id, label, note, selectionRisk }]
export function classifyOutOfLibraryEntry({ name, relativePath, size });  // → { category, selectionRisk }
export function isProtectedLibraryFile({ name, relativePath, size });     // → { protected: true, reason } | null
export function isMetadataMaterialName(name);
export const CLEANUP_VIDEO_EXTENSIONS;             // 与 mediaRoots.videoExtensions 同集合
export const CLEANUP_OTHER_VIDEO_EXTENSIONS;
export const CLEANUP_ARCHIVE_EXTENSIONS;
export const CLEANUP_TEMP_DOWNLOAD_EXTENSIONS;
export const CLEANUP_OTHER_SUBTITLE_EXTENSIONS;
export const CLEANUP_AUDIO_EXTENSIONS;
export const CLEANUP_FONT_EXTENSIONS;
```

> 常量目前在三处各有副本(`src/playerConstants.ts`、`server/mediaRoots.mjs`、本模块)。本次**不做** D-B7 的大范围常量收敛(那是既有 tech-debt 项),但 `isProtectedLibraryFile()` 必须直接复用/对齐 `isVideoFileEligibleForLibrary()` 的语义,不能重新写成“白名单 + 大小”的近似判断。模块顶部注明"这三处必须同步",并把"两端口径一致性"写进单测(见 §9)。

### 4.2 类别定义

| 类别 id | 展示名 | 判定规则 | 选择策略 | 风险提示文案 |
|---|---|---|---|---|
| `metadata-material` | 影片素材 | basename 命中 `fanart\d*`/`trailer\d*`/`theme_video`/`theme\d*`,或路径含 `behind the scenes`/`backdrops`/`extrafanart`(含 ≥50 MiB 的 `trailer.mp4`/`theme_video.mp4`) | 仅路径命中明确素材目录时为低风险建议项;仅按名命中不建议 | 「应用当前不使用这些素材;仍可能是用户希望保留的预告或花絮」 |
| `ephemeral-download` | 下载 / 临时残留 | 下载器特有扩展名 `.xltd`/`.!qb`/`.crdownload`/`.downloading`/`.aria2`;通用 `.part/.tmp/.bak/.old` 归 `other` | ❌ | 与迅雷进行中任务交叉比对,命中则**禁用勾选**:「这个文件属于正在下载的任务」;无法读取任务状态时同样禁用 |
| `small-unknown` | 未知小视频 | 白名单视频格式且 <50 MiB、非素材、非周边 | ❌ | 「可能是真短片,建议先试看」 |
| `anime-extras` | 影片周边 | basename 含 `ncop`/`nced`/`pv`/`menu`/`sp\d`/`oad`/`特典`,或目录名为 `menu`/`PV`/`SP` 等 | ❌ | 「多为 BD 特典/菜单/预告,删了不可恢复」 |
| `unsupported-video` | 其他视频后缀 | 视频类扩展名但不在白名单 | ❌ | 「媒体库看不见这些文件;删除前确认已另存」 |
| `archive` | 压缩包 | `.rar/.zip/.7z/.tar/.gz/...` | ❌ | 「可能是 BD 原盘/字体包,删除前确认内容」 |
| `subtitle-unsupported` | 其他字幕 | `.ass/.ssa/.sub/.idx/.sup/.smi` | ❌ | 「这是外挂字幕,删了对应剧集就没有字幕」 |
| `audio` / `font` / `image-extra` / `disc-misc` / `other` | 音频 / 字体 / 其他图片 / 光盘附属 / 其他 | 按扩展名归类 | ❌ | 「与播放无直接关系,删除前确认」 |

不可读文件/目录不是分类:它们没有可信文件身份,进入 `scanIssues` 只读问题列表,提供错误码与“重新扫描”入口,不进入选择与删除协议。

受保护判定(优先级高于类别,直接不进清单):

1. basename 命中 `-(poster|fanart|thumb)` 且是图片扩展名;
2. 扩展名 `.nfo`;
3. 扩展名 `.srt/.vtt`;
4. `isVideoFileEligibleForLibrary(name, size)` 返回 `true` 的库内影片。

第 4 条刻意不是“白名单视频且 `size >= 50 MiB`”:`trailer/theme_video` 即使很大也会被既有忽略规则挡在库外,可以进入清单但不自动选择。保护规则、分类规则和删除前重算都必须共享这一判定,避免同一文件在 GET 与 POST 中得到相反结论。

### 4.3 与既有规则的复用

`ignoredVideoBasenames` 的 `theme_video`/`trailer` 是"按名忽略,与大小无关",正好构成类别 B(193 个 / 20.9 GB)的判定依据;`metadata-material` 的目录型判定(`behind the scenes`/`backdrops`)覆盖类别 A(4,297 个)。

## 5. 扫描侧改造

### 5.1 修 `walk()` 计数(Phase 0)

把"处理本目录文件"和"递归子目录"拆成两趟,或在递归前对计数器做快照/还原,保证每条目录记录的 `scannedFiles`/`filteredSmallVideos` 只含**本目录**。要点:

- 不改动 `videos`/`subtitles` 数组语义(它们本来就是本目录的);
- `result.filteredSmallVideos`、`status.scannedFiles` 的**根级总数保持不变**;
- `mediaScanDirectoryCacheVersion` 5 → **6**(计数语义变了,旧行必须作废);
- 客户端 `src/playerStorage.ts` 的 `mediaRootScanCacheVersion` 5 → **6**(避免首页继续展示旧的膨胀值);
- 回归测试见 §9。

### 5.2 指纹范围扩到全部文件

现状 `isDirectoryFingerprintFile` 只覆盖:白名单视频、`.srt/.vtt`、`.nfo`、`-poster/-fanart/-thumb` 图片。若保持现状,用户手动删掉一个 `.xltd`/`.rar`/`.ass` 不会让目录指纹变化 → 目录被复用 → 清单里留下**幽灵项**。

改造:`statSupportedFiles` → `statAllFiles`,指纹包含目录内全部普通文件的 `name|size|mtime`;链接本身用 `lstat` 记录为不可操作项,扫描阶段不跟随链接遍历。

- 成本估算:8 个库合计约 20,871 个文件,现状只 stat 约 7,400 个(白名单视频 + 字幕 + `.nfo` + 在用封面图),新增约 1.35 万次 `stat`。首次扫描预计增加数百毫秒~2 秒;缓存命中路径本来每目录就要重算指纹,不额外放大。
- 兜底:`stat` 失败**不能让整棵扫描抛错**(现状遇到媒体文件 stat 失败会 throw)。但失败项没有可信的 `size/mtime`,不能伪造为可删除条目:写入单独的 `scanIssues`(文件路径、阶段、错误码);`readdir` 失败则记录目录级问题。页面可见、可重试,但不可勾选。
- 若未来出现 10 万+ 文件或网络盘媒体库,退化为"清单相关扩展名集合"即可(常量已在 §4.1 集中)。

### 5.3 逐文件入库,而不是目录级计数

库外条目写进**已有的** `media_scan_entries` 表。目录缓存记录必须同时保存本目录的 `outOfLibraryEntries` 与 `scanIssues`:缓存命中时将其重新提交本轮 `runId`,否则 `commitMediaScanRoot` 会把未重建的清单行当成旧行删除。

| 列 | 取值 |
|---|---|
| `entry_type` | `"out-of-library"` |
| `relative_path` | 相对媒体根路径 |
| `size` / `mtime` | 实测值(直接取自 `stat`) |
| `scan_record_json` | `{ category, selectionRisk }`;展示文案从共享常量取,避免每行重复存储 |
| `last_scan_run` | 本轮 runId(沿用既有自愈:`commitMediaScanRoot` 会删除 `last_scan_run <> runId` 的旧行) |

理由:实测 `media_scan_entries` 里现有 3,602 条视频行与磁盘**完全一致**,而目录级计数是错的——清单的可信度必须建立在逐文件行上。

配套改动:

- `server/sqliteStorage.mjs#commitMediaScanRoot`:`entry_type` 循环从 `[["video", …], ["subtitle", …]]` 扩为三类(单次事务不变,条目数增加约 1.3 万行/全库)。
- `media_scan_directories.record_json` 同时保存本目录的 `outOfLibraryEntries` 与 `scanIssues`;缓存命中时必须把它们带入本轮 `commitMediaScanRoot`,否则本轮提交会把未变化目录的清单行误当旧数据删除。
- 目录级缓存行仍然写(`scannedFiles`/`filteredSmallVideos` 修好后用于进度与统计),但**清单不读它**。
- `media_scan_entries` 体积评估:每行约 200~300 字节 JSON,1.3 万行约 3~4 MB,可接受;必要时对 `scan_record_json` 只存 `{category}`。
- 新增适合清单查询的索引,至少覆盖 `(entry_type, root_id)`;分类可以先用 `json_extract(scan_record_json, '$.category')`,若实测查询计划仍需逐行解析,再新增实体 `category` 列,不要先把类别冗余到多个事实来源。
- `commitMediaScanRoot` 仅在根扫描成功后提交。查询清单时还必须以“当前配置中的 rootId + 该根最近一次成功提交的 runId”为边界;已移除、失权或本轮失败根的历史行只用于标记 `isStale`,不能混入可删除清单。
- 新增轻量 `media_scan_root_commits(root_id PRIMARY KEY, run_id, committed_at)`(或等价 meta 记录),不能仅从 `media_scan_entries` 推断:合法空库没有 entry,仍需要成功提交标识。
- 单个 root 的目录行、条目行与 `media_scan_root_commits` 在同一事务中提交;事务完成前不得把半份清单暴露为新快照。
- 需要补一个已移除 root 的历史行清理/自愈入口,但不能在一次部分失败扫描中误删仍有效根的数据。

### 5.4 扫描结果字段

`MediaRootsScanResponse` / `MediaRootScanResult` 增补**可选**字段(不破坏旧缓存解析):

```ts
outOfLibrary?: {
  count: number;
  bytes: number;
  byCategory: Record<string, { count: number; bytes: number }>;
  issueCount: number;
};
```

`filteredSmallVideos` 语义与位置保持(只是数值被修正确)。

## 6. 服务端接口设计

路由集中在 `server/playerDataApiPlugin.mjs`(保持薄),业务实现放 `server/mediaRoots.mjs` / 新文件 `server/libraryCleanup.mjs`。

### 6.1 `GET /api/media-roots/cleanup-inventory`

| 参数 | 说明 |
|---|---|
| `rootId` | 可选,**可多选**:同名参数重复出现即取并集(服务端 `getAll`);一个都没有 = 全部媒体库。非法/非本机的 id 被丢掉,全部非法视同没选,不静默退化成全部 |
| `category` | 可选,限定类别 |
| `query` | 可选,文件名/路径子串 |
| `sort` | `size-desc`(默认)/`size-asc`/`mtime-desc`/`path` |
| `page` / `pageSize` | 默认 `1` / `50`,上限 `200` |
| `refresh` | 删除。强制扫描复用既有 `GET /api/media-roots/scan`,进度轮询既有 `/api/media-roots/scan-status`;扫描完成后再重新请求清单 |

响应:

```jsonc
{
  "inventoryId": "cleanup-inventory-…", // 绑定各 root 成功 runId 的短期只读快照
  "scannedAt": 1789000000000,
  "isStale": false,                   // 最近一次扫描是否覆盖了全部已配置媒体库
  "scan": { "status": "completed", "rootsTotal": 8, "rootsCompleted": 8 }, // 供页面显示进度
  "summary": {
    "count": 13678, "bytes": 50570000000,
    "suggested": { "count": 4200, "bytes": 10000000000 },
    "byCategory": [{ "id": "metadata-material", "count": 4490, "bytes": 31100000000 }],
    "byRoot": [{ "rootId": "media-302da57d07", "label": "JAV", "count": 1312, "bytes": 750000000 }],
    "issueCount": 0
  },
  "page": { "page": 1, "pageSize": 50, "total": 13678, "pageCount": 274 },
  "items": [{
    "rootId": "media-302da57d07",
    "relativePath": "JULIA/BEB-016 …/behind the scenes/fanart1.mp4",
    "name": "fanart1.mp4",
    "size": 82944, "lastModified": 1700000000000,
    "category": "metadata-material",
    "selectionRisk": "low",
    "selectable": true,
    "blockedReason": null,
    "activeDownload": false
  }]
}
```

要点:

- **聚合与分页都在 SQL 里做**(`SELECT category, COUNT(*), SUM(size) … GROUP BY`,分页用 `LIMIT/OFFSET` + 总数查询),绝不把 1.3 万行发给前端;
- 一次返回 `summary.byCategory` + `byRoot`,页面首屏即能画出分类导航;
- `activeDownload` 由 `server/thunderDownloadMonitor.mjs` 的进行中任务与规范化绝对路径匹配得出(见 §8.1)。监控状态不可读时,所有下载器临时扩展名项 `selectable=false`,采用 fail closed;
- `inventoryId` 在服务端绑定“当前配置根集合 + 每个根的成功 runId”,设置短期 TTL。它不是把 1.3 万行复制到内存,而是删除与确认时用于验证数据库行仍属于同一批扫描;过期或任一根被新扫描替换时返回 `409 inventoryStale`,要求用户刷新清单;
- `isStale` / `scan` 字段用于回答"这些数字是什么时候的"。`GET cleanup-inventory` 不承担长轮询:点击“重新扫描”先调用既有扫描接口并轮询 `scan-status`,完成后再拉取新清单;
- `summary.suggested` 必须应用与行项目相同的动态可选条件,不能只按数据库里的静态类别求和,否则活动下载会被算入“预计释放”。实现可将活动路径集作为查询后的减项;若下载监控不可读,下载残留全部从建议统计中排除。
- `summary.byCategory` / `byRoot` 是**分面**数字,各自忽略自己那一维的筛选(分类聚合不看 `category`、媒体库聚合不看 `rootId`),但仍跟随另一维与关键字;`summary.count/bytes/suggested` 由分类分面汇总,因此等于分类导航「全部」那一行、也等于「选择低风险项」真正会选中的范围。行清单的条数只由 `page.total` 表达。反例(已修):分面跟着自己的维度一起筛,选中「影片素材」时「全部」会显示成该分类的合计、其他分类全变 0。
- 跨页选择解析(`resolveCleanupSelection`)按页遍历时传 `includeFacets: false`,不重复跑分面聚合。

### 6.2 跨页选择与确认快照

选择协议分两种,都绑定 `inventoryId`:

```ts
type CleanupSelection =
  | { mode: "explicit"; items: CleanupItemIdentity[] }
  | { mode: "query"; filter: CleanupFilter; excluded: CleanupItemKey[] };

type CleanupItemIdentity = {
  rootId: string;
  relativePath: string;
  size: number;
  mtime: number;
};
```

- 逐行选择使用 `explicit`;“选择当前筛选结果/选择低风险项”使用 `query + excluded`,不要求前端下载所有路径。
- 新增 `POST /api/media-roots/cleanup/prepare`,输入 `inventoryId + selection`,服务端从快照解析实际条目,重新应用 `selectable/activeDownload` 保护,返回 `confirmationId`、精确 `count/bytes/byCategory` 与前 5 个样本。
- `confirmationId` 绑定规范化后的条目身份集合并短期有效;真正删除只接收 `confirmationId`,不再相信客户端重复提交的一大包路径。超过 500 项由服务端任务内部取批次,不能由客户端在页面卸载后继续拼批。
- 清单在 prepare 后发生变化、文件身份变化或快照过期时,执行接口返回明确冲突;用户重新确认后才能继续。

### 6.3 `POST /api/media-roots/cleanup`(NDJSON 流式批量删除)

沿用项目既有的 `sendNdjson` + `readLocalApiStream` 流式约定。

请求:

```jsonc
{ "confirmationId": "cleanup-confirmation-…" }
```

事件序列:

```jsonc
{ "type": "started", "taskId": "cleanup-task-…", "total": 300 }
{ "type": "progress", "done": 12, "total": 300, "deletedBytes": 9876543, "failedCount": 1, "current": "…/fanart2.mp4" }
{ "type": "item", "relativePath": "…", "status": "deleted" }
{ "type": "item", "relativePath": "…", "status": "failed", "reason": "EBUSY", "message": "文件被占用" }
{ "type": "item", "relativePath": "…", "status": "missing" }        // 已消失:算已清理,不算失败
{ "type": "done", "deleted": 298, "missing": 1, "failed": 1, "deletedBytes": 123456789, "failedItems": [ … ] }
```

服务端每项的校验顺序(**不信任客户端**)：

1. `confirmationId` 有效且未被消费,绑定的 `inventoryId` 仍是当前清单快照;
2. `rootId` 存在且该 root 有可用本机路径(`source !== "browser"` 或存在 `localPath`);
3. 路径归一化后必须落在该 root 的解析根内(复用 `resolveMediaPathFromConfig` 的路径约束,但允许清理扩展名),并补 **`realpath` 校验**(既有 tech-debt P1:符号链接/junction 可指向根外);
4. 对目标先 `lstat`:必须是普通文件,符号链接、junction、目录一律拒绝;随后 `realpath` 后仍须在 root 的真实路径内;
5. 当前 `size + mtime` 必须与 confirmation 中的扫描身份完全一致;不一致返回 `changed`,要求重新扫描/确认,避免同路径文件被替换后误删;
6. `classifyOutOfLibraryEntry()` **重新计算**类别,且 `isProtectedLibraryFile()` 不命中;保护判定必须覆盖库内影片、`-poster/-fanart/-thumb`、`.nfo`、`.srt/.vtt`;
7. 再读取一次下载任务状态。命中活动下载,或下载监控不可读且属于下载临时扩展名时,服务端拒绝;
8. `rm` 前使用上一步刚校验的绝对路径且只做单文件删除,绝不递归。Node 无法提供完全原子的“按 inode 校验后删除”,因此身份变化检查与 `rm` 必须紧邻执行,并将残余竞态写入风险说明。

其他:

- 并发固定 4(机械盘友好),服务端任务内部按最多 500 项一批读取;不限制确认集合总数,避免跨页全选失真;
- 删除任务由服务端 `taskId` 持有,NDJSON 连接只是订阅者。请求/响应断开只移除订阅,**不能自动取消任务**,否则离开清理页或页面刷新就会把“后台任务”意外取消;
- 配套 `GET /api/media-roots/cleanup-task`(当前任务/最近结果)、`POST /api/media-roots/cleanup-task/pause`、`POST .../resume`、`DELETE /api/media-roots/cleanup-task`。用户显式取消才触发 `AbortController`,停止后续项,已完成的保留并记录 `aborted`;
- 同一时刻只允许一个 cleanup task;服务重启后未完成任务标记为 `interrupted` 而不是失败,用户可基于新清单重新准备;
- 中断(用户取消 / 连接断开 / 暂停)**不记失败**,失败项只在真正的 `EBUSY/EPERM/EACCES/ENOTEMPTY` 等错误上产生,并带 `reason` + 可读文案;
- 成功后一致性动作:删除对应 `media_scan_entries` 行 → `invalidateMediaRootsScanSnapshot()` → 通过新增的 store 方法精确清理该文件的 `media_probe_cache` 行(用户可能试看过)。完成事件返回本次结果,最新清单与 summary 由客户端另行 GET,不在流末尾混用旧 inventory 快照;
- 失败项可原地重试(同一接口重发失败子集)。

### 6.4 与既有接口的边界

| 既有能力 | 归属 | 说明 |
|---|---|---|
| `DELETE /api/media/video` | 库内影片删除 | **不改**,清理页不处理库内影片 |
| `GET/POST /api/cache-status*` | 应用自己产生的缓存 | **不改**;文案上区分:"本地缓存"= 应用生成的缩略图/分片/数据库,「库外文件清理」= 用户磁盘上媒体库不认的文件 |
| `/api/media/probe` | 试看前的可播性探测 | 复用(按需、单文件,遵守"不批量 ffprobe") |
| `/api/media/compatible/remux` | 生成兼容 MP4 | 试看面板在 `canRemux` 时给出入口,复用不改 |

## 7. 客户端设计

### 7.1 路由与页面骨架

- `src/appRoute.ts`:`AppRoute` 增 `{ kind: "cleanup" }`,解析 `#/cleanup`,序列化 `#/cleanup`。
- `src/playerTypes.ts`:`ActiveView` 增 `"cleanup"`。
- `src/App.tsx`:`isNonPlayerViewVisible`(现 `:2678`)纳入新视图;渲染区(现 `:8919` 附近)加 `LazyFeatureBoundary label="库外文件清理"`,页面组件懒加载,与"看图"同规格。
- 返回不污染历史栈的规则沿用 route-derived-state 设计(delete/刷新后 `replace`)。

### 7.2 组件与文件

| 文件 | 职责 |
|---|---|
| `src/LibraryCleanupSection.tsx` | 页面骨架:标题、扫描状态、重新扫描、左右分栏 |
| `src/LibraryCleanupCategoryNav.tsx` | 类别导航(每类 `count · 体积`,含"全部"与"低风险项")+ 媒体库/关键字筛选 |
| `src/LibraryCleanupList.tsx` | 清单表(分页复用 `PlaylistPagination` 的页码/跨页/每页数量交互),行内勾选、大小、mtime、类别徽标、可播标记、进行中下载禁用态 |
| `src/LibraryCleanupPreview.tsx` | 右侧试看面板 |
| `src/LibraryCleanupActionBar.tsx` | 「已选 N · 预计释放 X」+ 删除/暂停/取消/重试 |
| `src/LibraryCleanupConfirmDialog.tsx` | 基于 `ModalDialog` 的二次确认(分类计数、抽样文件名、不可恢复红字、危险色按钮) |
| `src/LibraryCleanupResultPanel.tsx` | 结果:成功/已消失/失败分组,失败项重试与"复制路径" |
| `src/useLibraryCleanupPage.ts` | 状态与请求编排 |
| `src/libraryCleanup.ts` | 纯函数:分类标签、分组统计、选择集、分页、大小/时间格式化 |
| `src/styles/features/library-cleanup.css` | 页面样式(深/浅色、自定义滚动条、危险色、移动端收缩) |

### 7.3 状态机与 hook 契约

```ts
type CleanupPhase = "idle" | "loading" | "ready" | "running" | "paused" | "completed" | "failed";

useLibraryCleanupPage(): {
  phase; inventory;            // summary + 当前页 items
  filter: { category; rootIds; query; sort; page; pageSize };  // rootIds 多选,空数组 = 全部媒体库
  selection: ExplicitSelection | QuerySelection; // 对齐 §6.2,不能假定所有候选都已加载到前端
  selectedSummary: { count; bytes };
  progress: { done; total; deletedBytes; failedCount; current } | null;
  result: { deleted; missing; failed; failedItems } | null;
  actions: { load, rescan, setFilter, toggleItem, selectPage, selectFiltered, selectSuggested, clearSelection,
             startDelete, pause, resume, cancel, retryFailed, copyPath };
}
```

规则:

- 显式选择项按 `${rootId}|${relativePath}|${size}|${mtime}` 身份键保留;查询选择保存筛选条件、排除键(`excluded`)与「全选(当前列表)」追加进来的身份(`included`),跨页统计以 `/cleanup/prepare` 返回值为准;
- **「全选(当前列表)」是追加语义**(2026-09-14):只把当前这一页可选的条目并入已选,不替换已有选择——翻页后再点一次继续累积,手动勾选或按条件选过的条目不会因为又点了一次全选而消失。条件选择(query)下追加项落在 `included`,服务端把条件结果与它取并集(`excluded` 仍然优先);这一页一条都没新增时按钮与命令都要禁用并说明原因(「当前列表没有可选的库外文件」/「当前列表里的可选文件都已经在已选里」),不能点下去像坏了。清单行的勾选状态由 `createCleanupSelectionMatcher` 统一判定(显式选择 / 条件覆盖 / 追加项都算选中);条件选择下取消一行只记排除项,**不再把整段条件选择丢光**;
- 首次加载**不自动勾选**。用户主动点击“选择低风险项”后才建立查询选择;重新扫描得到新 `inventoryId` 时清空旧选择,不能把旧路径静默套到新文件上;
- 暂停 = 服务端停止领取下一批(已进入并发槽的最多 4 项跑完);取消 = 服务端 abort 并丢弃未开始项;
- 中断不写失败,结果面板分开显示"已删除 / 已消失 / 失败";
- 删除任务状态与 `AbortController` 不能归页面组件所有,否则离开 `#/cleanup` 就会丢失任务。提升到 App 级控制器/独立 store,页面 hook 只订阅;后台任务摘要也读取同一状态源。完成后重新拉取当前页与首页媒体库统计(`loadGlobalMediaLibrary` 走既有入口)。
- `pause` 只停止服务端任务领取下一批,已经进入并发槽的最多 4 项会完成;`resume` 从服务端任务剩余队列继续。若只做客户端停发请求,页面导航/刷新后无法满足后台任务与恢复语义。

### 7.4 试看(就地预览)

- 只有**白名单内的小视频**可直接使用 `/api/media/<rootId>/<相对路径>` 与现有 `/api/media/probe`;这两个既有入口都受媒体/视频扩展名白名单限制,并不支持任意库外后缀。`<video controls>` 内联播放,**不进播放队列、不写播放进度、不写刷片曝光**。
- 可播性判定**不按扩展名猜**:首次试看时按需调用 `/api/media/probe`(单文件、结果进 `media_probe_cache`),按返回的 `playability.containerUndemuxable` / `unsupported` / `canRemux` 决定文案与动作,口径与播放器画面区提示卡一致:
  - `containerUndemuxable && canRemux` → 「浏览器不解封装该容器,可生成兼容 MP4」+ 生成入口(复用既有控制器);
  - `unsupported` → 说明编码可能无法在浏览器解码,只给“复制路径”;不承诺仓库当前不存在的系统播放器入口;
  - 探测中显示 loading,失败给可重试状态,不显示成"永远加载中"。
- `unsupported-video` 本期不接现有 probe/remux(现有 `resolveVideoPath` 会拒绝其扩展名),只提供复制路径。若后续确需试看,新增只接受有效 `inventoryId + item identity` 的受限读取/探测接口,不能把 `/api/media` 放宽成任意文件读取。
- `.ass`/图片/压缩包等非视频类别不提供试看,但提供「打开所在文件夹」与「复制路径」。**已补齐**"打开所在文件夹"接口:服务端 `POST /api/media-roots/cleanup/reveal`(`server/fileManagerReveal.mjs`)按平台拉起 `explorer.exe <所在目录>` / `open -R <文件>` / `xdg-open <目录>`,路径只作为**单个参数**、`shell: false`、cwd 固定为数据目录;接受的是 `rootId + relativePath`,与删除共用 `resolveCleanupEntryPath` 的 root 内路径约束(不做 size/mtime 身份校验——文件被改过也要能去看),打开前先 `lstat`,目标已不在时直接报 `TARGET_MISSING`。**Windows 不能用 `explorer.exe /select,<路径>`(2026-09-14 实测回归)**:同一个 `/select,` 对 `C:\Windows\notepad.exe` 能正常选中,但对 `G:\番剧\约会大作战\[DBD-Raws]…\CDs\01\xxx.flac` 这类长中文/方括号路径会被 explorer 完全无视、直接把「文档」打开——用户看到的正是"点「打开」却跳到文档目录";现在改成把所在目录当唯一参数传进去(稳定可用),响应同时回 `absolutePath`(文件)与 `directory`(实际打开的目录),页面提示条按 `directory` 回话,不再拿文件路径冒充目录。媒体库没有本机路径(`NO_LOCAL_PATH`)时按钮禁用并说明原因,「复制路径」保留为兜底。
- 「复制路径」复制的是**磁盘完整路径**(`媒体库根的本机绝对路径 + 相对路径`),不是库内的相对路径——相对路径贴进文件管理器定位不到文件。根路径只有服务端知道(browser 源媒体库在 `localPath` 上),因此 `summary.byRoot[]` 带 `serverPath`(以及 `hasLocalPath`,决定「打开所在文件夹」能不能用),客户端用 `joinCleanupAbsolutePath` 按根目录的斜杠风格拼接(Windows 反斜杠、POSIX 正斜杠、UNC 双反斜杠不折叠);没有本机路径时退回相对路径并说明原因。清单行悬浮提示与试看面板的「完整路径」用同一口径。
- 批量入口(`LibraryCleanupActionBar` 的「打开所在文件夹」)一次最多拉起 `revealCleanupBatchLimit`(8)个位置,超出部分由提示条说明"其余请逐条点",不做全量遍历(选中集可能上千条)。
- 试看面板不得遮挡清单操作区;不暴露原生滚动条。
- 清单与试看之间有一条可拖拽分隔条(宽度上限给清单留最小 360px,松手才写 localStorage,窄屏上下堆叠时隐藏),画面区 `flex: 1` 吃满面板剩余高度、媒体一律 `contain`;面板另提供「放大预览」整屏浮层(`ModalDialog`,Esc/点背景可退,视频带控件),因为右侧一列的宽度怎么拖都有限。

### 7.5 选择、确认与执行

- 底部动作条常驻显示「已选 N 个 · 预计释放 X」;N=0 时禁用删除并给出 `disabledReason`。
- 动作条高度必须与「选了几个」无关:摘要第二行**永远存在、永远只有一行**(`nowrap + ellipsis`),内容按「统计失败 → 正在统计 → `disabledReason` → 默认说明」轮换;进度条与进度文字同处这一行(`.library-cleanup-action-progress`),不额外占行。**不要**用"常驻空槽位 + `min-height`"去稳高度——那会在底部留出一条明显的空白区。
- 首屏清单还没到时左侧分类导航整个不渲染,所以 `.library-cleanup-body` 两列写死落位(`.library-cleanup-nav { grid-column: 1 }` / `.library-cleanup-main { grid-column: 2 }`,窄屏单列布局显式还原 `auto`);否则主区会被自动排布塞进 260px 的第一列,预览面板再溢出,整页挤成一团。空列表在加载中显示「正在加载清单…」,不冒充「当前筛选条件下没有库外文件」。
- 二次确认弹窗内容:
  - 内容必须来自 `/cleanup/prepare` 返回的 `confirmationId` 快照,不由客户端对当前页估算;
  - 按类别的 `count · 体积` 明细;
  - 抽样前 5 个文件名(含相对路径);
  - 红色不可恢复声明(「永久删除,不进回收站,无法撤销」);
  - 若选中集合含 `subtitle-unsupported`/`unsupported-video`/`anime-extras`,额外一行专门警告;
  - 取消按钮为初始焦点(破坏性确认不默认回车确认,遵循既有弹窗焦点规范)。
- 执行中:进度条 + `已完成 done/total` + 已释放字节 + 当前文件 + 失败计数;提供 暂停/继续/取消。
- 完成:结果面板(成功/已消失/失败),失败项支持重试与复制路径;失败不是"弹一次就消失",留在页面上。

### 7.6 长任务四件事自检

| 要求 | 本设计如何满足 |
|---|---|
| 能看到它在动 | `已完成 done/total` + 已释放字节 + 当前文件;扫描阶段复用 `describeMediaScanProgress`(多库给百分比、单库给"正在扫哪个库 + 已扫文件数") |
| 能自己退出 | 暂停 / 继续 / 取消 / 失败项重试,全部注册到 `commandRegistry.ts` 并按状态给 `disabledReason`;取消不记失败 |
| 数字不会撒谎 | 清单来自逐文件行(`media_scan_entries`);跨页选择统计由 prepare 快照计算;"已释放"只累加真正删除成功的 `size`;`isStale` + `scannedAt` 明确数字新鲜度;`filteredSmallVideos` 先修正膨胀 |
| 异常有出口 | `scanIssues` 单独可见可重试但不可删除;失败项留痕可重试可复制路径;进行中下载或下载监控不可读时禁用相关项;无 `localPath` 的媒体库显式禁用并说明 |

### 7.7 命令注册与后台任务

新增命令(组「系统」):

| id | 标题 | disabledReason |
|---|---|---|
| `system.cleanup` | 影片批量清理(库外文件) | 无可用媒体库时「还没有可扫描的媒体库」 |
| `cleanup.rescan` | 清理 · 重新扫描媒体库 | 扫描进行中「媒体库正在扫描」 |
| `cleanup.pause` | 清理 · 暂停 | 非运行中 |
| `cleanup.resume` | 清理 · 继续 | 非暂停 |
| `cleanup.cancel` | 清理 · 取消 | 非运行/暂停 |
| `cleanup.retryFailed` | 清理 · 重试失败项 | 没有失败项 |
| `cleanup.selectPage` | 清理 · 全选当前列表(追加) | 当前列表没有可选项、可选项都已经在已选里,或清单陈旧 |
| `cleanup.selectSuggested` | 清理 · 选择低风险项 | 没有低风险项或清单陈旧 |

后台任务:`src/backgroundTasksSummary.ts` 增加 `libraryCleanup` 任务类型(运行中/已暂停显示一行,带 `done/total` 与"打开清理页"),首页侧栏与顶栏浮层复用同一列表——不在三处各写一份门槛。任务状态来自 App 级/服务端任务控制器,不得依赖清理页仍挂载。

### 7.8 入口

1. **首页媒体库卡片**(`src/HomeMediaLibraryCard.tsx`):顶部增一行「库外文件 N 个 · 约 X GB → 清理」;未统计时显示「扫描后可见」;点击 `navigateAppRoute({ kind: "cleanup" })`。
2. **命令面板**:`system.cleanup`(§7.7)。
3. 页面内提供"返回首页"。

### 7.9 样式与主题

- 新增 `src/styles/features/library-cleanup.css`,由 `src/styles/index.css` 引入(遵循"唯一所有权":不往 `styles.css` 里塞新规则)。
- 危险操作使用既有 `--color-state-danger`;类别徽标用中性/信息色,不用专题色。
- 深色与浅色**两处都要覆盖**:`.app-shell.theme-light` 与 `:root[data-theme="light"]`。
- 滚动区域使用项目自定义滚动条;分页与列表密度对齐播放列表。
- 移动端:左右分栏改为上下堆叠,试看面板折叠;按钮同排问题检查全局按钮宽度与 flex 收缩规则。

## 8. 安全与边界

### 8.1 进行中下载的保护

`.xltd` 是迅雷未完成下载的临时文件(实测 7.8~16 GB 浮动,期间文件本身在变化)。处理:

- 服务端用 `server/thunderDownloadMonitor.mjs` 的进行中任务(`listMediaDownloads`)与文件路径匹配,命中则:`activeDownload: true`、前端**禁用勾选**并显示「属于正在下载的任务」;
- 只有任务监控成功读取时才能断言“非活动”;监控返回 `notReadable/notInstalled` 等不确定状态时,下载器特有临时扩展名全部禁用,不能把“没查到任务”当成“任务已结束”;
- 客户端展示与服务端删除前均重新校验,服务端结论优先;
- 清单文案说明"下载完成后这些临时文件会自动消失,不需要清理"。

### 8.2 路径与权限

- `realpath` 校验(补既有 P1):符号链接/junction 解析后必须仍在 root 内;
- 扫描不跟随符号链接/junction,删除也拒绝链接本身;Windows 路径比较使用规范化后的大小写不敏感口径,不能只用字符串 `startsWith`;
- 只处理 `localPath` 可用的媒体库;浏览器媒体库(无 `localPath`)在页面里显示「需要先配置本机路径」并禁用勾选,不静默跳过;
- 文件被占用 / 只读 / 无权限 → 失败项留痕 + 可重试;
- 绝不做:`rm -r` 目录、按通配符删除、跨 root 批量、把清单当作"任意路径删除接口"。

### 8.3 不可恢复的用户预期

- 默认永久删除,确认弹窗必须写明不可恢复,且展示"分类计数 + 抽样文件名",避免"点一下删了 4 千个文件"却不知道删了什么;
- 删除完成后首页提示「已清理 N 个文件,释放 X」(走既有全局提示条,固定定位浮层,不进布局流)。

## 9. 测试计划

| 测试文件 | 覆盖 | 阶段 |
|---|---|---|
| `tests/library-cleanup-classify.test.mjs` | 分类与风险级别;`fanart` vs `fanart1`;仅明确素材目录为低风险建议;`theme_video`/`trailer` 与大小无关但不自动选择;`menu`/SP 归周边不归垃圾;`-poster`/`.nfo`/`.srt` 与真实库内影片受保护;`.ass` 归其他字幕 | Phase 1 |
| `tests/media-scan-counts.test.mjs` | **回归计数 bug**:每条目录记录只含本目录;连续两次扫描(第二次全部命中缓存)总数不膨胀;`filteredSmallVideos` 与逐文件行中“被小文件/忽略名规则过滤的白名单视频”子集一致,不能与全部库外条目数直接比较 | Phase 0 |
| `tests/library-cleanup-store.test.mjs` | `commitMediaScanRoot` 写三类 entry;`last_scan_run` 自愈;清单聚合/分页/排序 SQL;删除条目 | Phase 1 |
| `tests/library-cleanup-api.test.mjs` | 隔离临时目录端到端:列出 → prepare → 删除 → 清单收敛;拒绝库内影片、受保护图片、目录/链接、路径逃逸(含 junction 场景)、身份已变化文件、进行中下载及监控未知的下载残留;旧 `inventoryId` 冲突;`missing` 不算失败;abort 中止;失败项重试 | Phase 2 |
| `tests/library-cleanup-page.test.mjs` | 纯函数:显式/查询选择跨页、排除项、重新扫描清空旧选择、分页、分类统计、`disabledReason` | Phase 2 |
| `tests/command-registry.test.mjs`(补充) | 新命令的 id/标题/`disabledReason` 与运行兜底 | Phase 2 |
| 全量 `node --test` | 收尾回归(注意仓库 CRLF/LF 混合:改过 `src/App.tsx` 这类被测试按源码文本读取的文件后必须跑全量) | 每阶段 |

临时目录纪律:测试用隔离临时目录(允许系统临时目录);**不得**在真实媒体库上做删除测试。

## 10. 阶段拆分与提交

### Phase 0 — 数字口径修复(独立提交,先合)

- `server/mediaRoots.mjs`:修 `walk()` 计数;`mediaScanDirectoryCacheVersion` 5 → 6。
- `src/playerStorage.ts`:`mediaRootScanCacheVersion` 5 → 6。
- 新增 `tests/media-scan-counts.test.mjs`。
- 提交信息建议:`fix(scan): 目录记录的已过滤计数不再把子目录算进来`
- 影响:首页"已过滤 N"、扫描进度变成真实值;旧膨胀缓存自动作废并重扫一次。

### Phase 1 — 清单只读页(看得见)

- `src/libraryCleanupCore.mjs`(分类单一事实来源)+ 单测;
- `server/mediaRoots.mjs`:指纹扩到全部普通文件、链接不跟随、`stat/readdir` 失败写 `scanIssues`、逐文件写入 `out-of-library`、扫描结果加 `outOfLibrary` 汇总;
- `server/sqliteStorage.mjs`:三类 entry 提交 + `listOutOfLibraryEntries` 聚合/分页 + `deleteOutOfLibraryEntries`;
- 新文件 `server/libraryCleanup.mjs` + 路由 `GET /api/media-roots/cleanup-inventory`;
- 客户端:路由/视图/页面/分类导航/清单/筛选/分页/试看(只读,不含删除);
- 入口:首页媒体库卡片一行(数字来自扫描结果,未扫描时"扫描后可见")。
- 提交建议:`feat(cleanup): 库外文件清单页,先让这些文件看得见`

### Phase 2 — 批量删除与长任务

- 服务端 inventory 快照 + `POST /api/media-roots/cleanup/prepare` + `POST /api/media-roots/cleanup`(NDJSON、身份复核、逐项重算分类、realpath 校验、进行中/未知下载拒绝、并发 4、abort、失败分类);
- 客户端选择集/确认弹窗/进度/暂停/继续/取消/失败重试/结果面板;
- 命令注册 + `backgroundTasksSummary.ts` + 后台任务卡片;
- 提交建议:`feat(cleanup): 库外文件批量清理(确认、进度、暂停取消、失败重试)`

### 与并行改动的协调

- `.wmv/.avi/.flv` 入库的那条线刚把 `mediaScanDirectoryCacheVersion` bump 到 5,Phase 0 必须写成 **6**(不要回退成 5)。
- 本次评审时工作树已有并行任务修改 `src/App.tsx` 等文件;实际开工前重新检查冲突文件。若另开工作树,遵循 AGENTS 的合并与清理确认规则。

## 11. 风险与未决问题

| # | 风险 | 缓解 |
|---|---|---|
| 1 | 指纹扩到全部文件后,超大库/网络盘首扫变慢 | 已量化(全库约 +1.2 万次 stat);必要时退化为"清单相关扩展名集合",常量已集中 |
| 2 | `media_scan_entries` 行数增加约 1.3 万 | 已估 3~4 MB;`scan_record_json` 可只存 `{category}`;清理后自愈删除 |
| 3 | 用户误删真短片(如 36 MB 的 `_source.mp4`) | 首次不自动勾选;该类别不进低风险建议 + 就地试看 + 确认弹窗展示抽样文件名 |
| 4 | `.xltd` 与迅雷任务状态耦合,可能误判 | 任务状态未知时 fail closed;交叉比对进行中任务;服务端删除前再次检查 |
| 5 | 删除后残留孤儿行(probe 缓存等) | 删除成功后清理 `media_probe_cache`;清单行立即删除;快照失效 |
| 6 | 50 MiB 阈值是否合理(实测有 36 MB 的真影片被挡在库外) | 本设计不改阈值;页面提供"按大小区间筛选",后续可单开一个"入库阈值可配置"需求 |
| 7 | `.ass` 字幕(315 个)是能力缺口而非垃圾 | 2026-11-15 已入库:`SUBTITLE_EXTENSIONS` 纳入 `.ass/.ssa`,播放前转 WebVTT 只保留文字与时间轴;清单里不再是「其他字幕」,而是受保护的「媒体库字幕」 |
| 8 | 与「本地缓存状态」概念混淆 | 页面文案明确两者边界(§6.4) |
| 9 | 扫描与删除间文件被替换(TOCTOU) | confirmation 绑定 `size + mtime`,服务端 `lstat + realpath + stat` 复核后紧邻执行 `rm`;身份变化拒绝并要求重扫。Node 路径删除仍有极小竞态,不宣称绝对原子 |
| 10 | 清理页离开或刷新后任务失联 | 任务控制权不放在页面 hook;服务端 taskId 持有任务,断开仅移除订阅;App 级轮询/订阅同一状态并在后台任务入口暴露暂停/继续/取消 |

## 12. 验收标准

1. 清单条目数与体积可用磁盘复算,与真实值一致;旧的膨胀计数消失。
2. 首次加载不自动勾选;“选择低风险项”不含任何库内影片、仅按文件名推断的预告/主题视频、通用临时后缀、`-poster/-fanart/-thumb`、`.nfo`、`.srt/.vtt/.ass/.ssa`、进行中或状态未知的下载临时文件。
3. 删除后:清单与首页统计同时收敛;媒体库不出现"消失的影片";播放不中断。
4. 中断不记失败;文件已消失按"已清理"计;失败项有原因、可重试、可复制路径。
5. 全程只有应用内确认,无原生 `alert/confirm/prompt`。
6. 深色与浅色主题、桌面与移动端均无溢出与遮挡;滚动条为项目自定义样式。
7. 命令面板可完成打开/重新扫描/暂停/继续/取消/重试失败项,并按状态给 `disabledReason`。

## 附录 A — 数据来源与复现命令

| 脚本 | 用途 |
|---|---|
| `node logs/cleanup-recon.mjs` | 第一轮盘点(旧白名单口径,产出 50 个库外视频 / 63.5 GB 的结论) |
| `node logs/cleanup-recon-v2.mjs` | 本轮盘点(新白名单口径,§2.2 的数字来源) |
| `node logs/scan-count-probe.mjs` | 计数 bug 的隔离复现(§2.3) |
| `node logs/unsupported-video-inventory.mjs` | 并行任务产出的库外视频可播性盘点(`logs/unsupported-video-inventory.txt`) |

以上脚本都已落在 `.gitignore` 覆盖的 `logs/` 下,不进版本库;如需保留结论,应把关键数字沉淀进本文档(已沉淀)。

sqlite 复核片段(只读):

```js
// 库内影片数 / 按扩展名分布
SELECT lower(substr(relative_path, -4)) ext, COUNT(*), SUM(size)
FROM media_scan_entries WHERE entry_type='video' GROUP BY ext;
// 目录级计数(膨胀来源)
SELECT root_id, record_json FROM media_scan_directories;
```
