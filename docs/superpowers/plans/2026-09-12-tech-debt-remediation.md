# 技术债审计与整改计划

> 文档日期：2026-09-12
>
> 审计对象：`D:\code\codex\web-player`（React 19 + TypeScript + Vite 7 + 本地 Node ESM API）
>
> 上一次架构重构：[2026-06-29 分阶段重构设计](../specs/2026-06-29-staged-refactor-design.md)、[2026-07-04 App 重构实施计划](2026-07-04-staged-app-refactor.md)
>
> 结论：功能与测试基线是健康的（823 个测试全绿、`tsc --noEmit` 干净），但**上次重构定下的结构性目标已经明显回退**，并在快速迭代中积累了 4 类必须先修的问题：用户数据静默丢失、可复现的功能死锁、长期任务缺少出口、以及前后端各写一份的"口径代码"。

## 0. 审阅与执行记录

2026-09-12 复核结论：分阶段顺序、先补测试再搬迁、共享口径单一实现等原则合理；以下口径已修正：

- D-C1、D-C2 本身属于维护性 P1，只有其中已单列的正确性或安全缺陷按 P0 处理。
- 阶段 0 包含真实 bug 修复，不应称为“无行为变更”，改称“低风险止血与清理”。
- G2 中带 `?.groups?.body ?? ""` 的 CSS 断言实数为 46 处，不是 48 处。
- 阶段 0.9 所称“13 个真死导出”只列出 8 个名称，其中删除扫描缓存接口还与“不改 `/api/` 路径”的非目标冲突；在补齐引用/契约证据前不执行该项。
- 阶段 1 的演员归一化需要先确认产品口径；阶段 2 的数据库迁移必须作为带备份与回滚脚本的独立整改，不并入止血提交。

本轮已完成阶段 0.1—0.8、0.10—0.12；新增回归测试后基线为 830 项全绿，`npm run build` 与 `npm run check:styles` 通过。阶段 0.9 按上述原因暂缓。

---

## 1. 审计口径

### 1.1 方法与证据标准

- 静态阅读 + 只读命令（`git log`/`git ls-files`/`npx tsc --noEmit`/`npm test`/`npm run check:styles`/Node 统计脚本）。
- 未启动服务、未打开浏览器、未做运行时验证；所有结论均为代码事实或命令输出。
- 未修改任何文件。文档中每条问题都带 `文件:行号` 证据。
- **子代理给出的结论都做了抽样复核**：确认属实的保留，与代码不符的已剔除（见 §8 附录 B）。

### 1.2 基线快照（审计当时）

| 指标 | 数值 | 命令/来源 |
| --- | --- | --- |
| 前端源码 | 262 个 `.ts/.tsx`，51,493 行 | 逐文件计数 |
| 服务端源码 | 41 个 `.mjs`，12,148 行 | 逐文件计数 |
| 测试 | 133 个 `.mjs`，18,076 行 | 逐文件计数 |
| `npm test` | **823 通过 / 0 失败**，3.6s | `npm test` |
| `npx tsc --noEmit` | **零错误零输出** | `npx tsc --noEmit` |
| `npm run check:styles` | 通过 | `npm run check:styles` |
| git 工作树 | 2 个未跟踪文件（`logs/verify-*.mjs`） | `git status --short` |

**最大的 5 个文件**

| 文件 | 行数 | 问题 |
| --- | --- | --- |
| `src/App.tsx` | **9,403** | 上帝组件 |
| `src/styles.css` | **20,930** | 无组织的样式单体 |
| `server/playerDataApiPlugin.mjs` | **2,349** | 单函数巨型路由 + 50 个顶层业务函数 |
| `server/sqliteStorage.mjs` | **2,290** | 存储职责集中、schema 版本只写不读 |
| `src/playerStorage.ts` | **1,794** | 28 处裸 `fetch` 与自有错误处理 |

**变更热点（最近 400 次提交中改动的文件次数）**

```
172  src/styles.css
137  src/App.tsx
 36  src/responsive.css
 35  server/playerDataApiPlugin.mjs
 27  server/recommendationFeed.mjs
```

> 全部 1,291 次提交中有 938 次发生在 2026-07-01 之后，而排名前二的改动热点恰好是两个最大的单体文件——说明"改得最多的地方最难改"。

### 1.3 与上次重构的对照

| 上次目标 | 状态 | 证据 |
| --- | --- | --- |
| `vite.config.ts` 只做配置、API 抽到 `server/` | ✅ 已完成 | `vite.config.ts` 仅 39 行 |
| 移除全文件 TypeScript 检查跳过 | ✅ 已完成 | 全仓 0 处 `@ts-nocheck`/`@ts-ignore` |
| **`App.tsx` 降到 3,500 行以下** | ❌ **回退** | 实际 9,403 行（7 月为 7,342 行） |
| **`styles.css` 拆分**（计划第 6 阶段） | ⚠️ 仅 4 个模块外移 | `styles.css` 仍有 20,930 行 |
| 模块边界清晰后再做性能与拆包 | ⚠️ 部分 | `App.tsx:485-503` 已有 6 个 `React.lazy` |
| 路由状态单一事实源（2026-08-30 spec） | ✅ 已完成 | `src/appRouteStore.ts` + `src/useAppRoute.ts` + `tests/app-route-source-contract.test.mjs` |

**值得沿用的成功范式**：2026-08-30 的 route-derived state 改造是唯一一次"设计 → 纯模块 + 契约测试 → 完成定义"完整落地的重构，它同时留下了**源码契约测试**（`tests/app-route-source-contract.test.mjs`）防止回退。本计划的每个阶段都应复制这个范式，而不是复制 2026-07-04 那种"大文件按感觉往外搬"的做法。

---

## 2. 技术债清单

严重度定义：

- **P0**：正确性 / 用户数据丢失 / 安全 / 可复现的功能不可用。
- **P1**：显著维护成本、性能隐患、或有明确规则被违反。
- **P2**：整洁性与一致性问题。

### A. 正确性与用户数据（最高优先级）

#### D-A1 `[P0]` 用户手打的「中文字幕」标签在保存时被静默删除

**证据**：`src/useTagDialogDraft.ts:41-56`（系统标签先占用共享 `seen`，同 key 的用户标签被丢弃）→ `:267`（`draftUserTags: getUserTags(draftTags)`）→ `src/App.tsx:2129-2132`（用 `draftUserTags` **整体替换**该影片的用户标签并落库）。

**问题**：只要影片存在同目录 `-translated.srt/vtt`（派生只读系统标签「中文字幕」，见 `src/tagUtils.ts:432-441`），用户自己手动加的「中文字幕」就在编辑器里看不见（`src/TagDialog.tsx:271-275` 过滤）、删不掉（`src/useTagDialogDraft.ts:180-184` 跳过 `readOnly`），而且用户改动**任意其它标签**时会被一并删除，字幕文件删掉后也无法恢复。**这是本次审计唯一确认会永久丢失用户数据的缺陷。**

**违反规则**：AGENTS.md「自动"中文字幕"…与用户手动同名标签保持独立身份；展示去重」。

**整改**：`createDraftTags` 不要用归一化 key 在 system/user 之间去重（改为 `kind` 区分身份，仅展示层去重）；`removeTag` 支持按 `kind` 定位；保存时只写 user kind 的标签。

#### D-A2 `[P0]` 刷片流可能因 `isLoading` 永久为真而彻底卡死

**证据**：`src/RecommendationFeedSection.tsx:70-96`（`loadPage` 第 71 行 `if (isLoading) return`，`finally` 第 94 行仅在 `requestId` 相等时复位）与 `:100-102`（`refreshCurrentPage` **只自增** `requestIdRef`，不复位 `isLoading`）与 `:144`（队列清空时触发刷新）。

**问题**：当后台分析完成触发 `refreshCurrentPage` 时若有 `loadPage` 在途，那个请求的 `finally` 因 `requestId` 不匹配而跳过 `setIsLoading(false)`，`isLoading` 永久为 `true`；此后所有 `loadPage` 都在第 71 行提前返回，而重置 effect（`:129`）刻意不依赖 `loadPage`，不会重跑 → **空态死锁，只能刷新页面**。

**违反规则**：AGENTS.md「使用 runId 或取消标记丢弃旧异步结果的 effect，不能把 loading 当成可跳过的终态」。

**整改**：`isLoading` 降级为纯 UI 态（或用 `Set<number>` 在途请求集合 + 只读派生）；`finally` 无条件复位对应请求的登记，不要用 `requestId` 相等当作复位前提。

#### D-A3 `[P0]` 媒体探测结果被丢弃且不再重发，`playability` 永久停在未探测

**证据**：`src/useMediaProbeController.ts:26-73`。第 32 行把 `mediaProbeVideoIdRef.current` 设为当前影片；effect 依赖里含 `currentVideo` 与 `updateVideoMetadata`（`:68`、`:71`）；cleanup 第 62-64 行把在途结果标记为取消；重跑时第 28 行的 ref 守卫直接 `return`。

**问题**：缩略图元数据合并会替换 `currentVideo` 的对象身份（`videoById` 重建），effect 重跑 → 旧请求结果被 `isCancelled` 丢弃 → 新 run 被守卫拦下不发起请求 → `playability` 永远不写回。用户看到的是"兼容性探测一直没结果"，且不会自愈。

**违反规则**：同上一条（新一轮 effect 必须重新发起请求或接管旧请求）。

**整改**：把守卫从"ref 里记着同一个 id 就跳过"改为"同一 id 已有在途请求才复用其 Promise"；结果提交只校验 `requestId`/`videoId`，不要让 cleanup 成为唯一出口。

#### D-A4 `[P1]` 6 处在 `setState` updater 内做副作用（写 ref / revoke blob URL）

**证据**：`src/useEmbeddedSubtitleController.ts:176-183`（updater 内 `revokeObjectUrl` + 写 `subtitlesRef.current`）、`src/useManualSubtitleController.ts:44-52`、`src/App.tsx:3283-3295`、`:3681-3685`、`:4047-4064`、`:4129-4138`、`:4141-4152`。

**问题**：违反 AGENTS.md「React state updater 必须保持纯函数」。StrictMode 双调用或并发渲染丢弃结果时，可能 revoke 掉仍在使用的 object URL（字幕/视频源失效），或把 ref 提前写成未提交的值。

**整改**：副作用移到 updater 之外（`useEffect` 按 state 变化触发），updater 只做纯计算。

#### D-A5 `[P1]` 海报尺寸探测泄漏 object URL

**证据**：`src/videoThumbnail.ts:151-165`。第 155 行为测量尺寸创建 object URL，成功路径（第 163 行缓存尺寸后）**没有 revoke**，只在 `catch`（`:159`）里 revoke；第 165 行又为同一 File 新建第二个 URL。

**问题**：每个未命中 `artworkSizeByFile` 缓存的海报泄漏一个完整尺寸 blob，长时间浏览大媒体库会持续占用内存。

**整改**：测量用的 URL 在 `finally` 中 revoke（缓存的只是尺寸，不需要保留 URL）。

#### D-A6 `[P1]` `loadFileMedia` 不在函数内复位 `isScanning`（规则违反 + 回退风险）

**证据**：`src/App.tsx:6076` `setIsScanning(true)`，函数体 6073-6147 内**没有任何** `setIsScanning(false)`；对照 `:3888→:3973`（`loadGlobalMediaLibrary` 的 `finally`）与 `:5861→:6057`（`loadDirectoryMedia` 的 `finally`）都是成对的。三个扫描入口只有这个不对称。

**当前后果有限**（重要更正）：`loadFileMedia` 的唯一调用方是 `src/useMediaLibraryInputController.ts:115` 的拖拽处理，其 `finally`（`:118-120`）会兜底复位。所以**不会**像初判那样"轮询永不停止"。

