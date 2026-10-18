/**
 * 缩略图调度的纯判定：重试退避、是否可以再试、错误是否值得自动重试。
 *
 * 这些口径以前散在 useThumbnailQueueController 的 effect 里（失败即终态、没有退避、
 * 视图一变就 abort），没法单独测。集中在这里之后，调度器只做搬运。
 */

/** 自动重试上限：超过后把原因留给卡片，等用户手动重试。 */
export const thumbnailMaxAttempts = 3;

/** 第 1/2/3 次失败后的等待时间；之后的等待沿用最后一档。 */
const retryDelays = [2000, 8000, 30000];

export function resolveThumbnailRetryDelay(attempt: number) {
  const index = Math.max(1, Math.floor(attempt)) - 1;
  return retryDelays[Math.min(index, retryDelays.length - 1)];
}

export type ThumbnailJobState = {
  status?: string;
  attempts: number;
  retryAt: number;
  inFlight?: boolean;
};

/**
 * 这个影片现在该不该跑一次缩略图任务。
 *
 * - `ready` 不用再跑；
 * - `failed` 是终态（自动重试已用尽或明确不可重试），只接受手动重试；
 * - 退避时间没到不跑；
 * - 同一影片已有在跑的任务不重复跑。
 */
export function isThumbnailJobDue(state: ThumbnailJobState, now: number) {
  if (state.inFlight) return false;
  if (state.status === "ready") return false;
  if (state.status === "failed") return false;
  if (state.attempts >= thumbnailMaxAttempts) return false;
  return state.retryAt <= now;
}

/**
 * 明确不值得自动重试的错误：源文件/媒体库/ffmpeg 这类环境问题，重试只是刷屏。
 * 超时、网络抖动、服务端重启都不在此列（它们会走退避）。
 */
export function isTerminalThumbnailError(message: string) {
  return /源文件不存在|文件不存在|Unknown media root|未检测到 ffmpeg|需要先配置本机路径|媒体库尚未就绪|no such file|ENOENT/iu.test(
    String(message ?? ""),
  );
}

/** 多张任务里最早该重试的时间；没有就返回 null。 */
export function nextThumbnailRetryAt(entries: Iterable<{ retryAt: number }>, now: number) {
  let next = Number.POSITIVE_INFINITY;
  for (const entry of entries) {
    if (!Number.isFinite(entry.retryAt)) continue;
    if (entry.retryAt <= now) continue;
    if (entry.retryAt < next) next = entry.retryAt;
  }
  return Number.isFinite(next) ? next : null;
}
