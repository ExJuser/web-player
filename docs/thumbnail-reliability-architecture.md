# 缩略图显示可靠性根治方案

> 状态：P0 已实施（2026-10-18），P1 / P2 待做
> 日期：2026-10-18
> 范围：影片缩略图（首页卡片、探索排行、播放器侧栏、搜索结果、演员视图、完整列表弹窗）；不含看图模式。
> 结论先行：**这次的空白不是"图生成失败"，而是"排行榜这 10 部影片从来没有被要求生成/读取缩略图"。**
> 只补一份清单能修好这一屏，但同类问题会继续复发；根治要把"谁需要缩略图"从手写清单改成**渲染即登记**。

---

## 0. 实施进度

P0 已落地（对应第 5 节 P0 表）：

- 新增 `src/thumbnailDemand.ts`：渲染即登记、卸载注销、引用计数；
- 新增 `src/thumbnailScheduler.ts` + `src/thumbnailSchedulerPlan.ts`：模块级单例，不随视图 abort，
  失败按 2s / 8s / 30s 退避，三次后留原因等手动重试；`<img>` 加载失败先自动修复一次；
- `useVideoThumbnail(video)` 改成"登记 + 订阅"；播放列表卡片、搜索结果、首页/排行/演员/标签浏览
  全部走同一入口；
- 删除 `useThumbnailQueueController.ts`、`createThumbnailQueueVideoIds`、`createPlaylistThumbnailVideos`、
  视口 IntersectionObserver 需求链路；App 不再维护清单；
- 播放列表缩略图目标从 `240×135` 改为 `320×180`（两端都改），奇数 `pad` 的坑从源头消失；
- 清空缓存里的"缩略图"后，客户端 store 自动失效并重新排队；
- 卡片：失败显示警示图标 + 原因（title），展开详情里有「重试缩略图」；后台任务行保留「重试失败项」。

P1 已落地（对应第 5 节 P1 表）：

- 服务端新增 `POST /api/player-data/thumbnails/query`：一次批量回答 `ready / queued / rendering / failed`
  （带 `reason`、`retryable`、`needsBrowser`），缺缓存的直接入队；`server/thumbnailQueryPolicy.mjs`
  统一校验与错误口径；
- 服务端新增 `POST /thumbnails/retry`（清失败退避）与 `GET /thumbnails/diagnostics`
  （ffmpeg、队列计数、内存缓存、最近失败）；
- `videoThumbnailService` 增加 `getStatus/getStats`，并发从 1 提到 2，并在
  `describeDevRuntimeWork` 里上报 `thumbnailJobs`；
- 客户端调度器主链路改为批量 query：不再逐张 `fetch` 成 blob、不再逐张 POST `/generate`；
  只有 `needsBrowser` / 无 `mediaRootId` 的媒体库才走浏览器取帧；服务端失败原因原样进失败清单；
- 旧运行时兜底：query 返回 404（服务端还没换代）时 60 秒内退回 P0 逐张链路，
  所以客户端先升级、服务端后换代也不会出现整屏空白；
- `query` 增加 8 秒超时；超时/网络错误按退避重试，不会挂死调度器。

已验证：`npm test` 1485 项全绿、`check:styles` 通过、`tsc` 无输出；Vite 对改动模块全部 200。
线上实测（运行时已换到第 20 代）：
`GET /thumbnails/diagnostics` 200（ffmpeg=true、concurrency=2）；
批量 query 命中已有缓存返回 `ready`；一部没有缓存的影片第一次返回 `rendering`、约 1 秒后 `ready`；
缺失源文件返回 `failed / 源文件不存在… / retryable=false`；`../../evil` 被 id 校验拒绝。

仍待 P2：ready URL 的本地持久化、全库缩略图补齐任务。

P2 第一批已落地：

- 缓存弹窗新增「缩略图诊断」折叠区：ffmpeg、队列计数、内存缓存、片库覆盖率（双槽位/缺失）、
  最近失败原因，以及「重新检查」按钮；打开缓存弹窗时自动读取；
