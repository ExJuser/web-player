import type { PlaybackProgress, ProgressStore, VideoItem, VideoStats, VideoStatsStore, VideoTagStore } from "./playerTypes";
import { createVideoStatsKey } from "./playerUiState";
import { normalizeTagKey } from "./tagUtils";
import { normalizeDirectorKey } from "./videoStudioDirector";

export type SpecialInsightTab = "played" | "count" | "emission" | "active";

export type SpecialModeVideoInsight = {
  video: VideoItem;
  stats: VideoStats;
  tags: string[];
  progress?: PlaybackProgress;
  playIntensity: number | null;
  activeAt: number;
};

export type SpecialModeTagInsight = {
  key: string;
  tag: string;
  videoCount: number;
  videoIds: string[];
  totalPlayedSeconds: number;
  emissionCount: number;
};

/** 导演维度的排行记录：口径与演员一致，但没有档案实体，所以只有归一化 key 与展示名。 */
export type SpecialModeDirectorInsight = {
  key: string;
  name: string;
  videoCount: number;
  videoIds: string[];
  totalPlayedSeconds: number;
  playCount: number;
  emissionCount: number;
  /** 这些影片里最近一次活动的绝对时间（用了 `stats.updatedAt` 与最近发射取大）。 */
  lastActiveAt: number;
};

export type SpecialModeInsights = {
  summary: {
    totalVideos: number;
    taggedVideos: number;
    tagCoverage: number;
    totalPlayedSeconds: number;
    playCount: number;
    emissionCount: number;
    lastEmissionAt: number | null;
  };
  videosByPlayedDuration: SpecialModeVideoInsight[];
  videosByPlayCount: SpecialModeVideoInsight[];
  videosByEmissionCount: SpecialModeVideoInsight[];
  videosByRecentActivity: SpecialModeVideoInsight[];
  tagsByVideoCount: SpecialModeTagInsight[];
  tagsByPlayedDuration: SpecialModeTagInsight[];
  tagsByEmissionCount: SpecialModeTagInsight[];
  /** 导演聚合：不预先按指标排序，卡片里像演员维度那样按当前指标现排。 */
  directorInsights: SpecialModeDirectorInsight[];
};

const emptyStats: VideoStats = {
  totalPlayedSeconds: 0,
  playCount: 0,
  durationSeconds: 0,
  emissionCount: 0,
  updatedAt: 0,
};

const defaultInsightLimit = 10;

function compareVideoFallback(a: SpecialModeVideoInsight, b: SpecialModeVideoInsight) {
  return (
    a.video.relativePath.localeCompare(b.video.relativePath, "zh-Hans-CN", { numeric: true }) ||
    a.video.name.localeCompare(b.video.name, "zh-Hans-CN", { numeric: true })
  );
}

function compareTagFallback(a: SpecialModeTagInsight, b: SpecialModeTagInsight) {
  return a.tag.localeCompare(b.tag, "zh-Hans-CN", { numeric: true });
}

function topVideos(
  insights: SpecialModeVideoInsight[],
  value: (insight: SpecialModeVideoInsight) => number,
  limit: number,
) {
  return insights
    .filter((insight) => value(insight) > 0)
    .sort((a, b) => value(b) - value(a) || compareVideoFallback(a, b))
    .slice(0, limit);
}

function topTags(
  insights: SpecialModeTagInsight[],
  value: (insight: SpecialModeTagInsight) => number,
  limit: number,
) {
  return insights
    .filter((insight) => value(insight) > 0)
    .sort((a, b) => value(b) - value(a) || compareTagFallback(a, b))
    .slice(0, limit);
}

