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

- 后台分析按片长在全片范围内均匀取 8~12 个候选窗口打分，选出最多 5 个互不重叠、彼此至少相隔片长 1/6 的片段存入该影片的片段池。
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

## 查询分析状态

`GET /api/recommendations/status`

返回已缓存分析数、排队数、当前是否正在分析，以及 `active` 中正在并行处理的影片标题与开始时间。客户端不需要轮询该接口才能播放推荐流。
