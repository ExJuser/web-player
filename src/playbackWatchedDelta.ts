const fallbackMaxDeltaSeconds = 10;
const seekToleranceRatio = 1.8;
const seekToleranceSeconds = 3;

/**
 * 判断两次播放进度采样之间的差值，能不能记成"真的看了这么久"。
 *
 * 旧实现只允许 10 秒以内的差值，结果是：
 * - 2.5 倍速以上每 5 秒采样一次，差值就超过 10 秒，整段观看被丢弃；
 * - 后台标签页的定时器被节流到 1 分钟一次，差值同样超过 10 秒；
 * - 只有 1~2 倍速的前台播放能被稳定记录。
 *
 * 现在用墙钟时间和当前倍速估算"这段时间最多能播多少内容"：播放器正常推进时放行，
 * 拖动进度造成的跳变仍然会被拒绝。拿不到墙钟时间时退回旧的 10 秒口径。
 */
export function resolvePlaybackWatchedDelta(input: {
  previousTime: number;
  nextTime: number;
  previousWallTime: number | null;
  wallTime: number;
  playbackRate?: number;
}): number | null {
  const { previousTime, nextTime, previousWallTime, wallTime } = input;
  if (!Number.isFinite(previousTime) || !Number.isFinite(nextTime)) return null;

  const delta = nextTime - previousTime;
  if (!(delta > 0)) return null;

  const rate = Number.isFinite(input.playbackRate) && (input.playbackRate ?? 0) > 0
    ? (input.playbackRate as number)
    : 1;
  if (previousWallTime === null || !Number.isFinite(previousWallTime)) {
    return delta <= fallbackMaxDeltaSeconds ? delta : null;
  }

  const wallDeltaSeconds = (wallTime - previousWallTime) / 1000;
  if (!(wallDeltaSeconds >= 0)) {
    return delta <= fallbackMaxDeltaSeconds ? delta : null;
  }

  const expectedContentDelta = wallDeltaSeconds * rate;
  const maxDelta = Math.max(
    fallbackMaxDeltaSeconds,
    expectedContentDelta * seekToleranceRatio + seekToleranceSeconds,
  );
  return delta <= maxDelta ? delta : null;
}
