# 推荐流 API

推荐流复用现有局域网服务与媒体 URL。客户端播放 `playbackUrl`，并在 `startTime` 定位；到达 `endTime` 后自动切换下一条。

## 获取推荐

`GET /api/recommendations/feed?mode=anime&limit=8&cursor=0`

- `mode`: `anime` 或 `special`，与 Web 端当前媒体模式一致。
- `limit`: 1–20，默认 8。
- `cursor`: 上一响应的 `nextCursor`；为 `null` 时没有更多内容。

响应中的 `items` 包含：

- `id`、`videoId`、`title`、`relativePath`
- `playbackUrl`、`thumbnailUrl`
- `startTime`、`endTime`、`duration`
- `source`: `manual`、`signals`、`behavior` 或 `fallback`
- `reasons`、`tags`、`rating`、`liked`
- `segmentCount`、`segmentIndex`：这部影片的可用片段总数与本次轮换到的序号（从 0 开始）

`analysis.queued` 表示后台仍在升级分析的影片数。`fallback` 条目可以立即播放，后续请求可能获得基于画面、声音和字幕信号生成的 `signals` 片段。

## 片段选择与去重

- 后台分析按片长在全片范围内均匀取候选窗口打分，选出最多 5 个互不重叠、彼此至少相隔片长 1/6 的片段存入该影片的片段池；候选数按"池能装下多少段"推导（下限 8、上限 12），超长影片不会无谓地铺满上限。
- 每个候选窗口的 ffmpeg 探针只解码窗口前 30 秒（`fps`/`scale` 过滤器在解码之后，窗口越长越贵），被选中的片段本身仍按完整窗口播出。
- `getFeed` 按 `(seed, videoId, 轮次)` 从片段池轮换：同一部影片每多刷一轮换下一段，不同会话从池中不同位置开始。
- 服务端根据该影片 `segmentEvents`（刷片反馈自带 `startTime`）回避最近 30 天播过的窗口，因此同一会话内不会重复同一段；池内全都播过时改选最久没播的那一段。
- 人工/自动高能片段（`videoHighlights`）直接作为片段池来源，`analyzeHighlights` 一次识别出的多段会整批进池。

## 记录反馈

`POST /api/recommendations/feedback`

```json
{
  "videoId": "媒体全局 ID",
  "action": "complete"
}
```

`action` 支持 `like`、`unlike`、`skip`、`complete`、`replay`、`dismiss`。其中 `dismiss` 会从后续推荐中排除整部影片。

`dismiss` 带 `scope: "tags"` 时写入的是**全局**黑名单（`settings.recommendationDismissedTags`），会同时排除所有带这些标签的影片，所以它必须可见、可撤销：

- `GET /api/recommendations/blocks` → `{ tags: string[], videoIds: string[] }`：当前被屏蔽的标签与单片。
- `POST /api/recommendations/restore`：`{ tags?: string[], videoId?: string }` 撤销屏蔽；恢复后会清掉候选快照，影片立即重新进入推荐流。两者都不给时报错。

客户端在生效后立刻弹一条带"撤销"的提示条，刷片页头部另有"已屏蔽 N 个标签"入口可逐个或全部恢复。

## 分析节奏与控制

**打开刷片页只分析当前页**（最多 8 部）：这几部是用户此刻在等结果的，优先级最高。

**全库升级必须显式发起**：按当前媒体模式建立"待升级列表"（从没分析过、分析器版本不符、或已过退避期的影片），队列空了按批（6 部）继续取，并发始终是 2，直到列表取完。

`POST /api/recommendations/analysis`

```json
{ "action": "upgrade", "mode": "anime" }
```

`action` 支持四种：

- `upgrade`：按 `mode` 建立全库升级列表并开始分析；返回里带 `total`（本次待升级影片数）。
- `pause`：中断正在跑的 ffmpeg 探针，内存队列与升级列表原地保留，恢复后从队首继续；中断**不会**记成分析失败。
- `resume`：继续跑。
- `cancel`：丢掉内存队列与升级列表并中断在跑的探针。这些影片之后要重新发起 `upgrade` 才会被分析。