- `GET /thumbnails/diagnostics` 新增覆盖率：按当前片库扫描结果 + 缓存目录实际文件计算，
  不再用"目录里有多少文件"冒充覆盖率。线上实测：1128 部、标准 410、列表 775、双槽位 394、
  两个槽位都没有 337（与独立统计一致）；
- 缓存键版本/哈希提取到 `shared/thumbnailCacheContract.mjs`，客户端槽位 id 与服务端诊断共用一份，
  并有契约测试防止两边各写一份版本号；
- 单帧快 seek 基准（4K H.264 / 5K H.264 / 4K HEVC）：`thumbnail=60` 约 0.8–1.2s，
  单帧约 0.4–0.6s，约 2 倍；但亮度/画面代表性样本上相近，`thumbnail=60` 仍是防止
  取到黑帧/标题卡的唯一保护。**结论：暂不替换**；如果以后冷生成成为瓶颈，再试 `thumbnail=20`
  这种折中，而不是直接单帧。

---

## 1. 现场证据

### 1.1 截图里那一屏是"累计排行"

截图不是播放器侧栏，而是探索/首页的「累计排行」列表（`SpecialInsightsCard`）：

- 左侧大号 `01`–`10` 是 `special-data-rank`；
- 灰色方块里的小号 `01` 是 `HomeCardThumbnail` 在没有 URL 时的 `fallbackIndex`
  （`src/HomeVideoCards.tsx:28`）；
- 标题下的模糊条是被打码的标签/评分区，没有标签时显示 `暂无标签与评分`
  （`src/SpecialInsightsCard.tsx:291-296`）；
- 第 09 条 `SSIS-285-4K.mp4` 显示的是同名 `-poster.jpg`，不是视频截帧。

该列表的缩略图来源只有一条路径：

```tsx
// src/SpecialInsightsCard.tsx:299-305
<span className="special-index-thumb">
  <HomeCardThumbnail card={createCard(insight.video)} fallbackIndex={index} ... />
</span>

// src/HomeVideoCards.tsx:16
const { url } = useVideoThumbnail(card.video.id);   // 只读 playlistThumbnailStore
```

`useVideoThumbnail` 只**订阅**，不**登记需求**（`src/useVideoThumbnail.ts:14-24`）。
store 里没有这个 id 时，它永远返回 `undefined`，卡片就永远显示编号占位。

### 1.2 缺的不是缓存：6/10 的缩略图文件早就在盘上

用当前 `media_scan_entries` 里的视频 id 重算播放列表缓存键（`v3-list1` 槽位）并检查文件：

| 截图行 | 影片 | 磁盘上的播放列表缩略图 | 截图显示 |
| --- | --- | --- | --- |
| 01 | AVSA-452.mp4 | 有（2026-08-30，8857 B） | 空白 |
| 02 | START-463-edit.highlights.restored.mp4 | 有（2026-07-24，4237 B） | 空白 |
| 03 | fellatiojapan-454-2160p.mp4 | 有（2026-09-04，8611 B） | 空白 |
| 05 | ABP-871-cd3.mp4 | 有（2026-08-09，8019 B） | 空白 |
| 06 | MIDV-401-cd3.mp4 | 有（2026-07-25，7553 B） | 空白 |
| 07 | SSIS-082-C.mp4 | 有（2026-07-29，6849 B） | 空白 |
| 04 | MIDA-590.mp4 | 无（但有标准尺寸图） | 空白 |
| 08 | PFES-058.mp4 | 无（有同名海报） | 空白 |
| 09 | SSIS-285-4K.mp4 | 无（有同名海报） | **有图** |
| 10 | SSIS-624-cd3.mp4 | 无（有同名海报） | 空白 |

其中 6 条在截图里是空白，但对应的缩略图文件**今天仍在**
（`GET /api/player-data/thumbnails/global.v3-list1.pzfyoh` 实测 200 / 8857 B）。
而且这 6 条同时也有 `standard`（`v4`）槽位的文件——首页/探索队列用的正是 `standard`，
所以只要它们真的进入队列，不依赖 ffmpeg 也能立刻出图。
所以这一屏既不是 ffmpeg 失败，也不是缓存丢失，更不是网络问题：
**客户端根本没有去读它们**。

### 1.3 为什么不读：排行榜不在"缩略图需求清单"里