**真实风险**：复位责任落在调用方而非扫描函数本身，任何新增调用方（例如将来补一个 `<input type=file>` 选择器入口）都会立刻泄漏 `isScanning`，并让 1.5s 服务端扫描轮询（`src/App.tsx:998-1010`）与缩略图队列的"正在扫描"判断永久为真。

**违反规则**：AGENTS.md「设置 `isScanning` 的扫描函数必须在函数内部用 `finally` 复位，覆盖权限拒绝、用户取消和提前返回」。

**整改**：`loadFileMedia` 内部包 `try/finally`，与另两个入口对齐；同时在 `tests/` 补一条源码契约测试，断言三个扫描函数都含 `finally` 复位。

#### D-A7 `[P1]` `photoObjectUrls` 是 ref + state 双份真相

**证据**：`src/App.tsx:677`（ref）与 `:810`（state）同时保存同一份数据，必须在 4 处手工同步：`:5495/:5518`、`:5665/:5682`、`:1384/:1389`、`:6880/:6884`。

**问题**：任一同步点漏写就会出现"界面已清空但 object URL 未回收"（内存泄漏）或"URL 已回收但界面仍引用"（图片变成空白）。这是 2026-07-04 计划里"对象 URL 生命周期集中化"没做完的部分。

**整改**：只保留 state 作为事实源，ref 由 `usePhotoObjectUrls` 内部维护；对外只暴露一个 `releasePhotoObjectUrls(ids)`。

#### D-A8 `[P1]` 在 render 期间写 ref（14 处）与 revision 计数器 hack

**证据**：render 阶段直接写 ref 的位置：`src/App.tsx:800`、`:1281-1293`（`playbackRate`/`holdPlaybackRate`/`isHoldSpeedActive`/`isScanning`/`isMainVideoLoading`/`videos`/`subtitles`/`danmakuSelections`/`danmakuPreferences`/`selectedSubtitleId`/`localConfig`/`videoHighlights`/`videoEditSegments`）。另有 `:966-967` 的 `videoStatsRevision`/`watchActivityRevision` 计数器被 8 个 `useMemo` 当依赖（`:1947`、`:2707`、`:2728`、`:2746`、`:2806`、`:2838`、`:3503`）用于强制重算读 ref 的派生数据。

**问题**：这是"约 200 个 `useState` + 88 个 `useRef` 双份存储"的根源，也是并发渲染下 ref 值不可预测的原因；revision 计数器是"数据没进 state，只好用戳强制失效"的症状。

**整改**：ref 同步移出 render（改 `useEffect` 或改用 `useEffectEvent` / 在事件回调里读 state）；把真正参与派生的数据源提升为 state，删掉 revision 计数器。

#### D-A9 `[P0]` 看图扫描缓存按"最新一条"单槽读取，两个扫描器互相覆盖

**证据**：写入按 `root_id` 分行（`server/sqliteStorage.mjs:1805-1808`），读取恒取 `ORDER BY updated_at DESC LIMIT 1`（`:1885`、`:1935`）；服务端扫图画用 rootId `server-photo-albums`（`server/playerDataApiPlugin.mjs:141`），浏览器看图库用 `browser-photo-libraries`（`src/photoAlbumScan.ts:147`），两者共用同一个 PUT 接口（`src/photoAlbumStorage.ts:504-514`）。

**问题**：后扫的一方覆盖前者，客户端只能靠 rootId 猜来源（`src/App.tsx:1821-1827`）。属"假设单库内唯一"的遗留，刷新后可能读到另一套目录的缓存。

**整改**：GET 支持按 `rootId` 取值（或返回全部），客户端按 rootId 合并。

#### D-A10 `[P1]` 标签归一化在项目内有三套等价关系

**证据**：

- `src/tagUtils.ts:147-157` `normalizeTagKey`（NFKC + 小写 + 去全部标点空白）——合并/统计口径；
- `src/MetadataChips.tsx:12-21`（仅 NFKC + 小写）——**展示去重**口径；
- `src/playerPlaylistSearch.ts:58-66` `normalizePlaylistSearchText`（保留连字符）——搜索与 `-关键词` 排除口径，而标签浏览器的排除用 `normalizeTagKey`（`src/tagExplorer.ts:13-17`）。

**问题**：同一个排除条件走不同入口结果可以不同；「中-文字幕」与「中文字幕」在展示层不去重、在合并逻辑里却等价。

**整改**：统一到 `normalizeTagKey`，展示层不再自带一套；搜索层若确需保留连字符，必须在文档与测试里写清差异边界。

### B. 前后端重复实现与共享口径（"两边各写一份"）

这一类是本次审计**体量最大**的一类债：相同算法在 `src/` 与 `server/` 各存一份，没有共享模块，只靠注释和人工测试维持同步。任何一侧单独改动都会造成静默的数据不匹配。

| 编号 | 严重度 | 重复内容 | 位置 A | 位置 B | 漂移后果 |
| --- | --- | --- | --- | --- | --- |
| D-B1 | P1 | `normalizeTagKey` | `src/tagUtils.ts:147-157`（带 Map 缓存） | `server/sqliteStorage.mjs:27-33`（无缓存） | 标签身份不一致，合并/统计错位 |
| D-B2 | P1 | `normalizeActorKey` | `src/tagUtils.ts`（引 `normalizeTagKey`） | `server/sqliteStorage.mjs:35-37`（保留空格、不删标点） | **口径本就不同**，演员匹配两侧结果不同 |
| D-B3 | P1 | 全局 `videoId` 生成 | `src/playerLibraryUtils.ts:84-86` | `server/mediaRoots.mjs:375-381` | id 不再匹配 → 进度/标签/收藏全丢 |
| D-B4 | P1 | `videoId` 解析 | `src/playerStorage.ts:1331-1335` | `server/playerDataApiPlugin.mjs:511` | 解析口径分散 |
| D-B5 | P1 | FNV-1a `hashString` | `src/playerLibraryUtils.ts:92-99`、`src/videoVersionRelations.ts:50` | `server/videoVersionRelations.mjs:19-26`、`server/recommendationFeed.mjs:45-52` | 分组/指纹不稳定 |
| D-B6 | P1 | 版本关系推断算法（10 个函数逐字重复） | `src/videoVersionRelations.ts` | `server/videoVersionRelations.mjs` | 前后端版本分组不一致 |
| D-B7 | P1 | 媒体库常量（`VIDEO_EXTENSIONS`/50MB 阈值/`IGNORED_VIDEO_BASENAMES`） | `src/playerConstants.ts:3,8,9` | `server/mediaRoots.mjs:8,12,16` | 扫描口径不一致 |
| D-B8 | P1 | `playerDataStoreVersion = 6` | `src/playerConstants.ts:7` | `server/sqliteStorage.mjs:7` | 仅靠注释同步；**无任何测试断言** |
| D-B9 | P1 | ffmpeg 进度解析 | `server/mediaCompatibility.mjs:324-349` | `server/highlightMontage.mjs:209-233` | 逐行相同（仅文案不同） |
| D-B10 | P1 | 原子 JSON 写 | `server/mosaicStore.mjs:4-9`（正确：temp+rename） | `server/jsonFiles.mjs:12-15`（就地覆盖） | 断电/并发损坏配置与索引 |
| D-B11 | P1 | `readApiError` / 本地 API 客户端 | `src/playerStorage.ts:1082`（28 处裸 `fetch` + 29 处 `!response.ok`） | `src/photoAlbumStorage.ts:414`（13 处）、`src/mosaicStorage.ts:3`（6 处） | 已有 `src/localApiClient.ts` 却未被使用，错误处理不一致 |
| D-B12 | P1 | 媒体根模式判定 | `server/mediaRoots.mjs:121-126` | `server/recommendationFeed.mjs:54-57` | 同一规则两处实现 |
| D-B13 | P2 | 播放数据字段清单 | `server/playerDataViews.mjs:1-27` | `server/sqliteStorage.mjs:1187-1211` | 加字段必漏 |
| D-B14 | P2 | `parseFiniteNumber`/`getExtension`/`basename`/`getParentPath`/`isCanvasNearlyBlack` 等 | 多个文件 | 多个文件 | 逐字重复的工具函数 |
| D-B15 | P2 | 看图缓存版本号 | `src/photoAlbumStorage.ts:4`（严格校验）+ 4 处硬编码 `version: 1` | `server/sqliteStorage.mjs:1912` 写死 | 客户端升版后缓存"永远为空"且无提示 |

**已核实为「口径统一良好、不要误伤」的正面例子**：番号提取只有 `src/playerSeriesUtils.ts:44-48` 一份实现（排除 `HEVC-10bit`/`YYDM-11FANS`、保留 `ABP-123C` 的逻辑见 `:31-41`），复制与分组共用，且 `tests/player-series-utils.test.mjs:88-110` 有覆盖。这类"单一实现 + 测试锁定"就是 D-B1~D-B7 的目标形态。

### C. 结构职责、交互层扩展与可访问性

#### D-C1 `[P0]` `src/App.tsx` 是 9,403 行的上帝组件

**证据**：`export default function App()` 起于 `src/App.tsx:560`，`return (` 在 `:7973`，文件结束于 `:9403`——**单个组件函数 8,844 行，其中 1,430 行是内联 JSX**（`<main>` `:7975-8937` 占 963 行，`<section>` `:7989-8749` 占 761 行）。TS AST 实测函数内保有：**200 个 `useState`、88 个 `useRef`、61 个 `useEffect`、174 个 `useCallback`、111 个 `useMemo`、3 个 `useLayoutEffect`，组件内顶层命名函数 367 个**。

**状态聚簇**（本应各自独立成 hook）：弹幕 `:723-732`（10 个 state）；看图/图集 `:802-836`（35 个 state）+ `:677-683`/`:3058`/`:3173`；删除确认弹窗 `:1022-1071`（15 个 state，5 组 candidate/error/pending 三件套）；播放器布局 `:1242-1259`；长按倍速 `:664-669`/`:7101`/`:7293`。

**巨型函数（AST 实测）**：`loadDirectoryMedia` `:5856-6059`(204 行) 一个函数同时做权限校验/根匹配/扫描节流/排序/旧库迁移/根状态与元数据/内嵌字幕恢复/持久化/自动选片；`removeDeletedVideoFromState` `:4741-4914`(174) 跨 14 个 store 级联删除；`confirmDeletePhotoAlbum` `:5558-5723`(166)；`confirmDeleteCurrentPhoto` `:5426-5556`(131)；`confirmRenameVideo` `:4373-4480`(108)；`importLegacyStoreForScannedRoot` `:3729-3835`(107，含 8 段同构的 legacyId→globalId 循环)；`scanPhotoLibraryRoots` `:1542-1638`(97)；`loadGlobalMediaLibrary` `:3885-3975`(91)；`handleKeyDown` `:7152-7308`(157，定义在 `:7151` 那个 227 行的 effect 内)。

**同族逻辑重复**：`loadDirectoryMedia` `:5922-6051`、`loadGlobalMediaLibrary` `:3910-3960`、`restoreCachedGlobalMediaLibrary` `:3854-3878` 重复同一段"赋值 4 个 ref + `setVideos`/`setSubtitles`/`setMediaRootStatuses` + `applyPlayerDataStore` + 选片"；旧数据迁移在 `:3743-3786` 与 `:5948-5963` 写了两遍。

