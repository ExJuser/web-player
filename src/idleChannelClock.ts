/**
 * 挂机计时与看门狗的纯计算部分。两个口径都是踩过坑才定下来的：
 *
 * - "已挂"是**墙钟时长**（从进入挂机频道起算），不是"累加播放秒数"。
 *   累加式计时挂在播放推进上：定时器被后台节流、片源还在缓冲、或视频元素停在片段起点时，
 *   它都会少记甚至一直停在 0，而且是永久少记、不会补回来——挂机恰恰是"人不在"的场景。
 * - 看门狗判定"位置有没有动"要和**上一次观察到的位置**比，不能和"片段起点"比：
 *   `startTime` 可能远大于视频元素当时报告的 `currentTime`（还在定位/缓冲），
 *   那样计时和看门狗会一起失灵。
 */

/** 已挂时长：墙钟差值，非法或倒退按 0 处理。 */
export function idleElapsedSeconds(startedAt: number, now: number) {
  if (!Number.isFinite(startedAt) || !Number.isFinite(now)) return 0;
  return Math.max(0, (now - startedAt) / 1000);
}

/** 播放位置相对上一次观察是否发生了变化；首次观察（observed 为 null）视为"动了"，让看门狗从这一刻起重新计时。 */
export function idlePositionMoved(observed: number | null, current: number) {
  if (!Number.isFinite(current)) return false;
  return observed === null || !Number.isFinite(observed) || Math.abs(current - observed) > 0.05;
}
