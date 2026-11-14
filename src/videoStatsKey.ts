/**
 * 播放统计的身份键：`归一化文件名|大小|修改时间`。
 *
 * 统计（累计播放时长、播放次数、曝光次数）不挂在 `video.id` 上，而是挂在这份文件身份上：
 * 同一个文件被改名/移动后 `video.id` 会变，但这次观看产生的统计还应该跟着它走。
 * 键的生成只有这一份；迁移时（`playerLibraryUtils` 的 `migrateMovedVideoData` /
 * `migrateVideoDataById`）也用这个函数算新旧键，两边各写一份就会对不上。
 */
export type VideoForStatsKey = {
  id?: string;
  name?: string;
  size?: number;
  lastModified?: number;
};

export function createVideoStatsKey(video: VideoForStatsKey) {
  const normalizedName = (video.name ?? "").trim().normalize("NFKC").toLowerCase();
  const size = Number.isFinite(video.size) ? Math.max(0, Math.floor(video.size ?? 0)) : 0;
  const lastModified = Number.isFinite(video.lastModified) ? Math.max(0, Math.round(video.lastModified ?? 0)) : 0;
  return `${normalizedName}|${size}|${lastModified}`;
}