**未复用已有纯函数**：本地 `getVideosForHomeMode`（`:1300-1307`）重复实现了 `src/playerUiState.ts:284-304` 的 `isMediaRootInHomeMode` + `filterVideosByHomeMediaMode`；媒体模式判断 `homeMediaMode === "special"` 内联 **18 处**（`:1800/1938/2292/2300/2400/2620/2623/2655/2955/3370/3483/4312/6335/7865/7992/8149/8221/8824`）。

**跨层职责**：App 直接发 HTTP 9 处（`:3391/3580/3637/3893/4018/4385/4972/6656/6689` 的 `fetchJson`，并把 `fetchJson` 当 DI 参数注入子模块 `:1525/3984/6019`）；`:3635-3658` 在组件内手写 `/api/local-config` 请求与失败兜底常量；ffmpeg 能力判断内联 `:3238-3239/3443-3452/3464-3465/6605-6606/6682`。另有布局算法内联在 `:5745-5814` 的 85 行 effect 内（从 computedStyle 读 gap/border/padding 再算播放器与播放列表宽度，且 resize 监听 `:5824/:5828` 与 ResizeObserver `:5818/:5850` 双通道重复计算），启动埋点 `performance.mark/measure` 9 处混在组件里（`:1537/3842/3869/3880-3881/3887/3930/3959-3960`）。

**正面**：App 内 localStorage 0 处、indexedDB 0 处、SQL 0 处、`URL.createObjectURL` 0 处（均已由 `playerStorage`/`appResourceCleanup`/`subtitleMedia` 封装）。

**派生证据**：巨型 props 面（`src/PlayerControlBar.tsx` 约 117 个 prop 行、`src/PlaylistPanel.tsx` 约 116 个、`src/PlayerTopBar.tsx` 接口约 42 个字段但 JSX 传入 60+），说明状态被层层透传而不是就近持有。

**清理良好、不要误伤**：App.tsx 内无 TODO/FIXME/`@ts-ignore`/`eslint-disable`、无被注释掉的大段代码、无 `if(true/false)` 永假分支；2 处 `setInterval` 均配对 `clearInterval`（`:1005/:1008`、`:1180/:1183`）；22 组事件监听全部成对解绑；ResizeObserver `:5850` 已 disconnect。

**已抽出的部分**（应继续沿此方向）：`src/useXxxController.ts` 已有 40+ 个控制器，`src/App.tsx:485-503` 有 6 个 `React.lazy` 分区。

**整改**：按 §4 阶段 4 的边界逐步外移，**每个阶段一个 commit**，并且每抽一个模块就补一个纯函数测试或源码契约测试防止回退。

#### D-C2 `[P0]` `server/playerDataApiPlugin.mjs` 是单函数巨型路由器

**证据**：全部 `/api/*` 分发集中在一个 `middleware` 函数内（`server/playerDataApiPlugin.mjs:1172-2323`），由约 130 条串行 `if (url.pathname === ... && request.method === ...)` 构成（56 个静态路径 + 29 个正则路由）。同文件另有 **50 个顶层业务函数**（`probeMedia:376`、`remuxMediaToCompatibleMp4:412`、`deleteMediaVideo:480`、`renameMediaVideo:550`、`streamSubtitleSummary:720`、`matchBangumiSeries:894` …）与 **14 个模块级可变状态**（`:121-139`），`initializeApiServices:144` 用模块级赋值代替依赖注入。

**问题**：无路由表 → 新增接口靠复制粘贴；模块级单例 → 无法单测、无法并发多实例；140 行的 `catch` 出口（`:2312-2322`）只回 `error.message` 给客户端且**不记日志**。

**整改**：按分组抽 `server/routes/*.mjs`（分组建议见 §4 阶段 3），插件只保留 `match → handler` 注册与统一错误出口。

#### D-C3 `[P1]` `src/styles.css` 20,930 行、2,813 处硬编码颜色、仅 19 处分节注释

**证据**：`src/styles.css` 20,930 行；`!important` 33 处；`#hex`/`rgb()` 色值 2,813 处，而 `var(--...)` 仅 674 处（`src/styles/foundations/tokens.css` 只定义了 84 个 token）。全文件只有 19 条 `/* */` 分节注释。

**部分拆分的现状**：`src/styles/index.css` 已 `@import` 9 个文件，但 `scripts/style-contract.config.mjs:1-34` 的 `styleModules` **只登记了 4 个**（creative-workshop / explore-shell / growth-rings / mosaic-studio）。也就是说 `src/styles/features/command-palette.css`（248 行）与 `src/styles/features/timeline-workbench.css`（121 行）虽然被引入、却**没有纳入风格契约校验**（不检查硬编码色/`!important`/选择器越界）。

**契约盲区比"漏登记两个模块"更大**：`scripts/check-style-contract.mjs:217-222` 只遍历 `styleModules`，`checkSelectorOwnership`（`:162`）也只按已登记前缀搜索 → **占样式代码 97% 体积的 `src/styles.css`、`src/responsive.css` 以及上述两个 feature 文件完全不受任何检查**。`npm run check:styles` 当前输出 "Style contract check passed." 只能证明那 4 个文件干净。

**其他样式债**：重复选择器块约 200 处（`.app-shell`、`.playlist-panel`、`.photo-stage`、`.tag-dialog` 等在媒体查询内各重复 3 次）；CSS 有定义但 TS/TSX 零引用的死规则约 95 个候选（明确的有 `.cache-status-summary` `styles.css:8574-8606`、`.home-section-toggle` `:6498-6526`、`.photo-immersive-exit` `:5873-5893`）。

**浅色主题只覆盖一边**：`.app-shell.theme-light` 在 `styles.css` 出现 920 次，`:root[data-theme="light"]` 仅 717 次；按选择器归一化后**有 259 个选择器只在 `.app-shell.theme-light` 下有色值覆写**，另有 68 个只在 `:root[data-theme="light"]` 下。典型块 `styles.css:14536-14574` 里 30+ 个选择器共享同一 `color:#667085`，只有 2 个选择器额外补了属性形式。两条路径当前都生效（`src/App.tsx:7976` 设 class、`src/usePlayerPreferencesController.ts:201` 设 `dataset.theme`），所以不会立刻破图；**但任何挂载在 `.app-shell` 之外或通过 portal 渲染的浅色样式都会漂移**，而 AGENTS.md「浅色/深色适配必须同时检查两条路径」这条规则目前**无法被机器验证**。

**整改**：先把未登记的 2 个模块补进 `styleModules`，再给 `check:styles` 增加三类新检查（`styles.css`/`responsive.css` 的 `!important` 与硬编码色、浅色双选择器成对），最后按"模块 → 页签 → 组件"顺序外移。

#### D-C4 `[P1]` `src/localApiClient.ts` 形同虚设

**证据**：`src/localApiClient.ts` 提供了 `fetchLocalJson`/`readLocalApiStream`/`readLocalApiErrorMessage`，但 `fetch(` 直接调用集中在 `src/playerStorage.ts`（28 处）、`src/photoAlbumStorage.ts`（12 处）、`src/mosaicStorage.ts`（6 处）；`!response.ok` 检查 29 + 13 + 6 处，各自实现错误提取（`src/playerStorage.ts:1082`、`src/photoAlbumStorage.ts:414`、`src/mosaicStorage.ts:3`）。

**整改**：三处存储层切到 `localApiClient`，删除重复的 `readApiError`。

#### D-C5 `[P1]` AI 与投屏被全量打进入口 chunk，而懒加载基建已经现成可用

**证据**：`npm run build` 产出 17 个文件，JS 约 1,508 KB，**唯一超过 500 KB 的是入口 `index-*.js`：707.73 KB / gzip 220.24 KB**。落进入口 chunk 的重型功能：`src/AiSubtitleDialog`（`src/App.tsx:436` 静态 import）、`src/aiStreamClient`（`:39`）、`src/aiCommandClient`（`:24`）、整个 `src/casting/*`（`:26-29`）。

**关键点**：项目**已有** `React.lazy` + `LazyFeatureBoundary` 基建并已正确用于 6 个视图（`src/App.tsx:485-503`，边界见 `:8239/8351/8371/8387/8418/8471`；`src/LazyFeatureBoundary.tsx:39-46`），`pinyin-pro` 也走按需 `import()`（`src/tagUtils.ts:11`，独立 311 KB 懒 chunk）。**所以这是"漏挂"而不是"缺基建"**，属于低风险高收益项。

**整改**：AI 面板与 cast 控制沿用现有 `lazy` + `LazyFeatureBoundary` 模式；预期入口 chunk 降到 500 KB 以下。

#### D-C6 `[P1]` 交互层：命令总线整类子系统缺席，且有 3 条命令缺守卫

AGENTS.md 明确要求"新增用户入口时同时注册到 `src/commandRegistry.ts` 的动作总线"。实测 `src/commandRegistry.ts:148-585` 共 96 条命令，但下列入口**完全没有总线身份**：

| 功能 | UI 入口 | 命令数 |
| --- | --- | --- |
| 投屏：开面板 / 重搜设备 / 系统投屏 / DLNA 设备 / 停止 | `src/casting/CastControl.tsx:42,58,74,81,96` | **0** |
| 后台任务行：返回播放器 / 暂停继续 / 停止投屏 | `src/BackgroundTasksCard.tsx:290,292,297` | **0** |
| 下载与任务：关闭 / 查看详情 / 取消任务 | `src/BackgroundTasksCard.tsx:335,338,339` | **0** |
| 重复检测取消 | `src/App.tsx:8018`、`BackgroundTasksCard.tsx:349` | **0**（只有发起 `system.duplicate`） |
| 刷片分析取消 | `src/App.tsx:8024`、`BackgroundTasksCard.tsx:363` | **0**（重试/暂停/升级已注册） |
| 兼容格式缓存生成取消 | `src/App.tsx:9182` | **0** |
| 看图媒体库：新增 / 刷新全部 / 重新授权 / 移除 | `src/PhotoRootStatusCard.tsx:48,52,86,90` | **0** |
| 看图筛选 / 排序 / 方向 / 刷新 | `src/PhotoAlbumToolbar.tsx:48,55,63,71,83` | **0**（只有 `photos.random`） |
| 图集卡片：打开 / 从头看 / 编辑标签 / 删除图集 | `src/PhotoAlbumCard.tsx:38,81,85,89,93` | 仅收藏 |
| 千图：重新洗牌 / 生成 / 取消 / 换目标 / 4K·8K 导出 / 删除作品 | `src/MosaicStudioSection.tsx:577,578,581,632,633,725` | **仅导航** `view.creative.mosaic` |

**这不只是"少几个按钮"**：取消类入口（任务取消、分析取消、生成取消）和破坏性入口（删除图集、移除看图媒体库）缺席，意味着长任务的退出通道无法被 AI 意图或程序化调用触达，直接违反 AGENTS「长任务要有暂停/继续/取消/重试入口，并**同时注册到 `commandRegistry.ts`**」。

**另有 3 条命令缺 `disabledReason`（可被无守卫执行）**：

- `photos.random`（`src/commandRegistry.ts:525`）无守卫，而 UI 同入口有 `randomDisabled`（`src/PhotoAlbumToolbar.tsx:21,79`）→ 没有图集时命令可执行且静默无反应；
- `system.duplicate`（`:522`）无守卫，UI 侧有"当前模式视频不足 2 个"判断（`src/DuplicateVideoSummaryCard.tsx:59`）；
- `player.cinema`（`:385`）缺 `videoDisabled`，而同组 `player.fullscreen`/`pip`/`rotate`/`privacy`（`:382-386`）都有 → 首页调用会进入无画面的影院模式。

**正面样本**：`feed.*` 四条（`:205,215,225`）守卫完整，符合 AGENTS 的 `disabledReason` 要求。

**根因**：只有 1 个测试文件碰注册表（`tests/command-registry.test.mjs`），没有任何"UI 入口 ↔ 命令"的对账检查，缺口才会持续累积。