缩略图队列的输入是 App 里手写的一份并集（`src/App.tsx:3060-3077`）：

```ts
createThumbnailQueueVideoIds({
  isHomeViewVisible: isThumbnailDashboardVisible,
  primaryHomeVideo: isHomeViewVisible ? ... : null,
  recentHomeVideos: isHomeViewVisible ? ... : [],
  recentlyAddedHomeVideos: isHomeViewVisible ? ... : [],
  favoriteHomeVideos: isHomeViewVisible ? ... : [],
  watchActivityCarouselVideoIds: isExploreViewVisible ? watchActivityCarouselVideoIds : [],
  playlistThumbnailVideos: isExploreViewVisible
    ? actorThumbnailVideos          // 只有 specialHomeSection === "actors" 时非空
    : ...,
})
```

`specialInsightRankingVideos`（`src/App.tsx:8086-8093`，传给卡片的位置在 `:9207`）
**不在任何一项里**。

于是：

1. 排行榜渲染 10 张 `HomeCardThumbnail`；
2. 队列里没有这 10 个 id，`pendingVideoIds` 为空，控制器直接 `report(false)` 返回；
3. store 永远没有条目 → 永远显示编号；
4. 第 09 条 `SSIS-285-4K.mp4` 是**收藏且有观看记录**（`video_favorites` / `watch_activity` 都有），
   首页队列会通过 `favoriteHomeVideos`（或观看活动轮播）把它加载进同一个 store，
   排行榜只是复用了这份状态——这正是"10 条里只有它有图"的原因。
   其余 9 条既不是收藏、也不在最近观看/新增/轮播清单里。

这也解释了为什么"失败清单 / 重试按钮 / 进度"那套东西完全没反应：
**这些影片没有失败，它们只是从未被请求。**

### 1.4 同一类缺口不止排行榜

| 缩略图表面 | 组件 | 当前是否登记需求 |
| --- | --- | --- |
| 探索/首页 累计排行 Top 10 | `SpecialInsightsCard` | ❌ 截图即此 |
| 探索 近期新增 | `RecentlyAddedSection` | ❌（只在首页可见时登记，探索页没登记） |
| 「完整继续 / 重温」弹窗（最多 50 条） | `ExploreActionListDialog` | ❌ |
| 演员视图 | `ActorDashboardSection` | ✅ 但靠 `onActorThumbnailVideosChange` 手工上报 |
| 观看活动轮播 | `WatchActivitySection` / `WatchActivityCalendar` | ✅ 靠 `watchActivityCarouselVideoIds` |
| 播放器侧栏 / 搜索结果 / 标签浏览 | `PlaylistItemCard` / `VideoSearchResultItem` / `HomeTagExplorerDialog` | ✅ 各自靠不同清单 |

这不是某一次漏加，而是**架构把手写清单和渲染面绑成了两份需要人工同步的事实**。

### 1.5 生产端确实还有一个真 bug（今天已修，但运行中的进程没加载）

服务端播放列表滤镜从 2026-07-24 引入以来对所有真实影片都是坏的：

```
POST /api/player-data/thumbnails/<id>/generate  { variant: "playlist" }
500  [Parsed_pad_2] Padded dimensions cannot be smaller than input dimensions.
```

- 原因：`pad=240:135`，`yuv420p` 不接受奇数目标尺寸（`server/videoThumbnailService.mjs:19`）。
- 影响：三个月里服务端播放列表缩略图 **0 成功率**，全靠浏览器 canvas 兜底；
  Chromium 解不了的编码（VC-1 / WMV3 / MPEG-4 ASP / 10-bit HEVC）永远没有图。
- 实测编码覆盖率：VC-1 `0/8`、WMV3 `0/5`、MPEG-4 `2/6`，而 H.264 有 `69%`。
- 13:00 的提交 `643310d` 已经修了滤镜，13:04 的 `0f0837b` 又加了标准尺寸回退；
  但当前监听 3001 的 API 进程仍是旧代码（上面的 500 是刚复现的），
  **修好的代码要等运行时换代才生效**。

这条是"真正的生产故障"，但它解释不了截图：截图里 6 条已经有文件。
两条根因同时存在，必须分开修。