四种操作都返回控制后的最新分析状态，客户端可直接刷新界面而不等轮询。

### 让路规则

- 已有其他 ffmpeg 任务（高能识别、马赛克修复、剪辑拼接）在跑：**所有**刷片分析让路。
- 正在播放：只让**全库升级**让路，当前页/手动重试照常分析，否则刷片页会一直只有兜底片段。
  - "正在播放"只认**显式的播放状态上报**，不认"写过一次进度"：客户端写进度时带
    `PUT /api/player-data/progress/:videoId?playing=1|0`（播放中每 5 秒一次是心跳，暂停/播完/离开播放器
    会显式补一次 `playing=0`），挂机页心跳带 `POST /api/idle/heartbeat?playing=1|0`，
    投屏由服务端按电视实际状态上报。窗口 20 秒，超时自然过期。
  - 暂停、停止播放会立刻清零心跳并**马上叫醒队列**（`handlePlaybackActivity(false)`），
    不再干等一轮 20 秒的让路重试；否则界面会停在"正在播放，全库升级自动让路；停止播放后继续"不动。
- 让路期间状态里给出 `yieldReason`（`playback` / `other-task` / `cast-enhancement`）与 `paused`，界面必须把原因显示出来，不能让用户以为卡住了。

## 查询分析状态

`GET /api/recommendations/status?mode=anime`

返回：

- `analyzed`：**当前分析器版本**已产出片段池的影片数。
- `outdated`：还需要（重新）分析才能拿到片段池的影片数，**包含从未分析过的影片**。
- `failed`：分析失败并处于退避重试中的影片数（1 小时内不重排）。
- `unavailable`：所在目录服务端读不到（浏览器授权目录未绑定本机路径）的影片数。这些影片不会被排进队列——重试多少次都不会成功，必须让用户看到原因，而不是每小时空转一轮。
- `queued`：待处理总数，含内存队列与尚未入队的升级列表。
- `analyzing`、`active`：当前是否在分析，以及并行处理的影片标题与开始时间。
- `paused`：用户手动暂停。
- `yieldReason`：非空表示正在给播放（`playback`）或其他后台任务（`other-task`）让路。
- `upgrade`：正在进行的全库升级 `{ mode, total, done, startedAt }`，没有则为 `null`。

计数以**当前媒体模式的扫描结果**为分母（`mode` 缺省时用最近一次请求的模式），而不是以缓存行为分母：从未分析过的影片没有缓存行，只遍历缓存会把它们漏掉，界面就会显示"待升级 0 部"却明显还有一堆没分析，也就没有入口提示用户可以升级。带失败标记的行优先计入 `failed`（失败路径写的是"待分析行 + 失败标记"）。客户端不需要轮询该接口才能播放推荐流。

## 重试失败项

`POST /api/recommendations/retry-failed` → `{ ok: true, cleared: number }`

清掉 `failed` 项的失败标记并**立刻**重新排队，不必等 1 小时退避，也不必等下一次 `getFeed`。分析暂停中调用时只会入队，恢复后才会跑。

## 分析失败的口径

单个候选窗口的 ffmpeg 探针没拿到任何 `scene_score` 样本（ffmpeg 缺失、解码失败、超时、输出格式不符）时，该窗口**不计分也不进片段池**；如果一部影片所有候选窗口都这样，整部影片按分析失败处理（记 `analysisFailedAt` + 退避重试 + 计入 `failed`）。用户自己的"反复回看"窗口例外，它的价值不依赖本次探针。这样"已完成"才真的意味着拿到了可用片段，而不是拿一堆零分窗口冒充"综合选出来的片段"。

**暂停/取消造成的中断不算失败**：缓存里保留 `analysisPending` 行，恢复后重新排队，否则点一次暂停就会把整批影片记成失败并进入 1 小时退避。