#### D-C7 `[P1]` 交互层：弹窗打开时全局播放器快捷键未收敛（a11y 计划回退项）

**证据**：`src/App.tsx:7221` 的守卫是 `if (!currentVideo || isShortcutDialogOpen || photoDeleteCandidate || photoAlbumDeleteCandidate || isFormControl(event.target)) return;` —— 对照 2026-08-29 两份 a11y 计划的要求，`videoDeleteCandidate`、`isClearCacheConfirmOpen`、`compatibleMediaConfirm` 三条守卫在后续重构中被移除且未补偿；`isFormControl` 只识别 `INPUT/SELECT/TEXTAREA/BUTTON`（`src/appBrowserUtils.ts:27-29`），因此焦点落在弹窗面板（div）上时，空格与方向键会继续操作底层播放器。

**其余缺口**（按风险排序）：

1. 非模态 popover Escape 冒泡：`src/PlayerOptionControls.tsx:80-82`、`src/casting/CastControl.tsx:21-23` 只 `setIsOpen(false)` 不 `preventDefault` → 会触发 `src/App.tsx` 的影院/隐私切换，且不归还触发按钮焦点。
2. `src/CommandPalette.tsx:84-97` 有 `aria-activedescendant` 却缺 `role="combobox"`/`aria-autocomplete`，读屏忽略；`:53` 的 `restoreFocusRef` 固定为 `body`。
3. `src/ShortcutDialog.tsx:61` 的录制 `onKeyDown` 常驻，未处于录制态时 Escape 被吞（`src/useShortcutSettings.ts:84-88` 未判 `recordingShortcutAction`）。
4. `role="tab"` 系列无键盘实现（`src/PlaylistPanel.tsx:278-299`、`src/PlaylistArchiveTabs.tsx:25-38`）；`src/PhotoAlbumPagination.tsx:45-104` 缺 `aria-current="page"`；`src/RatingDialog.tsx:216-248` 的嵌套确认框无初始焦点。
5. 计划未落地项：`src/ModalDialog.tsx:133-151` 无 `initialFocus` 语义选项；`closeOnEscape` 全仓 0 调用且注册时只取一次快照（`:221`），动态切换不生效。

**已落地、不要重复做的部分**：`ModalDialog` 的焦点陷阱/层级/Escape 栈、`src/dialogFocus.ts`、`src/listboxNavigation.ts`、`ControlSelect`、`VideoSearchView`、`PhotoAlbumSearchRow` 的键盘导航都已实现；全仓 `autoFocus` 0 处、`.modal-backdrop` 只在 `ModalDialog.tsx:303` 出现。本条目是"补回退项"，不是"重做"。

### D. 长任务与状态自检（对照 AGENTS 四条自检）

先记录**符合标准、不要误伤**的部分：刷片全库升级的进度口径 / 暂停 / 取消 / 重试 / "中断不写退避"完全满足四条自检（`server/recommendationFeed.mjs:676-709`、`:1501-1532`、`:1538-1565`）；`server/processRunner.mjs` 的超时 + abort + killTree 正确；`server/playerDataApiPlugin.mjs:597-598` 客户端断连 abort 正确；下载监控的退避 + 可见性门控（`src/useMediaDownloadMonitor.ts:22-25,118-124,155-158`）是其余轮询的样板。

| 任务 | 进度可见 | 可暂停/取消 | 失败可重试 | 主要问题 |
| --- | --- | --- | --- | --- |
| 刷片片段分析 / 全库升级 | ✅ | ✅ | ✅ | 轮询无可见性门控（`src/App.tsx:1180`）；**D-A2 死锁** |
| 重复视频检测 | ✅ | ✅（无暂停） | ❌ | 失败仅弹提示不落库（`src/useDuplicateDetectionController.ts:204`） |
| 兼容 MP4 生成 | ✅ | ✅ | ❌ | 失败无清单无重试（`src/useCompatibleMediaController.ts:96-102`） |
| LADA 马赛克修复 | ✅ | ✅ | ✅ | `server/ladaRestoration.mjs:245` `timeoutMs:0` 无墙钟超时；探针未传 `signal`（`:197`） |
| 高能剪辑 | ✅ | ✅ | ✅ | 2 小时超时正确（`server/highlightMontage.mjs:322`） |
| 服务端媒体库扫描 | ✅（rootsCompleted/rootsTotal + visitedFiles） | ❌ 无取消路由 | ❌ | 只有 GET/PUT scan-cache，无 DELETE；单飞（`server/playerDataApiPlugin.mjs:1031`） |
| 浏览器目录扫描（影片） | ⚠️ 仅计数文案 | ❌ | ⚠️ 靠重新加库 | **D-A6**：`src/App.tsx:6073-6147` `loadFileMedia` 内部无 `finally` 复位（调用方 `src/useMediaLibraryInputController.ts:118-120` 暂时代偿） |
| 看图媒体库扫描 | ❌ 仅"正在扫描…" | ❌ | ⚠️ 逐库状态 | `src/photoAlbumScan.ts:83-131` 无 `onProgress`（`src/App.tsx:1548`） |
| 缩略图生成队列 | ❌ 无 done/total | ❌ | ❌ | `src/useThumbnailQueueController.ts` 无进度上报；失败标记只在换库时清（`src/App.tsx:6205`） |
| AI 字幕 / 摘要 / 回顾 | ❌ 仅 delta | ❌ | ❌ | `src/aiStreamClient.ts:10-15` 不接受 `signal`；无 runId，旧流可覆盖新结果（`src/useAiSubtitleController.ts:57,108,158`） |
| 下载监控 | ✅ | — | ✅ 退避 | 表现最好 |
| 投屏 | ✅ | ✅ | ✅ | 轮询已降频（`src/casting/useCastController.ts:450`） |
| 千图成像 | ⚠️ 部分 | ✅ | ✅ | worker terminate 配对正确 |

**其余资源类问题**

- `[P1]` **无上限缓存**：`src/playlistThumbnailStore.ts:12`（只在换库时清）、`src/RecommendationFeedSection.tsx:63-64`（`completed`/`skipped` Set 会话内无限增长）、`src/usePhotoObjectUrls.ts:60`（失败集合只增）、`server/aiStreamCache.mjs`（按 hash 落盘无淘汰）、`server/thumbnailMemoryCache.mjs:21`（`revisions` 只为 `clear()` 让路，被淘汰条目仍留计数）。
  **已有正确样板**：`server/boundedLruCache.mjs`、`server/thumbnailMemoryCache.mjs:19`、`src/segmentThumbnailStore.ts:22`、`src/mosaicImagePipeline.ts:59`、`src/photoObjectUrlCache.ts:4-6`。
- `[P2]` **轮询无可见性门控**：`src/RecommendationFeedSection.tsx:135`（3s）、`src/App.tsx:1180`（3s）在页面隐藏时仍全速轮询；对照 `src/useMediaDownloadMonitor.ts:155-158` 已做 `document.hidden` 降频。
- `[P2]` **服务端扫描无取消**：`server/playerDataApiPlugin.mjs:1390` GET-only 强制全量重扫、`:1403` 只读状态、`:1031` 单飞——用户无法中止。

### E. 持久化与数据库

- `[P1]` **`schema_version` 只写不读**：`server/sqliteStorage.mjs:6` 定义 `schemaVersion=9`、`:514` 写入，全仓无任何读取该 meta 做迁移分支的代码；建表用 `CREATE TABLE IF NOT EXISTS`（`:107`）+ 无条件 `ensureColumn`（`:538-542`）。→ 旧库升级不可控、无法回滚。
- `[P1]` **缺索引**：14 张 `video_*/photo_album_*` 表以 `library_id` 为主查询维度，但只有 9 个 `CREATE INDEX`（`server/sqliteStorage.mjs:287,384,405,424,443,458,470`）。全量保存走 19 个 `replaceXxxField`，每个都 `DELETE ... WHERE library_id=?` 再逐行 INSERT（`:681-693`、`:708-724`、`:841-875`）。
- `[P1]` **`transaction()` 不可重入**：`server/sqliteStorage.mjs:544-554` 无嵌套计数，而 `replaceJsonSetting:1587-1593`、`replacePhotoAlbumScanCache:1798` 自身又开事务——任何未来把它们放进外层事务的重构都会抛 `cannot start a transaction within a transaction`。
- `[P1]` **非原子写**：`server/jsonFiles.mjs:12-15` 直接 `writeFile` 就地覆盖，`config/app.json`（`server/mediaRoots.mjs:212`）、`index.json`（`server/playerDataApiPlugin.mjs:963-974`，读-改-写）、弹幕/AI 缓存（`:649`、`:761`）都走这条路；而 `server/mosaicStore.mjs:4-9` 已有正确的 temp+rename 实现未被复用。
- `[P1]` **扫描缓存永久粘住**：只有 `status==="ready"` 才提交（`server/playerDataApiPlugin.mjs:1084-1090`），过期行清理只在提交内部发生（`server/sqliteStorage.mjs:2095-2096`）；媒体根被删/权限失效走 error 路径既不提交也不清理，`removeMediaRoot()` 只改 config（`server/mediaRoots.mjs:268-288`）；`/api/media-roots/scan-cache` 无 DELETE（`server/playerDataApiPlugin.mjs:1415-1444`），内存 LRU（`:980`）也不失效。
- `[P1]` **派生缓存没有清理出口**：`createCacheStatusDefinitions`（`server/playerDataApiPlugin.mjs:200-232`）未收录推荐分析缓存（`recommendation_segments`/`recommendation_feedback`）与 `media_scan_*`；数据库项 `clearable:false`（`server/sqliteStorage.mjs:2284`），清理只删 `cache_entries`（`:2261-2266`）。失败标记 `analysisFailedAt/analysisError`（`server/recommendationFeed.mjs:997-998`）与曝光 `segmentEvents`（`:1418-1420`）无任何 DELETE 路径；`video.id` 含 size+mtime，改名/重压制后旧行成为永久孤儿。
- `[P1]` **扫描 blob 有 4 个写入点、2 个解析点、3 处独立 `version` 赋值**：写入 `src/mediaRootScanCache.ts:91`、`src/playerStorage.ts:1042`、`src/App.tsx:4444`、`:4896`（手写补丁）；解析 `src/playerStorage.ts:1015`、`src/mediaRootScanCache.ts:107`；`version` 见 `src/playerStorage.ts:84,1029,1044`——任一处漏写即被 `:1017` 整块判废。
- `[P1]` **读取失败一律静默成"没有数据"**：`src/playerStorage.ts:1015-1017`、`:1165-1167`、`src/photoAlbumStorage.ts:471-473`、`server/sqliteStorage.mjs:18-25` `parseJson` 吞掉损坏内容、`server/mosaicStore.mjs:11-17` 损坏项目直接丢弃。违反「异常必须有出口」。
- `[P2]` `playerDataStoreVersion` 是装饰性版本号：`parsePlayerDataStore` 只做 `typeof version === "number"` 原样返回（`src/playerStorage.ts:778`），服务端恒返回常量（`server/sqliteStorage.mjs:1186`）；全仓无按 version 的分支迁移，也无同步断言测试（D-B8）。
- `[P2]` **localStorage 三套 key 命名、无版本、无清理**：`local-web-player-*`（`src/appBrowserUtils.ts:6-7`、`src/ladaPreferences.ts:18`、`src/useMediaProcessingTaskSync.ts:16`、`src/ActorDashboardSection.tsx:16`）、`local-web-player:*`（`src/commandPaletteStorage.ts:8`、`src/casting/useCastController.ts:35`）、无前缀 `homeSideColumnOrder`（`src/homeSideColumnOrder.ts:26`）。全仓唯一 `removeItem` 在 `src/casting/useCastController.ts:55`；`readStoredTheme`（`src/appBrowserUtils.ts:23`）未包 `try/catch`。