### 1.6 为什么前面几轮都没修到点上

| 提交 | 修的是哪一层 | 没碰到的那一层 |
| --- | --- | --- |
| `c364027` 缩略图内存缓存 | 读速度 | 谁被请求 |
| `dbca457` 服务端生成 | 生产方式 | 需求清单 |
| `c495318` 播放列表 variant | 尺寸/带宽 | 需求清单 |
| `d80aa9e` 状态迁出 videos | 渲染性能 | 需求清单 |
| `2a9d365` 滚动挂起 | 抖动 | 需求清单 |
| `d99555e` 失败清单/重试 | 失败出口 | 需求清单 |
| `643310d` / `0f0837b` | ffmpeg 参数 | 需求清单 |

每一轮都在"已经进入队列的项"上做优化；没有一轮回答"哪些项应该进入队列"。

---

## 2. 根因分层

### R1（直接根因）需求清单与渲染面脱节

`createThumbnailQueueVideoIds` 是手写并集；缩略图渲染散在 9 个组件里。
新增一个缩略图表面时，没有任何编译期/运行期机制提醒"你还要去 App 加一行"。
漏了就是永久编号占位，而且看起来和"生成失败"一模一样。

### R2（生产根因）服务端主路径坏了三个月，浏览器兜底把它遮住了

奇数 `pad` 让播放列表生成 100% 失败；客户端"浏览器 canvas 兜底"让 H.264 看起来正常，
于是服务端坏了没人发现。浏览器兜底又是同步解码、12 秒总超时、2 并发，
慢盘/大文件/4K 经常超时，最后落到"失败"。

### R3（状态根因）失败是终态，且没有自愈

- `setMany` 在 `failed` 时把 URL 置空并永久保留该状态（`src/playlistThumbnailStore.ts:22-26`）；
- `<img onError>` 直接 `setFailed`（`PlaylistItemCard.tsx:208`、`HomeVideoCards.tsx:25`）；
- 队列只在 `thumbnailQueueVideoIdsKey` 变化或手动重试时重跑，没有自动退避重试；
- 清空缩略图缓存只删盘 + 清服务端内存，客户端 store 里仍是 `ready + URL`，
  下一次全部 404 → 全部 `failed`，本会话不会自愈（`server/cacheStatus.mjs:155-162`）；
- `playlistThumbnailStore.clear()` 只在 `libraryId` 变化时触发（`App.tsx:6448`）。

### R4（调度根因）生成被视图生命周期绑住

- 队列是 `useThumbnailQueueController` 里的一个 effect，依赖 `thumbnailQueueVideoIdsKey`；
- 滚动改变视口 key → cleanup `abort()` → 整轮从 lookup 重新开始；
- `isMainVideoLoading` / `isScanning` 任一为真就整轮让路；
- 服务端 ffmpeg 并发 1 + `thumbnail=60`（解 60 帧）+ 30s 超时；
- 浏览器兜底整段 12s 超时，包含元数据加载、seek、取帧、编码。

冷缓存下 10 条列表要几十秒；用户一滚动就永远追不上。

### R5（契约根因）没有"状态"接口，错误全被折叠成 404

- `GET /thumbnails/:id` 任何异常都回 404（`playerDataApiPlugin.mjs:2820-2823`）；
- `findCachedThumbnailUrl` 把图整张 `fetch` 成 blob，每张一次 object URL；
- 没有批量查询、没有原因、没有重试建议；
- 缓存键由客户端算，服务端只按 id 找文件，无法验证"这个 id 是否还对应当前源文件"。

---

## 3. 目标架构

### 3.1 一句话

**渲染即登记，服务端生产，状态显式，失败自愈。**