export function buildSpecialModeInsights(
  videos: VideoItem[],
  videoStats: VideoStatsStore,
  videoTags: VideoTagStore,
  progressStore: ProgressStore,
  options?: {
    videoLimit?: number;
    tagLimit?: number;
    /** 导演聚合的输入；不传时导演维度为空列表（旧的调用点与测试不必改）。 */
    directorsByVideoId?: Readonly<Record<string, string[] | undefined>>;
  },
): SpecialModeInsights {
  const videoLimit = options?.videoLimit ?? defaultInsightLimit;
  const tagLimit = options?.tagLimit ?? defaultInsightLimit;
  const directorsByVideoId = options?.directorsByVideoId ?? {};
  const tagStatsByKey = new Map<string, SpecialModeTagInsight>();
  const directorStatsByKey = new Map<string, SpecialModeDirectorInsight>();
  let taggedVideos = 0;
  let totalPlayedSeconds = 0;
  let playCount = 0;
  let emissionCount = 0;
  let lastEmissionAt: number | null = null;
  const videoInsights = videos.map((video) => {
    const stats = videoStats[createVideoStatsKey(video)] ?? emptyStats;
    const tags = videoTags[video.id] ?? [];
    const durationSeconds = stats.durationSeconds || video.duration || 0;
    const playIntensity = durationSeconds > 0 && stats.totalPlayedSeconds > 0
      ? stats.totalPlayedSeconds / durationSeconds
      : null;
    const progress = progressStore[video.id];
    const activeAt = Math.max(stats.updatedAt || 0, stats.lastEmissionAt || 0, progress?.updatedAt ?? 0);
    const insight: SpecialModeVideoInsight = {
      video,
      stats,
      tags,
      progress,
      playIntensity,
      activeAt,
    };

    const seenTagKeys = new Set<string>();
    tags.forEach((tag) => {
      const key = normalizeTagKey(tag);
      if (!key || seenTagKeys.has(key)) return;
      seenTagKeys.add(key);
      const existing = tagStatsByKey.get(key);
      if (existing) {
        existing.videoCount += 1;
        existing.videoIds.push(video.id);
        existing.totalPlayedSeconds += stats.totalPlayedSeconds;
        existing.emissionCount += stats.emissionCount;
        return;
      }
      tagStatsByKey.set(key, {
        key,
        tag,
        videoCount: 1,
        videoIds: [video.id],
        totalPlayedSeconds: stats.totalPlayedSeconds,
        emissionCount: stats.emissionCount,
      });
    });

    if (seenTagKeys.size) taggedVideos += 1;
    totalPlayedSeconds += stats.totalPlayedSeconds;
    playCount += stats.playCount;
    emissionCount += stats.emissionCount;
    if (stats.lastEmissionAt && stats.lastEmissionAt > (lastEmissionAt ?? 0)) lastEmissionAt = stats.lastEmissionAt;

    // 导演聚合：同一部片里同一个导演只算一次，别名按归一化 key 合并（与片库筛选同一口径）。
    const seenDirectorKeys = new Set<string>();
    const directorActiveAt = Math.max(stats.updatedAt || 0, stats.lastEmissionAt || 0, progress?.updatedAt ?? 0);
    (directorsByVideoId[video.id] ?? []).forEach((directorName) => {
      const key = normalizeDirectorKey(directorName);
      if (!key || seenDirectorKeys.has(key)) return;
      seenDirectorKeys.add(key);
      const existing = directorStatsByKey.get(key);
      if (existing) {
        existing.videoCount += 1;
        existing.videoIds.push(video.id);
        existing.totalPlayedSeconds += stats.totalPlayedSeconds;
        existing.playCount += stats.playCount;
        existing.emissionCount += stats.emissionCount;
        existing.lastActiveAt = Math.max(existing.lastActiveAt, directorActiveAt);
        // 同一个 key 有多种写法（`肉尊` / `肉尊(にくそん)`）时取更短的那个当展示名。
        if (directorName.length < existing.name.length) existing.name = directorName;
        return;
      }
      directorStatsByKey.set(key, {
        key,
        name: directorName,
        videoCount: 1,
        videoIds: [video.id],
        totalPlayedSeconds: stats.totalPlayedSeconds,
        playCount: stats.playCount,
        emissionCount: stats.emissionCount,
        lastActiveAt: directorActiveAt,
      });
    });

    return insight;
  });
  const tagInsights = Array.from(tagStatsByKey.values());

  return {
    summary: {
      totalVideos: videos.length,
      taggedVideos,
      tagCoverage: videos.length ? taggedVideos / videos.length : 0,
      totalPlayedSeconds,
      playCount,
      emissionCount,
      lastEmissionAt,
    },
    videosByPlayedDuration: topVideos(videoInsights, (insight) => insight.stats.totalPlayedSeconds, videoLimit),
    videosByPlayCount: topVideos(videoInsights, (insight) => insight.stats.playCount, videoLimit),
    videosByEmissionCount: topVideos(videoInsights, (insight) => insight.stats.emissionCount, videoLimit),
    videosByRecentActivity: topVideos(videoInsights, (insight) => insight.activeAt, videoLimit),
    tagsByVideoCount: topTags(tagInsights, (insight) => insight.videoCount, tagLimit),
    tagsByPlayedDuration: topTags(tagInsights, (insight) => insight.totalPlayedSeconds, tagLimit),
    tagsByEmissionCount: topTags(tagInsights, (insight) => insight.emissionCount, tagLimit),
    directorInsights: Array.from(directorStatsByKey.values()),
  };
}