### F. 服务端健壮性与安全

> 这一节的定位是"内网本机工具的加固"，不是把它当公网服务；但下面两条会与"任意网页可访问本机端口"组合成实际风险，建议优先处理。

- `[P0]` **`/api/*` 无任何同源 / CSRF 校验**：`server/playerDataApiPlugin.mjs:1172-1191` 直接按路径分发，全仓 0 处 `Origin`/`Sec-Fetch-Site`/token 判定。破坏性接口包括 `DELETE /api/media/video`（`:1673`）、`DELETE /api/photo-albums/album`（`:1693`，会递归删磁盘文件）、`PUT /api/local-config/media-root`（`:1496`）。本机端口配合 DNS rebinding，或用户用 `--host` 暴露到局域网后，均可被第三方页面触发。
- `[P0]` **`upsertMediaRoot` 不校验目录存在性，且接受任意绝对路径**：`server/mediaRoots.mjs:178-214`（对比同文件 `updateMediaRootInfo:313-321` 有 `stat` 校验）。配合 `GET /api/media/:rootId/:path`（`server/playerDataApiPlugin.mjs:1523-1530`）可把任意目录注册为媒体库后读取文件。
- `[P1]` **路径逃逸校验不完整**：`server/mediaRoots.mjs:778-800` `resolveMediaPath` 只做 `path.resolve` + `startsWith` 前缀判断，未做 `realpath`（同文件删除路径 `:880-885` 已做）——媒体根内的符号链接/junction 可指向根外。
- `[P1]` **投屏网关默认监听全网卡 + CORS 全开**：`server/casting/castMediaGateway.mjs:140` `listen(port, host ?? "0.0.0.0")`、`:66` `Access-Control-Allow-Origin: *`；token 为 32 位随机（`:153`）强度尚可，但局域网内任意设备可访问、任意网页可读取投屏内容。
- `[P1]` **`catch` 把 IO 故障与"不存在"混为一谈**：`server/playerDataApiPlugin.mjs:715-717`（合并源读取失败被当成"没有旧源"，随后**覆盖写**新弹幕源 → 丢数据）、`:1338-1341`、`:2243-2246`、`:2287-2290`（三处 `catch { 404 }`）。
- `[P1]` **顶层 catch 不记日志**：`server/playerDataApiPlugin.mjs:2312-2322` 只把 `error.message` 回给客户端，无堆栈、无请求上下文；`server/requestUtils.mjs:24-40` `readBody` 超限后 `destroy()`，随后仍会向已销毁的 response 写 JSON。
- `[P2]` `server/mediaCompatibility.mjs:256-265` 用 `catch` 判断"缓存不存在"，EACCES 等也被当成未缓存。
- `[P1]` **`recommendationFeed` 有两处"看起来正常其实错了"的计数**：`server/recommendationFeed.mjs:776-781` `findSubtitleCues` 用 `try{readFile}catch{return []}`，字幕读失败静默降级为"没有字幕"，分析仍写 `analyzed`；`:651-656` `fingerprintAnalyzerVersion` 对无法解析的指纹返回 `0`，与"旧版本结果"不可区分（后者影响较小，但会让缓存损坏无从发现）。
- `[P1]` **片段候选快照失效条件过窄**：`server/recommendationFeed.mjs:1288-1300` `sortedSnapshot` 只用 `mode` + `dateKey` 判定失效，媒体库新增/删除影片当天**一直用旧候选集分页**；`:730`、`:743` `storeSnapshot` 30s TTL 内收藏/标签改动不可见。
- `[P1]` **`recommendationFeed` 的候选集与反馈全量常驻内存**：`:756-765` 加载后永不重载。
- `[P2]` `server/mosaicStore.mjs:72-86` 读-改-写整个 `features.json` 无锁，并发 PUT 会丢更新。

**已核实为「做得对、不要误伤」**：全仓 **0 处**同步 FS 调用（无 `readFileSync`/`execSync`），请求路径统一用 `node:fs/promises`；`child_process` 只出现在 `server/processRunner.mjs:59` 且 `shell:false` + 参数数组（无注入）；SQL 全部参数化（唯一模板拼接 `server/sqliteStorage.mjs:539/541/1590` 的实参均为常量）；**事务边界干净**（37 处 `BEGIN IMMEDIATE`）；无循环引用。

### G. 死代码与整洁度

- `[P1]` **5 个完全孤立的 React 组件**（共约 328 行，全仓零 import，仅出现在 docs 计划里）：
  `src/DuplicateVideoGroupCard.tsx`(34)、`src/HomeLibraryStats.tsx`(30，已被 `HomeLibraryStatsCard.tsx` 取代，见 `src/HomeSideColumn.tsx:9,79`)、`src/PlayerEditSegmentMenu.tsx`(71)、`src/PlayerHighlightControls.tsx`(50)、`src/RatingFilterCard.tsx`(124)。
- `[P2]` **13 个真死导出值**：`src/appConfig.ts:photoAlbumScanCacheStaleMs`、`src/browserMediaScan.ts:hasDirectoryReadPermission`、`src/commandRegistry.ts:getCommandIds`、`src/photoAlbumStorage.ts:clearCachedPhotoAlbumScan`（配套 DELETE 路由 `server/playerDataApiPlugin.mjs:2091` 也是死路径）、`src/playerStorage.ts:savePlayerVideoTags`/`writePhotoAlbumFolderHandle`/`clearPhotoAlbumLibraryRoots`、`src/VideoVersionRelationDialog.tsx:getVideoVersionRoleLabel`。
- `[P2]` **约 69 个"仅文件内使用却仍 export"** 的值（集中在 `src/playerStorage.ts` 21 个、`src/danmakuUtils.ts` 6 个、`src/photoAlbumStorage.ts` 4 个等），以及约 87 个无外部引用的 `type/interface` 导出——公共面大于实际需要。
- `[P2]` **`src/videoVersionRelations.ts` 已导出 `ActorRoute`/`CreativeRoute` 类精确类型但未使用**（`src/appRoute.ts` 定义后无引用），说明 2026-08-30 路由改造的"收紧联合类型"只完成了一半。
- `[P2]` **13 处非空断言**，最需要处理的是 `src/App.tsx:8114,8115,8133`（连续三处 `libraryStats!`，`libraryStats` 为 null 时直接抛）。
- `[P2]` `src/playerConstants.ts` 已是常量集中地（版本号、缓存版本、尺寸、快捷键都在此），**新的魔法值应继续往这里放**，而不是散落 new 字面量。
- `[P2]` **`src/App.tsx` 内 6 处提示语模板重复**：`:4928`、`:4933`、`:5459`、`:5551`、`:5608`、`:5718`（"浏览器没有删除权限…请重新选择…授予写入权限"）。
- `[P2]` **重复薄包装**：`src/App.tsx:6184-6191` 与 `:7472` 是同一份缩略图失败回调。
- `[P2]` **可合并组件族**：
  - `src/HomeLibraryStats.tsx:10-31` 与 `src/PhotoAlbumStats.tsx:10-31` 除文案外逐行相同 → 抽 `<StatStrip items>`；
  - 分页 4 套实现：`src/PlaylistPagination.tsx`（含 ±5 跨页 + 每页数量）、`src/PhotoAlbumPagination.tsx`、`src/VideoSearchPagination.tsx`、`src/MosaicStudioSection.tsx:719`（手搓）；AGENTS 已要求片段列表复用影片分页（`src/PlaybackSegmentPanel.tsx:4,223` 已正确复用），另三处未对齐；
  - 进度条 6 写：`src/BackgroundTasksCard.tsx:286,329`、`src/CompatibleMediaDialogs.tsx:106`、`src/MediaProcessingTaskDialog.tsx:43`、`src/MosaicStudioSection.tsx:604`、`src/PhotoAlbumCard.tsx:78` → 抽 `<ProgressBar>`；
  - 原生 `<select>` 主题缺口：`src/VideoVersionRelationDialog.tsx:70` 无 `option` 主题规则（对照已修的 `src/styles/features/mosaic-studio.css:201`、`growth-rings.css:226`），与 AGENTS「原生下拉框展开选项必须显式适配深浅色」同类。
  - **正面**：全仓仅 38 处 `style={{` 且全为动态值（进度宽度、锚点定位、CSS 变量注入），没有大段静态内联样式；`alert`/`confirm`/`prompt`、`webkitdirectory`、`autoFocus` 均 0 命中。

### G2. 测试质量（不是"没有测试"，而是"有些测试不会失败"）

- `[P1]` **48 条 CSS 空值断言形同虚设**：`assert.match(rule?.groups?.body ?? "", /…/)` 在正则失配（`rule` 为 `undefined`）时匹配的是空串，断言可能仍然通过。集中在 `tests/interaction-workbench-style.test.mjs:16,17,20,26,27,28,35,38,39`、`tests/special-stats-style.test.mjs:15-23`、`tests/tag-dialog-style.test.mjs:10,11,19,20`、`tests/cast-ui-style.test.mjs:9,10`。**整改**：先断言 `assert.ok(rule?.groups?.body)` 再匹配。
- `[P1]` **同源副本互相验证 ≠ 正确性验证**：`tests/video-version-relations.test.mjs:17-27` 对 `src`/`server` 两份实现跑同一组断言，只能证明"两边一致"，两侧同时写错时不报。**整改**：D-B6 收敛为单一实现后，该测试改为对照固定期望值。
- `[P1]` **声称覆盖但未执行的测试**：`tests/mosaic-engine.test.mjs:24` 名义上校验 GPU 路径，实际只调用 `engine.findCpuCandidates`；WGSL 着色器在 `src/mosaicEngine.ts:163-167`，从未被执行。
- `[P1]` **服务端路由测试触达率低**：`server/playerDataApiPlugin.mjs` 约 60 条路由，`tests/player-data-api-plugin.test.mjs` 只触达约 11 条；`/api/recommendations/**`、`/api/cast/sessions`（`:1198`）、`/api/media/highlight-montage`（`:1566`）无覆盖。
- `[P2]` **测试加载器与真实构建有偏移**：`tests/importTsModule.mjs` 用 esbuild 打成 data URL 后 import，本身可靠（不自己写转译），但**不读 `tsconfig.json`**，因此 `jsx:"react-jsx"`、`useDefineForClassFields`、`resolveJsonModule` 等设置不生效；`import.meta.url` 在 `data:` URL 下失效，导致 `tests/player-data-api-plugin.test.mjs:18-33` 另写一套"落盘再 import"的加载器（两套路径）；且无编译缓存，每个测试文件重复编译。
- `[P2]` **覆盖率分布极不均**：319 个可编译源文件中仅 122 个（38%）被测试直接 import；`server/**` 41 个有 40 个被覆盖（服务端覆盖良好），而 `src/` 有 100 个 `.tsx` 组件、48 个 `use*` hook、21 个纯 TS 模块完全无测试 import（含 `src/App.tsx`、`src/MosaicStudioSection.tsx`、`src/casting/useCastController.ts`、`src/usePlayerDataRuntime.ts`、`src/videoThumbnail.ts` 的 canvas 管线 `:234-305`）。

### H. 工程化与仓库卫生