```
┌──────────────────────────── 客户端 ────────────────────────────┐
│ 任意缩略图组件                                                  │
│   useVideoThumbnail(video)                                     │
│     ├─ demand(video)           ← 挂载登记 / 卸载注销（引用计数）│
│     └─ useSyncExternalStore    ← 只订阅状态                     │
│                                                                │
│ thumbnailScheduler（模块级单例，不随视图卸载）                  │
│   ├─ 合并 80ms 内的 demand，按批次 POST /thumbnails/query       │
│   ├─ ready → http URL（浏览器缓存，不再造 blob）                │
│   ├─ pending → 1s 轮询（页面不可见暂停）                        │
│   └─ failed → 按 nextRetryAt 自动退避重试 + 卡片手动重试        │
└────────────────────────────────────────────────────────────────┘
                              │
┌──────────────────────────── 服务端 ────────────────────────────┐
│ POST /thumbnails/query   批量：查文件 / 入队 / 返回状态+原因     │
│ POST /thumbnails/retry   清失败计数，重新入队                   │
│ GET  /thumbnails/:key    纯读取（immutable，404 不缓存）        │
│ GET  /thumbnails/diagnostics  队列计数 + 最近失败 + 自检        │
│                                                                │
│ thumbnailJobQueue：去重、并发 2–4、超时、退避、可观测           │
│   └─ ffmpeg 取帧（单帧快 seek，不再 thumbnail=60）              │
└────────────────────────────────────────────────────────────────┘
```

### 3.2 四条不变量

1. **任何渲染缩略图的地方，都在当帧登记需求。** 不再维护"哪些视频要缩略图"的并集。
2. **一个视频只有一条缩略图状态**，状态 ∈ `absent | queued | rendering | ready | failed`，
   `failed` 必须带 `reason` 与 `retryable`。
3. **服务端是主生产者，浏览器只在服务端明确失败后做受控兜底。**
   兜底成功也必须把服务端失败写进诊断（不能因为最终有图就当没发生）；
   纯浏览器目录 / 未绑定本机路径直接走浏览器，不伪装成服务端故障。
4. **URL 由源文件身份决定，可长期缓存。** 换文件 → 换 key → 不会显示旧图；
   同一 key 不会在"有图/没图"之间摇摆。

### 3.3 状态机

```
absent ──demand/query──> queued ──worker──> rendering ──> ready
   ▲                        │                    │
   │                        │                    └─> failed(retryable=true) ──退避──┐
   │                        └─ no-local-path / no-ffmpeg / source-missing           │
   │                                        └─> failed(retryable=false)             │
   └────────────────── 缓存清理 / 源文件变化（key 变） ──────────────────────────────┘
```

- `source-missing`：文件没了，不重试，卡片提示"源文件不存在"。
- `no-local-path`：该媒体库没有本机路径，提示去绑定（不出现"重试"按钮）。
- `no-ffmpeg`：服务端无 ffmpeg，提示环境问题（不按影片报失败）。
- `decode-failed`：ffmpeg 明确解不了，不自动重试，给原因。
- `timeout` / `EAGAIN` / 运行时重启：可重试，指数退避（2s → 10s → 60s，最多 3 次）。

---

## 4. 具体改造

### 4.1 客户端：登记 + 单例调度器（P0，直接修截图）

新增 `src/thumbnailDemand.ts`：

```ts
// 纯逻辑，便于 node:test
type Demand = { video: ThumbnailVideo; count: number; order: number };
export function createThumbnailDemandRegistry() {
  const demands = new Map<string, Demand>();
  let revision = 0;
  return {
    acquire(video): () => void,   // 引用计数 +1；返回 release
    list(): ThumbnailVideo[],     // 按首次登记顺序
    onDemandChange(listener): () => void,
  };
}
```

新增 `src/thumbnailScheduler.ts`（模块级单例）：

- `configure({ libraryId })`：App 在恢复/扫描完成后调用一次；
- `start()` / `stop()`：App 挂载时启动，卸载时停止；
- 内部状态：`Map<videoId, { state, url?, reason?, retryAt, attempts }>`；
- 80ms 合并 → `queryThumbnailStates(items)`；
- 有 pending 时 1s 轮询（`document.visibilityState === "hidden"` 时暂停，回可见立即补一次）；
- `failed && retryable` 按 `retryAt` 自动重试；
- 不依赖 `isMainVideoLoading` / `isScanning` / 滚动状态；
- `reportImageError(videoId)`：把该条置回 `absent` 并重新 query（处理清缓存/文件被换）。

改造 `src/useVideoThumbnail.ts`：

