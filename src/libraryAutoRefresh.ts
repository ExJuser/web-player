/**
 * 回到页面时要不要自动重扫媒体库。
 *
 * 刮削与整理现在归 Amane：库里开启 `automation=scrape` + `auto_organize` 后，新影片会被自动
 * 刮削并按模板改名/移动。移动会换掉相对路径，也就换掉影片 id —— 只在重扫时由
 * `migrateMovedVideoData` 按“番号 + 大小”把进度、标签、评分接回新 id。不重扫的话，
 * 列表里留着旧路径，点开会报文件不存在，进度也接不上。
 *
 * 重扫按“回到页面且距上次成功扫描超过阈值”触发，不做常驻定时轮询：一次扫描要遍历所有
 * 媒体根，用户不回到页面时扫出来也没人看。阈值只是把连续切窗的抖动挡掉。
 */
export const defaultLibraryAutoRefreshIntervalMs = 10 * 60 * 1000;

export function shouldAutoRefreshLibrary({
  lastRefreshAt,
  now,
  isScanning,
  intervalMs = defaultLibraryAutoRefreshIntervalMs,
}: {
  /** 上一次成功扫描完成的时间戳；0 表示这次会话还没扫过。 */
  lastRefreshAt: number;
  now: number;
  isScanning: boolean;
  intervalMs?: number;
}): boolean {
  if (isScanning) return false;
  if (!Number.isFinite(lastRefreshAt) || lastRefreshAt <= 0) return true;
  if (!Number.isFinite(now)) return false;
  // 系统时间回拨时按“该重扫”处理：宁可多扫一次，也不要因为负差值一直不扫。
  if (now < lastRefreshAt) return true;
  return now - lastRefreshAt >= intervalMs;
}