- `[P0]` **`AGENTS.md` 被 `.gitignore` 忽略且未纳入版本控制**：`.gitignore:11` 有 `AGENTS.md`，`git ls-files --error-unmatch AGENTS.md` 报 `did not match any file(s) known to git`。项目全部规则（含"数据身份""长任务自检"等本轮判据）**不在 git 里**，换机器/协作者即丢失，也无法在评审里 diff 规则变更。
- `[P0]` **`logs/` 被当成源码目录**：`.gitignore` 只有 `*.log`，没有 `logs/`；`git ls-files logs` 返回 `logs/.gitkeep` 与 4 个已提交脚本 `logs/dup-verify/{candidate-bench,episode-regex,normalize-bench,verify-fixes}.mjs`；另有 2 个未跟踪的 `logs/verify-cleanup-check.mjs`、`logs/verify-upgrade.mjs`。`logs/` 混装日志与脚本，违反"日志统一输出到 `logs/`"的本意（该目录本身被当成垃圾场）。
- `[P1]` **`tsconfig.json` 漏掉 174 个文件**：`tsconfig.json:19` `"include": ["src", "vite.config.ts"]` 且 `allowJs:false` → `server/` 41 个 `.mjs` 与 `tests/` 133 个 `.mjs` **完全不受类型检查**，`npm run build` 的 `tsc --noEmit` 覆盖不到。缺 `@types/node` 的证据是 `src/vite-config.d.ts` 手写了 `node:path`/`process`/`__dirname` 三个声明。
- `[P1]` **构建期依赖放错区段**：`package.json:15-17` 把 `@vitejs/plugin-react`、`typescript`、`vite` 放在 `dependencies`，而同样只用于构建/测试的 `esbuild` 正确放在 `devDependencies`（`package.json:27`）。生产部署会多装 3 个无用包。
- `[P1]` **双 lockfile 并存**：git 同时跟踪 `package-lock.json` 与 `pnpm-lock.yaml`（外加仅供 pnpm 的 `pnpm-workspace.yaml`），但 `start.cmd` 与 `README.md:93` 都用 `npm install`——pnpm 是陈旧残留，两者会独立漂移。
- `[P1]` **计划文档从不勾选完成**：`docs/superpowers/plans/` 下 12 份计划有 8 份 `- [ ]` 全未勾选（如 `2026-06-29-extract-local-api-plugin.md` 11 项全空，但该功能早已落地），读者无法区分"没做"和"做了没记"；`2026-07-04-staged-app-refactor.md` 23 项全空且目标早已回退，属于**误导性文档**。
- `[P1]` **风格契约有盲区**：`src/styles/features/command-palette.css`(248) 与 `timeline-workbench.css`(121) 已进 `src/styles/index.css` 的 `@import` 序列（`scripts/style-contract.config.mjs:48-49` 的 `orderedImports`），但**未登记进 `styleModules`**（`:1-34` 只有 4 个模块）→ 不受硬编码颜色/`!important`/选择器越界检查。
- `[P2]` **`vite.config.ts` 配置偏薄**：`vite.config.ts:24-26` 的 `manualChunks` 条件 `id.includes("node_modules/react") || id.includes("node_modules/react-dom")` 冗余（前者已覆盖后者）且只分了 3 组；缺 `chunkSizeWarningLimit`/`build.target`/`sourcemap`/`optimizeDeps`。dev 监听已正确忽略 `.local-web-player-data`、`.worktrees`、`dist`（`:10-17`，满足 AGENTS 规则），但**漏了持续写入的 `logs/**`**。
- `[P2]` **`build` 脚本绕过自带的 dev-server 包装**：`package.json:10` 直接调 `tsc --noEmit && vite build`，而 `scripts/dev-server.mjs:53-65` 自带的 `build` 子命令（含 host/port 注入）只对 dev/preview 生效，属于轻微 dev/prod 分叉。
- `[P2]` **10 个 benchmark 脚本无入口**：`scripts/benchmark-*.mjs` 共 11 个，仅 `performance-baseline.mjs` 被 `package.json:12` 引用。
- `[P2]` **README 目录结构与现实不符**：`README.md:211-221` 仍把 `src/styles.css`/`responsive.css` 当作样式全部，未提 `src/styles/`；`README.md:184-186` 的 API 清单也未覆盖 cast / 推荐流 / 千图 / 缩略图服务等现有分组。
- `[P2]` **`logs/` 之外的生成物都干净**：`git ls-files` 确认 `dist/`、`node_modules/`、`.local-web-player-data/`、`.worktrees/` 均未被提交；根目录无散落临时脚本。这一点无需整改。

---

## 3. 整改原则

1. **先止血，再重构**。P0 的正确性/数据/安全问题必须独立提交、独立验证，不和结构搬迁混在一起。
2. **每个阶段一个 commit，可单独回滚**（沿用 2026-06-29 设计的约束）。
3. **改结构前先补测试**。没有测试的逻辑先写纯函数测试，再搬；搬完跑 `npm test` + `npm run build`。
4. **口径类代码只允许有一份实现**。跨端共享用 `shared/*.mjs` 承载纯逻辑，两侧各自加薄类型包装；配套**等价性测试**，而不是注释约定。
5. **防回退靠源码契约测试**，沿用 `tests/app-route-source-contract.test.mjs` 与 `tests/interaction-workbench-style.test.mjs` 的范式：把"不许再出现 X"写成断言。
6. **不顺手改行为**。UI 文案、路由格式、持久化字段名、`playerDataStoreVersion` 一律不动；确需变更的另开条目。
7. **按项目既有规则做验证**：默认只跑 `npm test` + `npm run build` + `npm run check:styles`；只有涉及 UI 的阶段、且用户明确要求时才做浏览器检查。

---

## 4. 分阶段整改计划

### 阶段 0：低风险止血与清理

**目标**：把"数据会丢、仓库在漏、检查有盲区"的问题先解决，建立干净的基线。

| # | 动作 | 关键文件 | 验证 |
| --- | --- | --- | --- |
| 0.1 | 修 D-A1：标签草稿按 `kind` 区分身份，不再用归一化 key 在 system/user 间去重；`removeTag` 支持按 kind；保存只写 user 标签 | `src/useTagDialogDraft.ts:41-56,180-184,267`、`src/App.tsx:2129-2132` | 新增测试：同名系统标签与用户标签共存时，保存后用户标签仍在 |
| 0.2 | 修 D-A2：`isLoading` 改为在途请求集合派生；`finally` 无条件复位 | `src/RecommendationFeedSection.tsx:70-96,100-116` | 新增测试：并发 `refreshCurrentPage` + `loadPage` 后仍能继续加载 |
| 0.3 | 修 D-A3：媒体探测守卫改为"同 id 在途则复用 Promise"，结果提交只校验 id | `src/useMediaProbeController.ts:26-73` | 新增测试：effect 重跑后仍能写回 playability |
| 0.4 | 修 D-A5：测量用 object URL 在 `finally` 中 revoke | `src/videoThumbnail.ts:151-165` | 现有 `tests/video-thumbnail.test.mjs` + 新增 revoke 次数断言 |
| 0.5 | 修 D-A9：看图扫描缓存 GET 支持 `rootId`（或返回全部），客户端按 rootId 合并 | `server/sqliteStorage.mjs:1885,1935`、`server/playerDataApiPlugin.mjs:1415-1444`、`src/photoAlbumStorage.ts:504-514` | 扩展 `tests/sqlite-storage.test.mjs`：两个 rootId 各自读回自己的缓存 |
| 0.6 | 修 D-A6：`loadFileMedia` 内部补 `try/finally` 复位 `isScanning`，与另两个扫描入口对齐 | `src/App.tsx:6073-6147` | 源码契约测试：三个扫描函数都含 `finally` 复位 |
| 0.7 | 仓库止血：`.gitignore` 加 `logs/*` + `!logs/.gitkeep`；`git rm --cached` 4 个 `logs/dup-verify/*.mjs`（迁到 `scripts/audit/` 或删除）；**把 `AGENTS.md` 从 `.gitignore` 移除并纳入版本控制** | `.gitignore`、`logs/` | `git ls-files logs` 只剩 `.gitkeep`；`git ls-files AGENTS.md` 有输出 |
| 0.8 | 补风格契约盲区：把 `command-palette`、`timeline-workbench` 登记进 `styleModules` | `scripts/style-contract.config.mjs:1-34` | `npm run check:styles` 通过（若不通过，先用 `token-lint-allow` 标注既有豁免并登记待办） |
| 0.9 | 删死代码：5 个孤立组件 + 13 个真死导出 + 4 个 `App.tsx` 内未用符号（`:168`、`:1114-1118`、`:2930`、`:3709-3726`） | §2 G 列出的文件 | `npx tsc --noEmit` + `npm test` 通过 |
| 0.10 | 修 46 处 CSS 空值断言：先 `assert.ok(rule?.groups?.body)` 再 `assert.match` | `tests/interaction-workbench-style.test.mjs`、`special-stats-style.test.mjs`、`tag-dialog-style.test.mjs`、`cast-ui-style.test.mjs` | `npm test` 通过；**并确认修正后有断言真的失败过**（否则说明正则本身也需要修） |
| 0.11 | 修 D-C7 的快捷键守卫回退：`src/App.tsx:7221` 补回 `videoDeleteCandidate`/`isClearCacheConfirmOpen`/`compatibleMediaConfirm` | `src/App.tsx:7221` | 新增测试或源码契约：守卫列表包含全部确认弹窗状态 |
| 0.12 | 给 3 条命令补 `disabledReason`：`photos.random`、`system.duplicate`、`player.cinema` | `src/commandRegistry.ts:385,522,525` | 扩展 `tests/command-registry.test.mjs`：这三条在无前置条件时给出禁用原因 |

**退出标准**：P0 正确性缺陷全部有测试锁定；`logs/` 不再泄漏；`AGENTS.md` 进入版本控制；契约检查覆盖全部已外移样式模块；测试断言不再"空串通过"。

### 阶段 1：共享口径收敛（消除"两边各写一份"）

**目标**：把 D-B 系列从"注释约定"变成"单一实现 + 等价性测试"。

1. **新增 `shared/` 目录**（纯 `.mjs`，无框架依赖）：
   - `shared/mediaConstants.mjs` ← D-B7、D-B8（`VIDEO_EXTENSIONS`、`SUBTITLE_EXTENSIONS`、`MIN_LOCAL_VIDEO_SIZE_BYTES`、`IGNORED_VIDEO_BASENAMES`、`PLAYER_DATA_STORE_VERSION`）。
   - `shared/mediaIdentity.mjs` ← D-B1、D-B2、D-B3、D-B4（`normalizeTagKey`、`normalizeActorKey`、`createGlobalVideoId`、`parseGlobalVideoId`）。
   - `shared/videoVersionRelations.mjs` ← D-B6（10 个函数整体搬移）。
   - `shared/hashUtils.mjs` ← D-B5。
2. `src/` 侧保留同名薄 wrapper（补类型与已有的 Map 缓存），`server/` 侧直接引用。**逐字节等价**，不改任何 id 格式与存储字段。
3. **`playerDataStoreVersion` 一致性断言**：新增 `tests/store-version-contract.test.mjs` 断言 `src/playerConstants.ts` 与 `server/sqliteStorage.mjs` 的版本值相等、且与 `shared/mediaConstants.mjs` 同源。
4. **`normalizeActorKey` 口径对齐**（D-B2）：当前两侧算法**本就不等价**，必须先确认产品期望（演员名是否保留空格/标点），再统一——这是本阶段唯一需要行为确认的点，单独提交。
5. **`readApiError` 收敛**（D-B11）：`src/playerStorage.ts`/`photoAlbumStorage.ts`/`mosaicStorage.ts` 切到 `src/localApiClient.ts`，删除三份重复实现。
6. **服务端同端去重**：D-B9（ffmpeg 进度解析合一）、D-B10（`jsonFiles.writeJsonFile` 改为 temp+rename，复用 `mosaicStore` 的实现）、D-B12（媒体根模式判定合一）。