```ts
export function useVideoThumbnail(video: Pick<VideoItem,"id"|"mediaRootId"|"relativePath"|"size"|"lastModified"> | null) {
  useEffect(() => video ? thumbnailScheduler.demand(video) : undefined, [video?.id]);
  return useSyncExternalStore(...);   // { status, url, reason }
}
```

把三个直接读 store 的地方改成走这个 hook：

- `src/PlaylistItemCard.tsx:103-112`
- `src/VideoSearchResultItem.tsx:33-42`
- `src/HomeVideoCards.tsx:16`（已经是 hook，只改签名）

删除：

- `src/App.tsx` 的 `thumbnailQueueVideoIds` / `thumbnailQueueVideoIdsKey` / `variant` 选择；
- `src/useThumbnailQueueController.ts`；
- `src/playerUiState.ts` 的 `createThumbnailQueueVideoIds`（连同测试）；
- `App.tsx` 的 `actorThumbnailVideoIds` 上报链路；
- `playlistThumbnailStore` 的"全局单例 + App 手动 clear"，改成调度器内部按库隔离。

保留：`thumbnailQueuePlan.ts` 的失败汇总/文案（给后台任务卡片用），数据源改为调度器。

> 这一条做完，截图里的 10 条会在挂载后立即进入队列；6 条直接命中已有文件，
> 其余按服务端能力生成。并且以后任何新加 `HomeCardThumbnail` 的界面都自动生效。

### 4.2 卡片状态与出口（P0）

`HomeCardThumbnail` / `PlaylistItemCard` / `VideoSearchResultItem`：

| 状态 | 渲染 |
| --- | --- |
| `ready` | `<img src>`（HTTP URL，`loading="lazy"`，不再用 blob） |
| `absent/queued/rendering` | 编号占位 + 细进度条/微光；超过 2s 仍 pending 才显示"正在生成" |
| `failed(retryable)` | 编号占位 + 右上角重试图标（title=原因），点击只重试本张 |
| `failed(terminal)` | 编号占位 + 警告图标（title=原因），不提供无效重试 |

- `onError` 不再直接 `setFailed`：先调用 `reportImageError`（一次自动修复），
  仍失败才进入 `failed`。
- 失败原因最多取第一行、120 字（复用 `summarizeThumbnailErrorMessage`）。
- 后台任务卡片那一行继续只在"有不可自动恢复的失败"时出现，按钮为「重试失败项」。

### 4.3 服务端：批量状态 + 队列（P1）

`POST /api/player-data/thumbnails/query`

```jsonc
// 请求
{ "items": [
  { "videoId": "root|path|size|mtime", "rootId": "root", "relativePath": "path", "size": 1, "lastModified": 2 }
] }
// 响应
{ "items": [
  { "videoId": "...", "key": "v5.abc", "state": "ready", "url": "/api/player-data/thumbnails/v5.abc" },
  { "videoId": "...", "key": "v5.def", "state": "queued", "position": 3 },
  { "videoId": "...", "key": "v5.ghi", "state": "failed", "reason": "ffmpeg 无法解码…", "retryable": false }
], "summary": { "total": 10, "ready": 6, "pending": 4, "failed": 0 } }
```

- 已存在文件 → `ready`（顺带把旧版本 key 迁移成新 key：`rename`，失败则直接返回旧 URL）；
- 不存在 → 入队，返回 `queued`；
- 队列内去重；同一 key 只跑一个 ffmpeg；
- 批量有上限（如 200 条/请求），避免一次把整库塞进队列；
- 队列状态放内存即可：客户端会重新 query，重启后自动重新入队；
  若要做"关浏览器也继续"，再加 sqlite 表（P2）。

`POST /api/player-data/thumbnails/retry`：`{ keys: [...] }` → 清 `failed` 与 `attempts`，重新入队。

`GET /api/player-data/thumbnails/diagnostics`（仅回环）：

```jsonc
{ "cacheRoot": "...", "ffmpeg": "8.0", "queue": { "queued": 0, "rendering": 1, "failed": 3 },
  "recentFailures": [{ "key": "...", "name": "...", "reason": "...", "attempts": 3 }] }
```

