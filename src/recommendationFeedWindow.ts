import type { RecommendationFeedItem } from "./recommendationFeedClient";

/**
 * 解析条目实际播放窗口。服务端在影片尚未分析且时长未知时给出的兜底
 * （startTime=0、duration=0）会命中这里：等前端拿到真实时长后，把起点挪到
 * 片内 35% 处，避开通常没有有效内容的片头。
 */
export function resolveSegmentWindow(item: RecommendationFeedItem, videoDuration: number) {
  if (
    item.source === "fallback"
    && item.duration <= 0
    && item.startTime === 0
    && Number.isFinite(videoDuration)
    && videoDuration > 0
  ) {
    const span = Math.max(1, item.endTime - item.startTime);
    const start = Math.min(Math.max(videoDuration * 0.35, 0), Math.max(0, videoDuration - 1));
    return { start, end: Math.min(videoDuration, start + span) };
  }
  return { start: item.startTime, end: item.endTime };
}

/**
 * 进度条比例 → 片段窗口内的绝对时间。
 *
 * 刷片进度条的 min/max 是片段窗口（`startTime`–`endTime`）的绝对秒数，所以悬停比例
 * 必须落在窗口内：`start + ratio × (end - start)`。早先直接乘整片时长
 * （`ratio × video.duration`），落在片尾的片段会因为该值小于 `startTime` 而被夹到 0，
 * 悬停缩略图就固定贴在舞台最左侧；取到的帧也不是鼠标指的那一帧。
 */
export function segmentTimeFromRatio(item: RecommendationFeedItem, videoDuration: number, ratio: number) {
  const window = resolveSegmentWindow(item, videoDuration);
  const span = Math.max(0.1, window.end - window.start);
  const clamped = Number.isFinite(ratio) ? Math.min(1, Math.max(0, ratio)) : 0;
  return window.start + clamped * span;
}

/**
 * "看原片"的定位点。默认从片段开始前 10 秒进入，保留上下文；
 * 但如果用户已经看到片段中段，就从当前进度往前 3 秒续看——否则一点"看原片"就要把刚看过的整段再重看一遍，
 * 而且这条跳转会被当作初始播放位置，覆盖掉这部影片已保存的进度。
 */
export function originalEntryTime(item: RecommendationFeedItem, isActive: boolean, currentTime: number): number {
  if (!isActive || !Number.isFinite(currentTime) || currentTime <= item.startTime + 7) {
    return Math.max(0, item.startTime - 10);
  }
  return Math.max(0, currentTime - 3);
}

/** 片段时长预期文案：让用户一眼知道这段很快能刷完。 */
export function segmentDurationLabel(startTime: number, endTime: number): string {
  const seconds = Math.max(0, Math.round(endTime - startTime));
  if (seconds >= 60) {
    const minutes = Math.floor(seconds / 60);
    const rest = seconds % 60;
    return rest > 0 ? `约 ${minutes} 分 ${rest} 秒` : `约 ${minutes} 分钟`;
  }
  return `约 ${seconds} 秒`;
}

/** 消费状态徽标文案：没看过 / 看到中途（带百分比）/ 已看完。 */
export function viewStateLabel(item: RecommendationFeedItem): string {
  if (item.viewState === "completed") return "已看完";
  if (item.viewState === "partial") {
    const currentTime = item.progressCurrentTime;
    const duration = item.progressDuration;
    if (typeof currentTime === "number" && typeof duration === "number" && duration > 0) {
      const percent = Math.max(0, Math.min(100, Math.round((currentTime / duration) * 100)));
      return `看到 ${percent}%`;
    }
    return "看到中途";
  }
  return "未观看";
}

/** 个人信号来源（行为回看 / 人工高能片段）的推荐理由需要视觉置顶。 */
export function isPersonalReason(item: RecommendationFeedItem, reasonIndex: number): boolean {
  return reasonIndex === 0 && (item.source === "behavior" || item.source === "manual");
}