**退出标准**：`grep` 证明每类口径只有一份实现；新增等价性测试；`npm test`（含既有 823 项）全绿。

### 阶段 2：服务端拆分与数据库治理

**目标**：把 `playerDataApiPlugin.mjs` 从 2,349 行的单函数路由器降为薄注册层；给存储层补上版本控制与清理路径。

1. **抽路由模块**（每次一组，保证 `/api/` 路径、方法、响应结构零变化）：

   | 分组 | 现位置 | 目标文件 |
   | --- | --- | --- |
   | cast | `:1193-1236` | `server/routes/castRoutes.mjs` |
   | recommendations | `:1238-1283` | `server/routes/recommendationRoutes.mjs` |
   | highlights / mosaics | `:1285-1374` | `server/routes/mosaicRoutes.mjs` |
   | local-config / media-roots | `:1376-1505` | `server/routes/mediaRootRoutes.mjs` |
   | cache-status | `:1507-1521` | `server/routes/cacheRoutes.mjs` |
   | media 服务与 ffmpeg | `:1523-1671` | `server/routes/mediaRoutes.mjs` |
   | subtitles / danmaku / AI | `:1703-1772` | `server/routes/{subtitle,ai}Routes.mjs` |
   | player-data KV | `:1774-2077` | `server/routes/playerDataRoutes.mjs` |
   | photo-albums | `:1862-2119` | `server/routes/photoAlbumRoutes.mjs` |
   | thumbnails / actor-covers | `:2156-2309` | `server/routes/assetRoutes.mjs` |

2. **抽 `server/apiContext.mjs`**：消除 `:121-139` 的 14 个模块级可变状态与 `initializeApiServices:144` 的模块级赋值，改为显式 context 注入（可单测）。
3. **统一错误出口**：顶层 catch 记录堆栈与请求上下文（写 `logs/`）；把 §2 F 里"把 IO 故障当不存在"的 4 处改为显式 `error` 字段；`recommendationFeed.mjs:776-781` 字幕读取失败要计入失败而不是"无字幕"。
4. **数据库治理**（**高风险，需先备份 + 回滚脚本**）：
   - 用 `getMeta("schema_version")` 驱动有序迁移，`ensureColumn` 收进迁移步骤（D-E 第 1 条）。
   - 给 14 张 `video_*/photo_album_*` 表补 `library_id` 前导索引。
   - `transaction()` 加嵌套深度计数（重入安全）。
   - `upsertMediaRoot` 补目录存在性校验；`resolveMediaPath` 补 `realpath` 逃逸校验。
5. **加同源校验**：`/api/*` 中间件增加 `Origin`/`Sec-Fetch-Site` 判定（拒绝跨站来源），破坏性接口（删除媒体/相册、改媒体根）要求带应用内生成的确认 token。
6. **缓存清理出口**：扫描缓存与推荐分析缓存纳入"本地缓存"统计并可清理；补 `DELETE /api/media-roots/scan-cache`；媒体根移除/扫描失败时按 `root_id` 清派生缓存并失效内存 LRU（D-E 第 5、6 条）。
7. **长任务补出口**：服务端扫描加取消路由；`ladaRestoration.mjs:245` 补墙钟超时、探针传 `signal`；`thumbnailMemoryCache` 的 `revisions` 随淘汰回收。

**退出标准**：`playerDataApiPlugin.mjs` 降到 400 行以内；`/api/` 契约测试（`tests/player-data-api-plugin.test.mjs`）全绿；新增迁移测试（旧 schema 库可升到新 schema）。

### 阶段 3：`App.tsx` 拆分

**目标**：把 8,844 行的 `App()` 降到可读规模，**按"数据 → 交互 → 视图"顺序**，不做一次性大手术。

拆分优先级（收益/风险比从高到低；建议顺序来自对 `App.tsx` 的 AST 实测）：

| 顺序 | 候选模块 | 迁移内容（现位置） | 预估行数 | 风险 |
| --- | --- | --- | --- | --- |
| 1 | `src/useMediaScanTaskController.ts` | `isScanning`/`mediaScanStatus` + `:998-1016` 轮询 + `:3885-3900` + `:6073-6147`（顺手兑现 D-A6 的 `finally` 语义） | ~120 | **低**（先做，顺带修 P0/P1） |
| 2 | `src/playerLayout.ts` + `useAdaptivePlayerLayout` | `:5745-5853`、`:1249-1257`；把 computedStyle 几何计算抽成可单测的纯函数，合并 resize 与 ResizeObserver 双通道 | ~130 | **低**（纯计算） |
| 3 | `AppLayoutNotice`（组件） | `:8069-8083` 提示条 JSX + `:1083-1108` 逻辑 | ~60 | **低** |
| 4 | `src/useDanmakuRuntime.ts` | `:723-732` 的 10 个弹幕 state 聚簇 | ~150 | **低** |
| 5 | `src/libraryLoadController.ts`（纯编排，非 hook） | `:3854-3975` + `:5856-6059` + `:3729-3835` 的"扫描→迁移→合并→落盘→选片"；含 `applyLoadedLibrary`、表驱动 `migrateLegacyStore` | ~450 | 中（触及启动路径，需回归恢复/扫描/重命名） |
| 6 | `src/useVideoDeleteController.ts` | `:4741-5014`（`removeDeletedVideoFromState`/`confirmDeleteVideo`/`deleteBrowserVideoFile`） | ~280 | 中高（跨 14 个 store，需逐 store 回归） |
| 7 | `src/usePhotoDeleteController.ts` | `:5426-5723` + `:1022-1043` | ~320 | 中 |
| 8 | `src/usePlayerKeyboardShortcuts.ts` + `shortcutIntent.ts` | `:7151-7346` 的 227 行 effect 与 `handleKeyDown`，改为"解析 → 意图表 → 派发" | ~220 | 中（快捷键映射需全量回归） |
| 9 | `src/usePhotoAlbumRuntimeState.ts` | `:802-836` 的 35 个 state + `:5495`/`:5665` 的 ref/state 同步（先解决 D-A7 双份真相） | ~200 | 中 |
| 10 | `src/useLibrarySearchState.ts` | `:978-980`、`:2407`、`:2476-2566` | ~120 | 低 |
| 11 | `AppView` 组件树 | `:7974-9403` 的 1,430 行 JSX：先沿已有 `LazyFeatureBoundary` 边界切出 `PlayerWorkspace`（`:8523-8748`）与 `HomeDashboard`（`:8087-8235` + `:8258-8414`） | ~1,400 | 中（UI，默认只做静态自检） |

**每步都要求**：先补/迁移对应纯函数测试 → 搬迁 → `npm test` + `npm run build` → 独立 commit。

**退出标准**：`src/App.tsx` 降到 3,000 行以内；`App()` 内 `useState` 从 200 降到 40 以内；render 期间写 ref 的 14 处清零；新增源码契约测试断言 `App.tsx` 不再直接实现上表已抽出的职责。

### 阶段 4：样式拆分与主题一致性

1. 先把 `command-palette`/`timeline-workbench` 纳入契约（阶段 0.8 已做），再按 `styleModules` 登记模式继续外移 `src/styles.css` 中的模块，**每次一个模块**，同步在 `scripts/style-contract.config.mjs` 登记其 `owns` 前缀。
2. 每个外移模块内：硬编码颜色改语义 token（`src/styles/foundations/tokens.css`），`!important` 清零，选择器归属明确。
3. 每批外移后跑 `npm run check:styles`，并抽查 `.app-shell.theme-light` 与 `:root[data-theme="light"]` 两侧是否都覆盖（AGENTS 规则）。
4. **不要**为了拆样式而改视觉。

**退出标准**：`src/styles.css` 降到 6,000 行以内；所有 `src/styles/features/*.css` 都在 `styleModules` 中；新增外移模块的硬编码颜色为 0。

### 阶段 5：工程化与长期防线

1. **先把 AI 与投屏移出主包**（D-C5）：沿用现成 `lazy` + `LazyFeatureBoundary`，把 `src/AiSubtitleDialog`、`src/aiStreamClient`、`src/aiCommandClient`、`src/casting/*` 改成按需加载；入口 chunk 目标 < 500 KB。这是本阶段唯一"改一行配置就能拿到收益"的项目。
2. **补齐命令总线**（D-C6）：按 §2 D-C6 的表格逐子系统注册（投屏、任务取消、看图媒体库管理、千图生成/导出、看图筛选排序）；每条都按状态给 `disabledReason`。配套新增"UI 入口 ↔ 命令"对账测试（先从顶层视图的 action 按钮做起），否则缺口会再长回来。
3. **补齐交互层可访问性缺口**（D-C7）：非模态 popover Escape 加 `preventDefault` 并归还 trigger 焦点；`src/CommandPalette.tsx` 补 `role="combobox"`/`aria-autocomplete` 并修正焦点归还；`src/ShortcutDialog.tsx` 录制态才吞 Escape；`role="tab"` 系列补键盘实现与 `aria-current`。
4. **类型覆盖**：加 `@types/node`，删除手写的 `src/vite-config.d.ts`；新增 `tsconfig.server.json`（`allowJs` + `checkJs`）并在 `build` 中并行执行，先只纳入已稳定的 server 模块，逐步扩大。
5. **依赖分类**：`vite`/`typescript`/`@vitejs/plugin-react` 移入 `devDependencies`；用 `@webgpu/types` 消除 `src/mosaicEngine.ts` 的 7 处 `any`。
6. **包管理器统一**：删除 `pnpm-lock.yaml` 与 `pnpm-workspace.yaml`，同步修正 `README.md` 的安装说明。
7. **常量收敛**：`localStorage` key 集中到 `src/storageKeys.ts`，统一 `local-web-player:` 前缀并加版本字段；`src/appBrowserUtils.ts:23` 补 `try/catch`。
8. **文档治理**：`docs/superpowers/plans/` 里 8 份未勾选的计划，逐份标注实际状态（已完成 / 部分完成 / 作废）或归档；本计划完成后**必须**勾选，避免再产生误导性文档。同步更新 `README.md:184-221` 的 API 清单与目录结构。
9. **继续补出口**：`useThumbnailQueueController` 加 done/total 与失败重试；看图扫描加进度与取消；AI 流加 `signal` + runId；轮询统一加 `document.hidden` 门控；无上限缓存接 `BoundedLruCache`。
10. **组件去重**（见 §2 G 末段）：抽 `<StatStrip>`/`<ProgressBar>`，把 `PhotoAlbumPagination`/`VideoSearchPagination`/千图分页对齐到 `PlaylistPagination`；`src/VideoVersionRelationDialog.tsx:70` 补原生 `select` 的 `option` 主题规则。
11. **清理**：删 `src/styles.css` 中的死规则（`:8574-8606`、`:6498-6526`、`:5873-5893` 等），修 `src/styles.css:2332` 一行两条声明、`vite.config.ts:24-26` 冗余条件、dev 监听补 `logs/**`。
12. **新增源码契约测试**（把本次规则固化为断言）：
    - `App.tsx` 不含 `setState` updater 内的 `revokeObjectUrl`/ref 赋值（可缩小到已知模式）；
    - `App.tsx` render 期间不写 ref；
    - 三个扫描入口函数都含 `finally` 复位 `isScanning`；
    - `server/playerDataApiPlugin.mjs` 行数上限 + 路由必须注册在 `server/routes/*`；
    - 标签编辑器保存路径不写系统标签；
    - 浅色主题选择器成对（`.app-shell.theme-light` 与 `:root[data-theme="light"]`）；
    - `/api/*` 保留同源校验。

---

## 5. 优先级总表