缓存状态弹窗的 `thumbnails` 项增加：`queued / rendering / failed` 计数与"最近失败"入口。
这样"为什么这张没有"不用再靠猜。

### 4.4 服务端生产参数（P0/P1）

- **尺寸取偶数**：播放列表改 `320×180`（或统一 `480×270`），彻底删掉 `format=yuv444p` 这个补丁路径；
  修改即 bump `playlistThumbnailCacheVersion`。
- **单帧快 seek**：`-ss <10% 或 10s> -frames:v 1`，去掉 `thumbnail=60`（4K 下省 1–2 个数量级）；
  `resume` 保持精确 `seekTime`。
- **一个视频只保留两种图**：`standard`（列表/卡片，480×270）与 `resume`（960×540 断点帧）。
  取消 `playlist` 变体，列表与首页共用同一张，命中率翻倍、状态不再分叉。
- **服务端主生产，浏览器兜底受控**：有 `localPath` 的库先走 ffmpeg；
  只有 `decode-failed` / `timeout` 才允许浏览器 canvas 再试一次，且无论成败都把服务端失败记进诊断计数；
  纯浏览器目录（`no-local-path`）直接用 canvas，生成后 PUT 回同一 key。
- **运行时所有权**：队列挂在 `globalThis`，`describeDevRuntimeWork` 上报 `thumbnailJobs`；
  热加载时终止子进程、把在跑的 job 放回 queued，新运行时继续。客户端不会被判失败。

### 4.5 缓存一致性

- key 加入 `rendererVersion`（与滤镜参数同源，放 `shared/thumbnailContract.mjs`），
  客户端与服务端 import 同一份，避免"改了参数忘了 bump 版本"。
- 清空"缩略图"缓存时：
  - 服务端删目录 + `clear()` 内存 + 清队列记录；
  - 响应带 `revision`；
  - 客户端收到后 `thumbnailScheduler.reset()`（清 store + 清 ready 持久化）。
- 源文件替换（size/mtime 变）→ videoId 变 → key 变 → 自动新图，不会串旧图。

### 4.6 ready 持久化（P2，改善首屏）

`localStorage["thumbnail-ready.v1"]`：`{ [videoId]: { key, at } }`，上限 3000 条。
刷新后先按 key 直接渲染 `<img>`，再异步 query 校正；`onError` 时删条目并重新 query。
这样"刷新后先看到一排编号再逐张冒出来"的观感消失，也不需要再为每张图 fetch 成 blob。

---

## 5. 分阶段实施

### P0：止血 + 修截图（约 0.5–1 天）

| # | 动作 | 文件 |
| --- | --- | --- |
| 1 | 让 13:00 的 ffmpeg 修复真正上线（热加载/重启），用真实文件跑一次 POST 验证 200 | 运行时 |
| 2 | 新增 demand 注册表 + 调度器；`useVideoThumbnail` 接 `VideoItem` | `src/thumbnailDemand.ts`、`src/thumbnailScheduler.ts`、`src/useVideoThumbnail.ts` |
| 3 | 三个直接读 store 的组件改走 hook | `PlaylistItemCard.tsx`、`VideoSearchResultItem.tsx`、`HomeVideoCards.tsx` |
| 4 | 删除手工需求清单/控制器/Actors 上报 | `App.tsx`、`useThumbnailQueueController.ts`、`playerUiState.ts` |
| 5 | 失败不再终态：`img onError` 自动修复一次；卡片重试；可重试失败退避 | 卡片 + 调度器 |
| 6 | 播放列表尺寸改偶数并 bump 版本 | `playerConstants.ts`、`videoThumbnailService.mjs` |

验收：
- 打开截图那一屏（冷会话），6 张已有缓存的文件**立即**出图；其余在服务端能力内逐张出图；
- 任意新加一个 `HomeCardThumbnail` 的界面，不改 App 也能出图；
- 清空缩略图缓存后不刷新页面，列表自动重建；
- 断网时显示"等待网络"，恢复后自动继续，不写失败。

### P1：服务端状态与队列（约 1–1.5 天）

