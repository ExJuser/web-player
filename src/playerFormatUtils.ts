import type { HomeVideoCard } from "./playerTypes";
import type { WatchActivityMetric } from "./watchActivityInsights";

export function formatTime(seconds: number) {
  if (!Number.isFinite(seconds)) return "00:00";
  const value = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(value / 3600);
  const minutes = Math.floor((value % 3600) / 60);
  const secs = value % 60;
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${String(minutes).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

/**
 * 固定 `H:MM:SS` 的计时读数，供**并排比较**的两个时长使用（挂机信息轨的"本轮剩余 / 已挂"）。
 * `formatTime` 会按数值大小省略小时段，"1:50:03" 与 "00:00" 并排时形状不一致、容易被读成两套单位；
 * 单个值展示（播放列表时长、影片卡片）仍然用 `formatTime`，不要全局替换。
 */
export function formatClock(seconds: number) {
  const value = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  const hours = Math.floor(value / 3600);
  const minutes = Math.floor((value % 3600) / 60);
  const secs = value % 60;
  return `${hours}:${String(minutes).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function formatFileSize(bytes: number) {
  if (!Number.isFinite(bytes) || bytes < 0) return "未知大小";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  const digits = value >= 10 || unitIndex === 0 ? 0 : 1;
  return `${value.toFixed(digits)} ${units[unitIndex]}`;
}

const modifiedTimeFormatter = new Intl.DateTimeFormat(undefined, {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
});

export function formatModifiedTime(value: number) {
  if (!Number.isFinite(value) || value <= 0) return "未知时间";
  return modifiedTimeFormatter.format(value);
}

export function formatRelativeTime(value: number) {
  if (!Number.isFinite(value) || value <= 0) return "刚刚";
  const diffSeconds = Math.max(0, Math.floor((Date.now() - value) / 1000));
  if (diffSeconds < 60) return "刚刚";
  const diffMinutes = Math.floor(diffSeconds / 60);
  if (diffMinutes < 60) return `${diffMinutes} 分钟前`;
  const diffHours = Math.floor(diffMinutes / 60);
  if (diffHours < 24) return `${diffHours} 小时前`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 7) return `${diffDays} 天前`;
  return formatModifiedTime(value);
}

export function formatCumulativeDuration(seconds: number) {
  if (!Number.isFinite(seconds) || seconds <= 0) return "0 分钟";
  const value = Math.floor(seconds);
  const hours = Math.floor(value / 3600);
  const minutes = Math.floor((value % 3600) / 60);
  if (hours > 0) return minutes > 0 ? `${hours}小时${minutes}分` : `${hours}小时`;
  return `${Math.max(1, minutes)} 分钟`;
}

export function formatWatchActivityMetric(value: number, metric: WatchActivityMetric) {
  if (metric === "watched") return formatCumulativeDuration(value);
  return `${Math.round(value)} 次`;
}

export function formatResolution(width?: number, height?: number) {
  if (!width || !height) return "读取中";
  return `${width} x ${height}`;
}

export function formatHomeProgressLabel(card: HomeVideoCard) {
  if (card.progress?.completed) return "已看完";
  if (!card.progress) return "未开始";
  const total = card.progress.duration || card.video.duration || 0;
  return `${formatTime(card.progress.currentTime)} / ${formatTime(total)}`;
}

export function formatHomeMeta(card: HomeVideoCard) {
  const prefix = card.mediaRootLabel ? `${card.mediaRootLabel} · ` : "";
  if (card.progress?.updatedAt) return `${prefix}${formatHomeProgressLabel(card)} · ${formatRelativeTime(card.progress.updatedAt)}`;
  if (card.video.duration) return `${prefix}未开始 · ${formatTime(card.video.duration)}`;
  return `${prefix}未开始`;
}