| 阶段 | 条目 | 收益 | 风险 | 预估规模 | 依赖 |
| --- | --- | --- | --- | --- | --- |
| 0 | D-A1 标签数据丢失 | **极高（用户数据）** | 低 | 小（2 文件 + 测试） | — |
| 0 | D-A2 刷片流死锁 | 高 | 低 | 小 | — |
| 0 | D-A3 探测结果丢弃 | 高 | 低 | 小 | — |
| 0 | D-A5 海报 object URL 泄漏 | 中 | 低 | 极小 | — |
| 0 | D-A9 看图缓存串槽 | 中 | 低 | 小 | — |
| 0 | D-A6 `loadFileMedia` 缺 `finally` | 中（规则违反） | 极低 | 极小 | — |
| 0 | D-C7 快捷键守卫回退（3 条） | 中 | 极低 | 极小 | — |
| 0 | D-C6 三条命令补 `disabledReason` | 中 | 极低 | 极小 | — |
| 0 | G2 48 条空值断言 | 中（测试可信度） | 极低 | 小 | — |
| 0 | 仓库止血（`logs/`、`AGENTS.md`） | 高 | 极低 | 极小 | — |
| 0 | 契约盲区、死代码 | 中 | 极低 | 小 | — |
| 1 | D-B 共享口径收敛 | 高 | 中（口径等价性） | 中大 | 阶段 0 |
| 2 | D-C2 服务端路由拆分 | 高 | 中 | 大 | 阶段 1（常量/身份已共享） |
| 2 | D-E 数据库治理 | 高 | **高**（需备份 + 回滚脚本） | 中 | 独立评审 |
| 2 | D-F 同源校验与路径校验 | 高（安全） | 中 | 小 | — |
| 2 | D-E 派生缓存清理出口 | 高（数据自愈） | 中 | 中 | — |
| 3 | D-C1 `App.tsx` 拆分 | 极高 | 中 | **很大** | 阶段 0/1 |
| 4 | D-C3 样式拆分 + 主题成对校验 | 高 | 低 | 大 | 阶段 0.8 |
| 5 | D-C5 AI/cast 移出主包 | 中高（首屏） | **极低** | 小 | — |
| 5 | D-C6 命令总线补齐 + 对账测试 | 高（规则落地） | 低 | 中 | 阶段 0.12 |
| 5 | D-C7 交互层可访问性补齐 | 中 | 低 | 中 | 阶段 0.11 |
| 5 | D-H 工程化与防线 | 中 | 低 | 中 | 各阶段沉淀 |

**如果只能做三件事**：D-A1（用户数据丢失）、阶段 0.7 仓库止血（`AGENTS.md` 与 `logs/`）、阶段 0.1-0.3 的三个正确性缺陷。

---

## 6. 通用验收标准

每个阶段提交前：

```powershell
npm test
npm run build
npm run check:styles
```

- `npm test`：823 项基线不减少，新增测试覆盖本次修复。
- `npm run build`：`tsc --noEmit` 零错误、Vite 构建通过；记录 chunk 体积变化（阶段 3/4 之后应下降或持平，不得显著上升）。
- `npm run check:styles`：通过；阶段 4 之后 `styleModules` 覆盖全部 feature 样式。
- `git diff --check` 干净；每个阶段独立 commit，提交信息说明"改了什么结构、为什么行为不变"。
- 涉及 UI 的阶段：按 AGENTS 规则默认只做静态自检；仅在用户明确要求时启动页面做浏览器检查（含深色/浅色两套主题）。

---

## 7. 非目标

- 不重写播放器、搜索、看图、刷片、千图、投屏等任何既有功能。
- 不替换 React / Vite / Node test / 本地 API 形态。
- 不改任何 `/api/` 路径、HTTP 方法、响应结构、hash 路由格式、持久化字段名与 `playerDataStoreVersion` 语义。
- 不为消除 Vite chunk 警告而盲目拆包。
- 不借结构重构顺手改 UI 文案、视觉或交互行为。
- 不在同一提交里混合"功能变更 + 结构搬迁 + 样式调整"。

---

## 8. 附录

### 附录 A：本次修复需要新增的测试清单

| 测试 | 目的 |
| --- | --- |
| 标签身份隔离（同名系统/用户标签共存、保存后用户标签仍在） | 锁定 D-A1 |
| 刷片流并发加载不锁死 | 锁定 D-A2 |
| 媒体探测 effect 重跑后仍写回结果 | 锁定 D-A3 |
| `videoThumbnail` object URL revoke 次数 | 锁定 D-A5 |
| 看图扫描缓存按 rootId 分槽读回 | 锁定 D-A9 |
| 跨端口径等价性（归一化 / videoId 生成 / 版本关系推断 / 常量） | 锁定 D-B1~D-B7 |
| `playerDataStoreVersion` 双端一致 | 锁定 D-B8 |
| 旧 schema 库升级到新 schema | 锁定 D-E 迁移 |
| 路由拆分前后 `/api/` 响应契约不变（含 cast / recommendations / montage 三条目前零覆盖的路由） | 锁定 D-C2 |
| 命令注册表与 UI 入口对账 + 3 条命令的 `disabledReason` | 锁定 D-C6 |
| 源码契约：`App.tsx` 不重新实现已抽取职责；render 期不写 ref；三个扫描函数含 `finally`；标签保存不写系统标签；`/api/*` 保留同源校验；浅色双选择器成对 | 防回退 |

### 附录 B：复核查证记录（剔除与改写的误报）

审计过程中子代理提出的以下结论经复核**不成立或需改写**，已从清单中修正，避免误导整改：

| 原始结论 | 复核结果 |
| --- | --- |
| "`scanMediaRoot` 把扫描异常吞掉后返回正常结果，调用方当成功处理" | **不成立**。`server/mediaRoots.mjs:593-608` 返回的是带 `status:"error"` 与 `error` 文案的结果；`server/playerDataApiPlugin.mjs:1094-1100` 据此把整轮扫描标记为 `error`，前端 `src/mediaRootScanCache.ts:188` 与 `src/PhotoRootStatusCard.tsx:67` 都会显示。异常出口是完整的。 |
| "`warmDirectory` 在 `configureServer` 与 `configurePreviewServer` 各启动一次导致重复预热" | **不成立**。两者是互斥的运行模式（dev / preview），同一进程只会走其中一条。 |
| "`loadFileMedia` 不收尾 `isScanning` → 拖入文件后轮询永不停止（P0）" | **降级为 P1 并改写**。`loadFileMedia` 内部确实没有复位，但唯一调用方 `src/useMediaLibraryInputController.ts:118-120` 有 `finally { setIsScanning(false) }` 兜底，当前**不会**出现永久轮询。真实问题是复位责任错位（新增调用方即泄漏）且违反项目规则，故按 D-A6 记录为 P1。 |
| "`fingerprintAnalyzerVersion` 解析失败返回 0 会把缓存损坏伪装成待升级（P0）" | **降级并改写**。返回 0 使结果归入"旧版本 → 待升级"，这是保守且可解释的口径；真正的问题是**无法区分"版本未知"和"版本更旧"**，已按 P1 记录，不再按 P0 处理。 |
| "14 张表全部缺 `library_id` 索引" | **部分成立**：只有 9 个 `CREATE INDEX`（`server/sqliteStorage.mjs:287,384,405,424,443,458,470`），确实少于表数量，但需在建索引前逐表核对真实查询路径，已按"补索引前先核对"写入阶段 2。 |
| "`normalizeActorKey` 与 `normalizeTagKey` 是同一份实现" | **不成立**。两侧算法本就不同（演员版保留空格、不删标点），因此 D-B2 被单列为"需要产品确认口径"的条目，而不是简单合并。 |
| "`thumbnailMemoryCache` 的 `revisions` 无上限增长是主要内存问题" | **降级**。条目数实际受"进程内碰过的缩略图 id 数"约束（上限即媒体库规模），不是真正的无限增长；只在缓存淘汰后仍保留计数，属 P2 整洁性问题。 |
| "命令总线共 101 条命令" | 需按口径区分：按 `add({...})` 与多行 `id:` 计数为 101，按一次审计的独立统计为 96 条独立命令。**结论不受影响**：cast / 下载 / 任务取消 / 看图媒体库管理 / 千图整类缺席。 |

### 附录 C：复核确认属实的关键证据（抽样）

- D-A1：`src/useTagDialogDraft.ts:41-56` 共享 `seen` → `:267` `draftUserTags` → `src/App.tsx:2130` 整体替换落库。
- D-A2：`src/RecommendationFeedSection.tsx:71` `if (isLoading) return` + `:94` 条件复位 + `:102` 只自增 requestId。
- D-A3：`src/useMediaProbeController.ts:28` ref 守卫 + `:62-64` cleanup 取消。
- D-A5：`src/videoThumbnail.ts:155` 建 URL → `:163` 成功后不 revoke → `:165` 再建一个。
- D-A6：`src/App.tsx` 中 `setIsScanning` 仅 3 组，`:6076` 无配对复位（`:3888→:3973`、`:5861→:6057` 均配对）；调用方兜底在 `src/useMediaLibraryInputController.ts:118-120`。
- D-A9：`server/sqliteStorage.mjs:1885,1935` `ORDER BY updated_at DESC LIMIT 1`。
- D-A10 / D-B1：`src/tagUtils.ts:147-157` 与 `server/sqliteStorage.mjs:27-33` 算法逐字相同；第三套在 `src/MetadataChips.tsx:12-21`。
- D-B3：`server/mediaRoots.mjs:375-377` 与 `src/playerLibraryUtils.ts:84-86` 公式逐字节相同。
- D-B6：两侧同名函数 ≥10 个（`normalizePath`/`splitStem`/`hashString`/`memberSort`/`findCrossFolderGroupId`/`createInferredVideoVersionRelationGroups`/`mergeVideoVersionRelationGroups` …）。
- D-C2：`server/playerDataApiPlugin.mjs:1172-2323` 单 `middleware`；`url.pathname ===` 命中 59 处、56 个静态路径，另有 29 个正则路由。
- D-C3：`src/styles.css` 20,930 行、2,813 处硬编码色（2,099 hex + 714 `rgb/rgba`）、33 处 `!important`、19 处分节注释；`scripts/style-contract.config.mjs:1-34` 仅登记 4 个模块而 `:48-49` 引入了 6 个 feature 文件。
- D-C5：`npm run build` 入口 chunk 707.73 KB / gzip 220.24 KB；懒加载基建已在 `src/App.tsx:485-503` + `src/LazyFeatureBoundary.tsx:39-46` 生效。
- D-C6：`src/commandRegistry.ts:525`/`:522`/`:385` 缺 `disabledReason`（对照 `:382-386` 同组都带 `videoDisabled`）；`commandRegistry.ts` 全文无 `cast`/`mosaic` 动作命令。
- D-C7：`src/App.tsx:7221` 守卫列表缺 `videoDeleteCandidate`/`isClearCacheConfirmOpen`/`compatibleMediaConfirm`；`src/appBrowserUtils.ts:27-29` `isFormControl` 只认四类表单元素。
- D-H `AGENTS.md`：`git ls-files --error-unmatch AGENTS.md` → `did not match any file(s) known to git`；`.gitignore:11` 含 `AGENTS.md`。
- D-H `logs/`：`git ls-files logs` → `.gitkeep` + 4 个 `dup-verify/*.mjs`。
- D-H 依赖与 tsconfig：`package.json:15-17` vs `:27`；`tsconfig.json:19` `include: ["src","vite.config.ts"]`。
- G2：`assert.match(x?.groups?.body ?? "", …)` 共 48 处在 4 个 `*-style.test.mjs` 中（失配时匹配空串）。