- `query` / `retry` / `diagnostics` 三个接口；
- 服务端队列（去重、并发、超时、退避、`describeDevRuntimeWork`）；
- 单帧快 seek；统一 `standard` 变体；
- 客户端去掉 `findCachedThumbnailUrl` 的 blob 路径，直接用 URL；
- 浏览器 canvas 从"静默兜底"改为"受控兜底 + 服务端失败留痕"（不再用它掩盖故障）。

验收：
- 10 条冷列表 ≤ 3s 出第一张，≤ 15s 全部出图（1080p H.264，机械盘）；
- VC-1/WMV3/MPEG-4 要么出图，要么卡片上能读到明确原因；
- 滚动、翻页、主视频加载、扫描不再打断已入队任务；
- 热加载/服务端重启后任务自动续跑，不出现"失败"；
- 同一张缩略图并发请求只跑一次 ffmpeg。

### P2：诊断、持久化与全库补齐（约 1 天）

- ready 持久化；
- 缓存状态弹窗展示队列计数与最近失败；
- （可选）「补齐全库缩略图」后台任务：分页扫描、进度、暂停/继续/取消，
  空闲时低优先级跑，跑完一次后任意页首屏零生成；
- 旧 key 迁移与清理；
- 全量测试 + 文档 + AGENTS 规则。

---

## 6. 验收标准（可直接照做）

1. **覆盖率**：截图那一屏 10 条全部有图或明确原因，0 条无声空白。
2. **已有缓存即时命中**：6 条 7–9 月的旧文件在挂载后首帧显示，不发第二次生成请求。
3. **新表面自动生效**：临时在任意组件里加一个 `HomeCardThumbnail`，不修改 App，能出图。
4. **不粘死**：把 `thumbnails` 目录改名后再点重试 → 显示失败原因；改回后重试 → 恢复。
5. **可观测**：诊断接口能列出最近失败与队列计数；缓存弹窗能看到 queued/rendering/failed。
6. **不撒谎**：进度分母只算当前真正缺图的项；`ready` 只算文件确实可读的项。
7. **不打架**：播放 4K 时列表仍能逐张出图；不做 8 路浏览器解码。
8. **可回归**：纯逻辑单测覆盖 demand 引用计数、状态机、退避、批量合并、key 版本。

---

## 7. 风险与取舍

| 取舍 | 说明 |
| --- | --- |
| 浏览器 canvas 兜底的定位 | 保留它覆盖 ffmpeg 个别解不了的文件，但成功也要记录服务端失败；诊断接口把"服务端失败、浏览器成功"单列出来，避免同类故障再潜伏三个月。 |
| 播放列表尺寸变大 | 320×180/480×270 比 240×135 大 1.5–4 倍，但命中后是 HTTP 缓存，且删掉了 blob 复制与二次 fetch；总体流量下降。 |
| 单帧 vs `thumbnail=60` | 代表性略降（可能取到转场），换 4K 下 10 倍以上吞吐。可对 standard 保留多帧采样、对列表用单帧。 |
| 服务端队列常驻内存 | 重启丢队列，但客户端会重新 query 入队；不引入 sqlite 迁移成本。需要"关浏览器继续跑"时再加表。 |
| 登记式需求 | 渲染即请求，隐藏但已渲染的大列表（如 50 条弹窗）会一次性入队；用批上限 + 懒加载 + 低优先级控制。 |

---

## 8. 不做的事

- 不再往 App 里补第 N 份"哪些视频要缩略图"的清单；
- 不再用"把所有缩略图常驻内存"当正确性方案（它只改读路径，不解决谁被请求、失败终态、生产故障）；
- 不在前端按扩展名猜"能不能生成"；
- 不把缩略图塞进马赛克/剪辑那条重任务队列（会被几小时的任务挡住）；
- 不让 `<img>` 的 `onError` 直接写终态失败。

---

## 附：最小止血备选（不推荐，仅当今天必须只改一行）

在 `src/App.tsx:3060` 的 `createThumbnailQueueVideoIds` 入参里补上
`specialInsightRankingVideos`（当前 tab 的数组）和探索页的 `recentlyAddedState.cards`，
再把 `ExploreActionListDialog` 的 entries 加进去。
这能让截图这一屏恢复，但下一轮新增界面仍会复发；上面的登记式改造才是根治。
