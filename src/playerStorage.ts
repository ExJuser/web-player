import type {
  ActorProfileStore,
  ActorTagDefinitionStore,
  CachedMediaRootScan,
  FileSystemDirectoryHandle,
  HiddenVideoTag,
  PlaybackHistory,
  PlaybackProgress,
  TagMergeDecisionStore,
  PlayerDataStore,
  PlayerDeferredData,
  PlayerGlobalMetadata,
  PlayerLibraryMetadata,
  PhotoAlbumLibraryRoot,
  PlayerStartupData,
  PersistedDuplicateVideoPair,
  PlayerPersistentSettings,
  PlayerPreferences,
  RecentVideoTag,
  ProgressStore,
  PersistedEmbeddedSubtitle,
  ShortcutAction,
  ShortcutMap,
  SubtitleItem,
  VideoItem,
  VideoActorOverrideStore,
  VideoEditSegment,
  VideoEditSegmentStore,
  VideoHighlightSegment,
  VideoHighlightStore,
  VideoCommentStore,
  VideoRatingStore,
  VideoStatsStore,
  VideoTagStore,
  WatchActivityItem,
  WatchActivityStore
} from "./playerTypes";
import {
  isUnknownActorName,
  maxNfoGenres,
  maxNfoTagLength,
  maxNfoTags,
  normalizeActorKey,
  parseVideoNfoReleaseDate,
} from "./actorNfoCore.mjs";
import { playbackHistoryBucketCount } from "./playbackHistory";
import { isUsableCachedPlayability } from "./mediaPlayabilityCache";
import { maxHiddenVideoTags } from "./tagManager";
import { normalizeTagKey as normalizeVideoTagKey } from "./tagUtils";

export function isPlayerGlobalMetadata(
  metadata: PlayerDataStore["metadata"] | null | undefined,
): metadata is PlayerGlobalMetadata {
  return Boolean(metadata && "mediaRoots" in metadata && Array.isArray(metadata.mediaRoots));
}

import {
  PROGRESS_FILE_NAME,
  RECENT_FOLDER_DB_NAME,
  RECENT_FOLDER_KEY,
  RECENT_FOLDER_STORE_NAME,
  PHOTO_ALBUM_FOLDER_KEY,
  PHOTO_ALBUM_FOLDERS_KEY,
  VIDEO_MEDIA_ROOT_HANDLES_KEY,
  defaultPlayerSettings,
  defaultPlayerPreferences,
  holdRates,
  playbackModeOptions,
  playlistPageSizeOptions,
  playlistSortOptions,
  seekSteps,
  defaultShortcuts,
  playerDataStoreVersion
} from "./playerConstants";
import { fnv1aBase36 } from "../shared/hashUtils.mjs";
import { normalizeActorProfileMetadata } from "../shared/actorProfileMetadata.mjs";
import { createThumbnailCacheId } from "../shared/thumbnailCacheContract.mjs";
import { hashString, sanitizeLibraryName } from "./playerLibraryUtils";
import { createWatchActivityKey, isValidWatchActivityDate } from "./watchActivityInsights";

const LEGACY_THUMBNAIL_STORE_NAME = "thumbnails";
// 6：服务端目录级扫描计数改为「本目录」口径（此前把子目录算进父目录，filteredSmallVideos 虚高数倍）。
// 旧缓存里的数字是错的，必须作废，否则首页继续展示膨胀值。
export const mediaRootScanCacheVersion = 6;

export function createProgress(currentTime: number, duration: number, completed = false): PlaybackProgress | null {
  if (!Number.isFinite(currentTime) || !Number.isFinite(duration)) return null;
  if (!completed && currentTime < 0.5) return null;
  return {
    currentTime,
    duration,
    updatedAt: Date.now(),
    completed,
  };
}

/**
 * 进度写入时的 completed 口径。
 *
 * 只有调用方**显式**传入 true/false 才改变完成状态；暂停、seek、切下一集这类
 * 普通保存没有 completed 参数，必须沿用上一次的值。否则播完写入的 completed=true
 * 会被紧随其后的 `persistCurrentProgress()` 覆盖成 false——进度条还停在片尾，
 * 「看完」却永远不成立，首页/刷片/统计一起失真。
 */
export function resolveProgressCompleted(
  explicitCompleted: boolean | undefined,
  previousCompleted: boolean | undefined,
): boolean {
  return explicitCompleted ?? previousCompleted ?? false;
}


function parsePlaybackHistory(source: unknown): PlaybackHistory | undefined {
  if (!source || typeof source !== "object" || Array.isArray(source)) return undefined;
  const history = source as Partial<PlaybackHistory>;
  if (!Number.isFinite(history.duration) || !Number.isFinite(history.updatedAt) || !Array.isArray(history.buckets)) return undefined;
  const duration = history.duration;
  const updatedAt = history.updatedAt;
  if (typeof duration !== "number" || duration <= 0 || typeof updatedAt !== "number") return undefined;
  const buckets = history.buckets.map((value) => Number(value));
  if (buckets.length !== playbackHistoryBucketCount || buckets.some((value) => !Number.isFinite(value) || value < 0)) return undefined;
  return { duration, buckets, updatedAt };
}

export function parseProgressItems(source: unknown): ProgressStore {
  if (!source || typeof source !== "object" || Array.isArray(source)) return {};

  const store: ProgressStore = {};
  for (const [key, value] of Object.entries(source)) {
    if (!value || typeof value !== "object") continue;
    const progress = value as PlaybackProgress;
    if (
      Number.isFinite(progress.currentTime) &&
      Number.isFinite(progress.duration) &&
      Number.isFinite(progress.updatedAt) &&
      typeof progress.completed === "boolean"
    ) {
      if (!progress.completed && progress.currentTime < 0.5) continue;
      const history = parsePlaybackHistory(progress.history);
      store[key] = {
        currentTime: progress.currentTime,
        duration: progress.duration,
        updatedAt: progress.updatedAt,
        completed: progress.completed,
        ...(history ? { history } : {}),
      };
    }
  }
  return store;
}

export function parseVideoTags(source: unknown): VideoTagStore {
  if (!source || typeof source !== "object" || Array.isArray(source)) return {};

  const store: VideoTagStore = {};
  for (const [videoId, value] of Object.entries(source)) {
    if (!Array.isArray(value)) continue;
    const tags = value
      .filter((tag): tag is string => typeof tag === "string")
      .map((tag) => tag.trim())
      .filter(Boolean);
    if (tags.length) store[videoId] = tags;
  }
  return store;
}

export function parseActorProfiles(source: unknown): ActorProfileStore {
  if (!source || typeof source !== "object" || Array.isArray(source)) return {};
  const profiles: ActorProfileStore = {};
  for (const [id, value] of Object.entries(source)) {
    if (!id || !value || typeof value !== "object" || Array.isArray(value)) continue;
    const profile = value as Partial<ActorProfileStore[string]>;
    const name = typeof profile.name === "string" ? profile.name.trim() : "";
    if (!name) continue;
    const aliases = Array.isArray(profile.aliases)
      ? profile.aliases.flatMap((alias) => {
          if (!alias || typeof alias !== "object") return [];
          const label = typeof alias.label === "string" ? alias.label.trim() : "";
          const key = normalizeActorKey(alias.key || label);
          return key && label ? [{ key, label }] : [];
        })
      : [];
    const nameKey = normalizeActorKey(name);
    if (nameKey && !aliases.some((alias) => alias.key === nameKey)) aliases.push({ key: nameKey, label: name });
    profiles[id] = {
      id,
      name,
      aliases,
      updatedAt: Number(profile.updatedAt) || 0,
      ...normalizeActorProfileMetadata(profile),
    };
  }
  return profiles;
}

export function parseActorTagDefinitions(source: unknown): ActorTagDefinitionStore {
  if (!source || typeof source !== "object" || Array.isArray(source)) return {};
  const definitions: ActorTagDefinitionStore = {};
  for (const value of Object.values(source)) {
    if (!value || typeof value !== "object" || Array.isArray(value)) continue;
    const definition = value as Partial<ActorTagDefinitionStore[string]>;
    const label = typeof definition.label === "string" ? definition.label.trim() : "";
    const key = normalizeVideoTagKey(definition.key || label);
    if (key && label) definitions[key] = { key, label, updatedAt: Number(definition.updatedAt) || 0 };
  }
  return definitions;
}

export function parseVideoActorOverrides(source: unknown): VideoActorOverrideStore {
  if (!source || typeof source !== "object" || Array.isArray(source)) return {};
  const overrides: VideoActorOverrideStore = {};
  for (const [videoId, value] of Object.entries(source)) {
    if (!videoId || !value || typeof value !== "object" || Array.isArray(value)) continue;
    const override = value as Partial<VideoActorOverrideStore[string]>;
    if (!Array.isArray(override.actorIds)) continue;
    overrides[videoId] = {
      actorIds: Array.from(new Set(override.actorIds.filter((id): id is string => typeof id === "string" && Boolean(id)))),
      updatedAt: Number(override.updatedAt) || 0,
    };
  }
  return overrides;
}

export function parseVideoRatings(source: unknown): VideoRatingStore {
  if (!source || typeof source !== "object" || Array.isArray(source)) return {};

  const store: VideoRatingStore = {};
  for (const [videoId, value] of Object.entries(source)) {
    const rating = typeof value === "number" ? value : Number(value);
    if (!videoId || !Number.isFinite(rating)) continue;
    store[videoId] = Math.min(10, Math.max(0, rating));
  }
  return store;
}

export function parseVideoComments(source: unknown): VideoCommentStore {
  if (!source || typeof source !== "object" || Array.isArray(source)) return {};

  const store: VideoCommentStore = {};
  for (const [videoId, value] of Object.entries(source)) {
    if (!videoId || typeof value !== "string") continue;
    const comment = value.trim();
    if (comment) store[videoId] = comment;
  }
  return store;
}

export function parseVideoStats(source: unknown): VideoStatsStore {
  if (!source || typeof source !== "object" || Array.isArray(source)) return {};

  const store: VideoStatsStore = {};
  for (const [key, value] of Object.entries(source)) {
    if (!key || !value || typeof value !== "object" || Array.isArray(value)) continue;
    const stats = value as Partial<VideoStatsStore[string]>;
    if (
      Number.isFinite(stats.totalPlayedSeconds) &&
      Number.isFinite(stats.playCount) &&
      Number.isFinite(stats.durationSeconds) &&
      Number.isFinite(stats.emissionCount) &&
      Number.isFinite(stats.updatedAt)
    ) {
      const totalPlayedSeconds = stats.totalPlayedSeconds;
      const playCount = stats.playCount;
      const durationSeconds = stats.durationSeconds;
      const emissionCount = stats.emissionCount;
      const updatedAt = stats.updatedAt;
      if (
        typeof totalPlayedSeconds !== "number" ||
        typeof playCount !== "number" ||
        typeof durationSeconds !== "number" ||
        typeof emissionCount !== "number" ||
        typeof updatedAt !== "number"
      ) {
        continue;
      }
      store[key] = {
        totalPlayedSeconds: Math.max(0, totalPlayedSeconds),
        playCount: Math.max(0, Math.floor(playCount)),
        durationSeconds: Math.max(0, durationSeconds),
        emissionCount: Math.max(0, Math.floor(emissionCount)),
        ...(Number.isFinite(stats.lastEmissionAt) && stats.lastEmissionAt && stats.lastEmissionAt > 0
          ? { lastEmissionAt: stats.lastEmissionAt }
          : {}),
        updatedAt,
      };
    }
  }
  return store;
}

export function parseWatchActivity(source: unknown): WatchActivityStore {
  if (!source || typeof source !== "object" || Array.isArray(source)) return {};

  const store: WatchActivityStore = {};
  for (const value of Object.values(source)) {
    if (!value || typeof value !== "object" || Array.isArray(value)) continue;
    const item = value as Partial<WatchActivityItem>;
    if (
      typeof item.date !== "string" ||
      !isValidWatchActivityDate(item.date) ||
      typeof item.videoId !== "string" ||
      !item.videoId ||
      !Number.isFinite(item.watchedSeconds) ||
      !Number.isFinite(item.playCount) ||
      !Number.isFinite(item.completedCount) ||
      !Number.isFinite(item.emissionCount) ||
      !Number.isFinite(item.updatedAt)
    ) {
      continue;
    }
    store[createWatchActivityKey(item.date, item.videoId)] = {
      date: item.date,
      videoId: item.videoId,
      watchedSeconds: Math.max(0, Number(item.watchedSeconds)),
      playCount: Math.max(0, Math.floor(Number(item.playCount))),
      completedCount: Math.max(0, Math.floor(Number(item.completedCount))),
      emissionCount: Math.max(0, Math.floor(Number(item.emissionCount))),
      updatedAt: Number(item.updatedAt),
    };
  }
  return store;
}

export function parseVideoHighlights(source: unknown): VideoHighlightStore {
  if (!source || typeof source !== "object" || Array.isArray(source)) return {};

  const store: VideoHighlightStore = {};
  for (const [videoId, value] of Object.entries(source)) {
    if (!videoId || !Array.isArray(value)) continue;
    const highlights = value.flatMap((item): VideoHighlightSegment[] => {
      if (!item || typeof item !== "object" || Array.isArray(item)) return [];
      const highlight = item as Partial<VideoHighlightSegment>;
      if (
        typeof highlight.id !== "string" ||
        !highlight.id.trim() ||
        typeof highlight.startTime !== "number" ||
        typeof highlight.endTime !== "number" ||
        typeof highlight.updatedAt !== "number" ||
        !Number.isFinite(highlight.startTime) ||
        !Number.isFinite(highlight.endTime) ||
        !Number.isFinite(highlight.updatedAt) ||
        highlight.startTime < 0 ||
        highlight.endTime <= highlight.startTime
      ) {
        return [];
      }
      return [{
        id: highlight.id,
        startTime: highlight.startTime,
        endTime: highlight.endTime,
        ...(typeof highlight.tag === "string" && highlight.tag.trim() ? { tag: highlight.tag.trim().slice(0, 40) } : {}),
        ...(highlight.source === "auto" ? { source: "auto" as const } : {}),
        ...(typeof highlight.confidence === "number" && Number.isFinite(highlight.confidence)
          ? { confidence: Math.min(1, Math.max(0, highlight.confidence)) }
          : {}),
        ...(typeof highlight.detectedStartTime === "number" && Number.isFinite(highlight.detectedStartTime) && highlight.detectedStartTime >= 0
          ? { detectedStartTime: highlight.detectedStartTime }
          : {}),
        ...(typeof highlight.analyzerVersion === "number" && Number.isInteger(highlight.analyzerVersion) && highlight.analyzerVersion >= 0
          ? { analyzerVersion: highlight.analyzerVersion }
          : {}),
        ...(typeof highlight.adjustedAt === "number" && Number.isFinite(highlight.adjustedAt) && highlight.adjustedAt >= 0
          ? { adjustedAt: highlight.adjustedAt }
          : {}),
        updatedAt: highlight.updatedAt,
      }];
    });
    if (highlights.length) {
      store[videoId] = highlights.sort((a, b) => a.startTime - b.startTime || a.endTime - b.endTime);
    }
  }
  return store;
}

export function parseVideoEditSegments(source: unknown): VideoEditSegmentStore {
  if (!source || typeof source !== "object" || Array.isArray(source)) return {};

  const store: VideoEditSegmentStore = {};
  for (const [videoId, value] of Object.entries(source)) {
    if (!videoId || !Array.isArray(value)) continue;
    const segments = value.flatMap((item): VideoEditSegment[] => {
      if (!item || typeof item !== "object" || Array.isArray(item)) return [];
      const segment = item as Partial<VideoEditSegment>;
      if (
        typeof segment.id !== "string" ||
        !segment.id.trim() ||
        typeof segment.startTime !== "number" ||
        typeof segment.endTime !== "number" ||
        typeof segment.updatedAt !== "number" ||
        !Number.isFinite(segment.startTime) ||
        !Number.isFinite(segment.endTime) ||
        !Number.isFinite(segment.updatedAt) ||
        segment.startTime < 0 ||
        segment.endTime <= segment.startTime
      ) {
        return [];
      }
      return [{
        id: segment.id,
        startTime: segment.startTime,
        endTime: segment.endTime,
        updatedAt: segment.updatedAt,
      }];
    });
    if (segments.length) {
      store[videoId] = segments.sort((a, b) => a.startTime - b.startTime || a.endTime - b.endTime);
    }
  }
  return store;
}

export function parseTagMergeDecisions(source: unknown): TagMergeDecisionStore {
  if (!source || typeof source !== "object" || Array.isArray(source)) return {};

  const decisions: TagMergeDecisionStore = {};
  for (const [key, value] of Object.entries(source)) {
    if (!value || typeof value !== "object" || Array.isArray(value)) continue;
    const decision = value as Partial<TagMergeDecisionStore[string]>;
    if (
      typeof decision.from === "string" &&
      typeof decision.to === "string" &&
      (decision.decision === "merge" || decision.decision === "keep") &&
      typeof decision.updatedAt === "number" &&
      Number.isFinite(decision.updatedAt)
    ) {
      decisions[key] = {
        from: decision.from,
        to: decision.to,
        decision: decision.decision,
        updatedAt: decision.updatedAt,
      };
    }
  }
  return decisions;
}

type PersistedDuplicateDetectionSource = {
  scopeKey?: unknown;
  pairs?: unknown;
  updatedAt?: unknown;
  message?: unknown;
};

function readPersistedDuplicateDetectionSource(source: unknown) {
  if (!source || typeof source !== "object" || Array.isArray(source)) return null;
  const result = source as PersistedDuplicateDetectionSource;
  return Array.isArray(result.pairs) ? { result, pairs: result.pairs } : null;
}

function parsePersistedDuplicatePair(source: unknown): PersistedDuplicateVideoPair | null {
  if (!source || typeof source !== "object" || Array.isArray(source)) return null;
  const pair = source as {
    key?: unknown;
    aId?: unknown;
    bId?: unknown;
    score?: unknown;
    severity?: unknown;
    reasons?: unknown;
    fingerprintChecked?: unknown;
    fingerprintMatched?: unknown;
  };
  const severity: PersistedDuplicateVideoPair["severity"] | null =
    pair.severity === "duplicate" || pair.severity === "suspicious" ? pair.severity : null;
  if (
    typeof pair.key !== "string" ||
    typeof pair.aId !== "string" ||
    typeof pair.bId !== "string" ||
    typeof pair.score !== "number" ||
    !Number.isFinite(pair.score) ||
    !severity
  ) {
    return null;
  }
  const fingerprintChecked = pair.fingerprintChecked === true;
  return {
    key: pair.key,
    aId: pair.aId,
    bId: pair.bId,
    score: Math.max(0, Math.round(pair.score)),
    severity,
    reasons: Array.isArray(pair.reasons)
      ? Array.from(new Set(
          pair.reasons
            .filter((reason): reason is string => typeof reason === "string" && Boolean(reason.trim()))
            .map((reason) => reason.trim()),
        ))
      : [],
    ...(fingerprintChecked ? { fingerprintChecked: true, fingerprintMatched: pair.fingerprintMatched === true } : {}),
  };
}

export function parseDuplicateDetectionResult(source: unknown): PlayerDataStore["duplicateDetection"] {
  const parsed = readPersistedDuplicateDetectionSource(source);
  if (!parsed) return null;
  const pairs = parsed.pairs.flatMap((item) => {
    const pair = parsePersistedDuplicatePair(item);
    return pair ? [pair] : [];
  });

  if (!pairs.length) return null;
  const { result } = parsed;
  return {
    scopeKey: typeof result.scopeKey === "string" && result.scopeKey.trim() ? result.scopeKey : undefined,
    pairs,
    updatedAt: typeof result.updatedAt === "number" && Number.isFinite(result.updatedAt) ? Math.max(0, Math.round(result.updatedAt)) : Date.now(),
    message: typeof result.message === "string" && result.message.trim() ? result.message.trim().slice(0, 200) : undefined,
  };
}

export function parsePersistedEmbeddedSubtitles(source: unknown): PersistedEmbeddedSubtitle[] {
  if (!Array.isArray(source)) return [];

  return source.flatMap((value) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return [];
    const subtitle = value as Partial<PersistedEmbeddedSubtitle>;
    const track = subtitle.embeddedTrack;
    if (
      typeof subtitle.id !== "string" ||
      typeof subtitle.name !== "string" ||
      typeof subtitle.relativePath !== "string" ||
      (subtitle.format !== "srt" && subtitle.format !== "vtt") ||
      typeof subtitle.videoId !== "string" ||
      !track ||
      typeof track !== "object" ||
      Array.isArray(track) ||
      !Number.isInteger(track.streamIndex) ||
      typeof track.codec !== "string" ||
      typeof track.extractable !== "boolean"
    ) {
      return [];
    }

    return [
      {
        id: subtitle.id,
        name: subtitle.name,
        relativePath: subtitle.relativePath,
        format: subtitle.format,
        videoId: subtitle.videoId,
        embeddedTrack: {
          streamIndex: track.streamIndex,
          codec: track.codec,
          language: typeof track.language === "string" ? track.language : undefined,
          title: typeof track.title === "string" ? track.title : undefined,
          extractable: track.extractable,
          reason: typeof track.reason === "string" ? track.reason : undefined,
        },
      },
    ];
  });
}

export function parseShortcuts(source: unknown): ShortcutMap {
  if (!source || typeof source !== "object" || Array.isArray(source)) return defaultShortcuts;
  const shortcuts = source as Partial<ShortcutMap>;
  return Object.fromEntries(
    (Object.keys(defaultShortcuts) as ShortcutAction[]).map((action) => [
      action,
      typeof shortcuts[action] === "string" && shortcuts[action] ? shortcuts[action] : defaultShortcuts[action],
    ]),
  ) as ShortcutMap;
}

export function parseRecentVideoTags(source: unknown): RecentVideoTag[] {
  if (!Array.isArray(source)) return [];
  const candidates = source.flatMap((value): RecentVideoTag[] => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return [];
    const entry = value as Partial<RecentVideoTag>;
    const label = typeof entry.label === "string" ? entry.label.trim() : "";
    const key = normalizeVideoTagKey(typeof entry.key === "string" ? entry.key : label);
    const usedAt = Number(entry.usedAt);
    return key && label && Number.isFinite(usedAt) && usedAt > 0 ? [{ key, label, usedAt }] : [];
  });
  const seen = new Set<string>();
  return candidates
    .sort((a, b) => b.usedAt - a.usedAt)
    .filter((entry) => {
      if (seen.has(entry.key)) return false;
      seen.add(entry.key);
      return true;
    })
    .slice(0, 20);
}

export function parseHiddenVideoTags(source: unknown): HiddenVideoTag[] {
  if (!Array.isArray(source)) return [];
  const candidates = source.flatMap((value): HiddenVideoTag[] => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return [];
    const entry = value as Partial<HiddenVideoTag>;
    const label = typeof entry.label === "string" ? entry.label.trim() : "";
    // key 为空时退回用 label 归一化：手工写过的偏好数据不该因为这个标签被整条丢掉。
    const key = normalizeVideoTagKey((typeof entry.key === "string" ? entry.key : "") || label);
    if (!key || !label) return [];
    const hiddenAt = Number(entry.hiddenAt);
    return [{ key, label, hiddenAt: Number.isFinite(hiddenAt) && hiddenAt > 0 ? hiddenAt : 0 }];
  });
  const seen = new Set<string>();
  return candidates
    .sort((a, b) => b.hiddenAt - a.hiddenAt)
    .filter((entry) => {
      if (seen.has(entry.key)) return false;
      seen.add(entry.key);
      return true;
    })
    .slice(0, maxHiddenVideoTags);
}

const storedPlaylistSortModes = playlistSortOptions.map((option) => option.value);
const storedPlaybackModes = playbackModeOptions.map((option) => option.value);
const storedSubtitleFontSizes = [12, 14, 16, 18, 22, 26, 32] as const;
const storedSubtitleFontFamilies = ["sans-serif", "serif", "monospace"] as const;
const storedSubtitleFontWeights = [400, 600, 700] as const;

function readStoredPreference<const T extends string | number>(
  value: unknown,
  allowedValues: readonly T[],
  fallback: T,
): T {
  return allowedValues.includes(value as T) ? value as T : fallback;
}

function readStoredBoolean(value: unknown, fallback: boolean) {
  return typeof value === "boolean" ? value : fallback;
}

function parseStoredSubtitleStyle(source: Partial<PlayerPreferences["subtitleStyle"]> | undefined) {
  return {
    fontSize: readStoredPreference(
      source?.fontSize,
      storedSubtitleFontSizes,
      defaultPlayerPreferences.subtitleStyle.fontSize,
    ),
    fontFamily: readStoredPreference(
      source?.fontFamily,
      storedSubtitleFontFamilies,
      defaultPlayerPreferences.subtitleStyle.fontFamily,
    ),
    fontWeight: readStoredPreference(
      source?.fontWeight,
      storedSubtitleFontWeights,
      defaultPlayerPreferences.subtitleStyle.fontWeight,
    ),
  };
}

export function parsePlayerPreferences(source: unknown): PlayerPreferences {
  if (!source || typeof source !== "object" || Array.isArray(source)) return defaultPlayerPreferences;
  const preferences = source as Partial<PlayerPreferences>;
  return {
    playlistSortMode: readStoredPreference(
      preferences.playlistSortMode,
      storedPlaylistSortModes,
      defaultPlayerPreferences.playlistSortMode,
    ),
    isPlaylistSortReversed: readStoredBoolean(
      preferences.isPlaylistSortReversed,
      defaultPlayerPreferences.isPlaylistSortReversed,
    ),
    playlistPageSize: readStoredPreference(
      preferences.playlistPageSize,
      playlistPageSizeOptions,
      defaultPlayerPreferences.playlistPageSize,
    ),
    playbackMode: readStoredPreference(preferences.playbackMode, storedPlaybackModes, defaultPlayerPreferences.playbackMode),
    seekStep: readStoredPreference(preferences.seekStep, seekSteps, defaultPlayerPreferences.seekStep),
    holdPlaybackRate: readStoredPreference(preferences.holdPlaybackRate, holdRates, defaultPlayerPreferences.holdPlaybackRate),
    shortcuts: parseShortcuts(preferences.shortcuts),
    isCinemaMode: readStoredBoolean(preferences.isCinemaMode, defaultPlayerPreferences.isCinemaMode),
    startFromHighEnergy: readStoredBoolean(preferences.startFromHighEnergy, defaultPlayerPreferences.startFromHighEnergy),
    subtitleStyle: parseStoredSubtitleStyle(preferences.subtitleStyle),
    recentVideoTags: parseRecentVideoTags(preferences.recentVideoTags),
    hiddenVideoTags: parseHiddenVideoTags(preferences.hiddenVideoTags),
  };
}

export function parsePlayerSettings(source: unknown): PlayerPersistentSettings {
  if (!source || typeof source !== "object" || Array.isArray(source)) return defaultPlayerSettings;
  const settings = source as Partial<PlayerPersistentSettings>;
  return {
    volume: typeof settings.volume === "number" && Number.isFinite(settings.volume)
      ? Math.min(1, Math.max(0, settings.volume))
      : defaultPlayerSettings.volume,
    muted: typeof settings.muted === "boolean" ? settings.muted : defaultPlayerSettings.muted,
    skipFolderAccessPrompt:
      typeof settings.skipFolderAccessPrompt === "boolean"
        ? settings.skipFolderAccessPrompt
        : defaultPlayerSettings.skipFolderAccessPrompt,
    theme: settings.theme === "light" || settings.theme === "dark" ? settings.theme : undefined,
  };
}

export function getPersistedPlayerPreferences(preferences: PlayerPreferences): PlayerPreferences {
  return { ...preferences };
}

export function parsePlayerDataStore(raw: string): PlayerDataStore {
  const parsed = JSON.parse(raw) as {
    version?: unknown;
    items?: unknown;
    progress?: unknown;
    favorites?: unknown;
    preferences?: unknown;
    settings?: unknown;
    videoTags?: unknown;
    actorProfiles?: unknown;
    actorTagDefinitions?: unknown;
    videoActorOverrides?: unknown;
    videoRatings?: unknown;
    videoComments?: unknown;
    videoStats?: unknown;
    watchActivity?: unknown;
    videoHighlights?: unknown;
    videoEditSegments?: unknown;
    tagMergeDecisions?: unknown;
    embeddedSubtitles?: unknown;
    duplicateDetection?: unknown;
    metadata?: unknown;
  };
  const progressSource = parsed && typeof parsed === "object" && parsed.items ? parsed.items : parsed;
  const favorites =
    parsed && typeof parsed === "object" && Array.isArray(parsed.favorites)
      ? parsed.favorites.filter((id): id is string => typeof id === "string")
      : [];

  return {
    version: typeof parsed?.version === "number" ? parsed.version : undefined,
    progress: parseProgressItems(progressSource),
    favorites,
    videoRatings: parseVideoRatings(parsed?.videoRatings),
    videoComments: parseVideoComments(parsed?.videoComments),
    videoTags: parseVideoTags(parsed?.videoTags),
    actorProfiles: parseActorProfiles(parsed?.actorProfiles),
    actorTagDefinitions: parseActorTagDefinitions(parsed?.actorTagDefinitions),
    videoActorOverrides: parseVideoActorOverrides(parsed?.videoActorOverrides),
    videoStats: parseVideoStats(parsed?.videoStats),
    watchActivity: parseWatchActivity(parsed?.watchActivity),
    videoHighlights: parseVideoHighlights(parsed?.videoHighlights),
    videoEditSegments: parseVideoEditSegments(parsed?.videoEditSegments),
    tagMergeDecisions: parseTagMergeDecisions(parsed?.tagMergeDecisions),
    embeddedSubtitles: parsePersistedEmbeddedSubtitles(parsed?.embeddedSubtitles),
    preferences: parsePlayerPreferences(parsed?.preferences),
    settings: parsePlayerSettings(parsed?.settings),
    duplicateDetection: parseDuplicateDetectionResult(parsed?.duplicateDetection),
    metadata:
      parsed?.metadata && typeof parsed.metadata === "object" && !Array.isArray(parsed.metadata)
        ? (parsed.metadata as PlayerLibraryMetadata)
        : undefined,
  };
}

export function createDefaultPlayerDataStore(metadata?: PlayerDataStore["metadata"]): PlayerDataStore {
  return {
    version: playerDataStoreVersion,
    progress: {},
    favorites: [],
    videoRatings: {},
    videoComments: {},
    videoTags: {},
    actorProfiles: {},
    actorTagDefinitions: {},
    videoActorOverrides: {},
    videoStats: {},
    watchActivity: {},
    videoHighlights: {},
    videoEditSegments: {},
    tagMergeDecisions: {},
    embeddedSubtitles: [],
    preferences: defaultPlayerPreferences,
    settings: defaultPlayerSettings,
    duplicateDetection: null,
    metadata,
  };
}

function parseFiniteNumber(value: unknown, fallback = 0) {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function parseCachedServerVideo(source: unknown): VideoItem | null {
  if (!source || typeof source !== "object" || Array.isArray(source)) return null;
  const video = source as Partial<VideoItem>;
  if (
    typeof video.id !== "string" ||
    !video.id.trim() ||
    typeof video.name !== "string" ||
    !video.name.trim() ||
    typeof video.relativePath !== "string" ||
    !video.relativePath.trim() ||
    typeof video.url !== "string" ||
    !video.url.trim() ||
    typeof video.mediaRootId !== "string" ||
    !video.mediaRootId.trim()
  ) {
    return null;
  }
  const parsedNfoMetadata = parseVideoNfoMetadata(video.nfoMetadata);

  return {
    id: video.id,
    name: video.name,
    relativePath: video.relativePath.replace(/\\/g, "/"),
    url: video.url,
    size: parseFiniteNumber(video.size),
    lastModified: parseFiniteNumber(video.lastModified),
    mediaRootId: video.mediaRootId,
    playbackSource: "server",
    ...(typeof video.posterUrl === "string" && video.posterUrl.trim() ? { posterUrl: video.posterUrl } : {}),
    ...(typeof video.fanartUrl === "string" && video.fanartUrl.trim() ? { fanartUrl: video.fanartUrl } : {}),
    ...(typeof video.thumbUrl === "string" && video.thumbUrl.trim() ? { thumbUrl: video.thumbUrl } : {}),
    ...(parseVideoActorHints(video.actorHints) ? { actorHints: parseVideoActorHints(video.actorHints)! } : {}),
    ...(parsedNfoMetadata ? { nfoMetadata: parsedNfoMetadata } : {}),
    ...(parseFiniteNumber(video.duration) > 0 ? { duration: parseFiniteNumber(video.duration) } : {}),
    ...(parseFiniteNumber(video.width) > 0 ? { width: parseFiniteNumber(video.width) } : {}),
    ...(parseFiniteNumber(video.height) > 0 ? { height: parseFiniteNumber(video.height) } : {}),
    // 旧口径（没有 containerUndemuxable）的探测结果不能当"已探测"留下来，
    // 否则播放器不会再探一次，画面区的"此文件播不了"提示永远不出现。
    ...(video.playability && typeof video.playability === "object" && !Array.isArray(video.playability)
      && isUsableCachedPlayability(video.playability as VideoItem["playability"])
      ? { playability: video.playability as VideoItem["playability"] }
      : {}),
  };
}

function parseCachedNfoLabels(source: unknown, limit: number) {
  if (!Array.isArray(source) || source.length > limit) return null;
  const labels: string[] = [];
  const seen = new Set<string>();
  for (const value of source) {
    if (typeof value !== "string") continue;
    const label = value.normalize("NFKC").replace(/\s+/gu, " ").trim();
    const key = normalizeVideoTagKey(label);
    if (!key || label.length > maxNfoTagLength || seen.has(key)) continue;
    seen.add(key);
    labels.push(label);
  }
  return labels;
}

export function parseVideoNfoMetadata(source: unknown): VideoItem["nfoMetadata"] | null {
  if (!source || typeof source !== "object" || Array.isArray(source)) return null;
  const metadata = source as Partial<NonNullable<VideoItem["nfoMetadata"]>>;
  if (
    typeof metadata.fileName !== "string" ||
    (metadata.status !== "parsed" && metadata.status !== "invalid" && metadata.status !== "tooLarge")
  ) return null;
  const tags = parseCachedNfoLabels(metadata.tags, maxNfoTags);
  const genres = parseCachedNfoLabels(metadata.genres, maxNfoGenres);
  if (!tags || !genres) return null;

  let releaseDate: NonNullable<VideoItem["nfoMetadata"]>["releaseDate"];
  if (metadata.releaseDate !== undefined) {
    if (!metadata.releaseDate || typeof metadata.releaseDate !== "object" || Array.isArray(metadata.releaseDate)) return null;
    const candidate = metadata.releaseDate;
    if (
      typeof candidate.value !== "string" ||
      (candidate.precision !== "day" && candidate.precision !== "month" && candidate.precision !== "year") ||
      (candidate.source !== "releasedate" && candidate.source !== "release" && candidate.source !== "premiered" && candidate.source !== "year") ||
      !Number.isInteger(candidate.sortKey)
    ) return null;
    const normalized = parseVideoNfoReleaseDate(candidate.value, candidate.source);
    if (!normalized || normalized.value !== candidate.value || normalized.precision !== candidate.precision || normalized.sortKey !== candidate.sortKey) return null;
    releaseDate = normalized;
  }

  return {
    fileName: metadata.fileName,
    status: metadata.status,
    tags,
    genres,
    ...(releaseDate ? { releaseDate } : {}),
  };
}

function parseVideoActorHints(source: unknown): VideoItem["actorHints"] | null {
  if (!source || typeof source !== "object" || Array.isArray(source)) return null;
  const hints = source as Partial<NonNullable<VideoItem["actorHints"]>>;
  if (
    typeof hints.fileName !== "string" ||
    !Array.isArray(hints.names) ||
    (hints.status !== "parsed" && hints.status !== "noActors" && hints.status !== "invalid" && hints.status !== "tooLarge")
  ) return null;
  const names = hints.names
    .filter((name): name is string => typeof name === "string" && Boolean(name.trim()) && !isUnknownActorName(name))
    .slice(0, 100);
  return {
    fileName: hints.fileName,
    names,
    status: hints.status === "parsed" && !names.length ? "noActors" : hints.status,
  };
}

function parseCachedServerSubtitle(source: unknown): SubtitleItem | null {
  if (!source || typeof source !== "object" || Array.isArray(source)) return null;
  const subtitle = source as Partial<SubtitleItem>;
  if (
    typeof subtitle.id !== "string" ||
    !subtitle.id.trim() ||
    typeof subtitle.name !== "string" ||
    !subtitle.name.trim() ||
    typeof subtitle.relativePath !== "string" ||
    !subtitle.relativePath.trim() ||
    typeof subtitle.url !== "string" ||
    !subtitle.url.trim() ||
    typeof subtitle.mediaRootId !== "string" ||
    !subtitle.mediaRootId.trim()
  ) {
    return null;
  }

  return {
    id: subtitle.id,
    name: subtitle.name,
    relativePath: subtitle.relativePath.replace(/\\/g, "/"),
    url: subtitle.url,
    mediaRootId: subtitle.mediaRootId,
  };
}

function parseCachedMediaRootStatus(source: unknown): PlayerGlobalMetadata["mediaRoots"][number] | null {
  if (!source || typeof source !== "object" || Array.isArray(source)) return null;
  const status = source as Partial<PlayerGlobalMetadata["mediaRoots"][number]>;
  if (
    typeof status.id !== "string" ||
    !status.id.trim() ||
    typeof status.label !== "string" ||
    !status.label.trim() ||
    (status.status !== "ready" && status.status !== "needsAccess" && status.status !== "error")
  ) {
    return null;
  }

  return {
    id: status.id,
    label: status.label,
    ...(status.source === "browser" || status.source === "local" ? { source: status.source } : {}),
    status: status.status,
    videoCount: parseFiniteNumber(status.videoCount),
    scannedFiles: parseFiniteNumber(status.scannedFiles),
    updatedAt: parseFiniteNumber(status.updatedAt),
    ...(typeof status.error === "string" && status.error.trim() ? { error: status.error } : {}),
    // 库外汇总要在缓存里活下来：不保留的话，刷新页面后首页那一行「库外文件 N 个」会变回「扫描后可见」。
    ...(typeof status.outOfLibrary?.count === "number"
      ? { outOfLibrary: { count: parseFiniteNumber(status.outOfLibrary.count), bytes: parseFiniteNumber(status.outOfLibrary.bytes) } }
      : {}),
    ...(typeof status.scanIssueCount === "number" ? { scanIssueCount: parseFiniteNumber(status.scanIssueCount) } : {}),
  };
}

function parseCachedGlobalMetadata(source: unknown): PlayerGlobalMetadata | null {
  if (!source || typeof source !== "object" || Array.isArray(source)) return null;
  const metadata = source as Partial<PlayerGlobalMetadata>;
  if (metadata.id !== "global" || typeof metadata.name !== "string" || !Array.isArray(metadata.mediaRoots)) return null;
  return {
    id: "global",
    name: metadata.name || "全局媒体库",
    videoCount: parseFiniteNumber(metadata.videoCount),
    scannedFiles: parseFiniteNumber(metadata.scannedFiles),
    updatedAt: parseFiniteNumber(metadata.updatedAt),
    mediaRoots: metadata.mediaRoots
      .map((status) => parseCachedMediaRootStatus(status))
      .filter((status): status is PlayerGlobalMetadata["mediaRoots"][number] => Boolean(status)),
    ...(typeof metadata.outOfLibrary?.count === "number"
      ? {
          outOfLibrary: {
            count: parseFiniteNumber(metadata.outOfLibrary.count),
            bytes: parseFiniteNumber(metadata.outOfLibrary.bytes),
            issueCount: parseFiniteNumber(metadata.outOfLibrary.issueCount),
          },
        }
      : {}),
  };
}

export function parseCachedMediaRootScan(raw: string): CachedMediaRootScan | null {
  const parsed = JSON.parse(raw) as Partial<CachedMediaRootScan>;
  if (parsed?.version !== mediaRootScanCacheVersion || !Array.isArray(parsed.videos) || !Array.isArray(parsed.subtitles)) return null;
  const metadata = parseCachedGlobalMetadata(parsed.metadata);
  if (!metadata) return null;

  const videos = parsed.videos
    .map((video) => parseCachedServerVideo(video))
    .filter((video): video is VideoItem => Boolean(video));
  const subtitles = parsed.subtitles
    .map((subtitle) => parseCachedServerSubtitle(subtitle))
    .filter((subtitle): subtitle is SubtitleItem => Boolean(subtitle));

  return {
    version: mediaRootScanCacheVersion,
    videos,
    subtitles,
    scannedFiles: parseFiniteNumber(parsed.scannedFiles),
    filteredSmallVideos: parseFiniteNumber(parsed.filteredSmallVideos),
    metadata: {
      ...metadata,
      videoCount: videos.length,
    },
    updatedAt: parseFiniteNumber(parsed.updatedAt, metadata.updatedAt),
  };
}

function serializeCachedMediaRootScan(scan: CachedMediaRootScan): CachedMediaRootScan {
  return {
    version: mediaRootScanCacheVersion,
    videos: scan.videos.map((video) => ({
      id: video.id,
      name: video.name,
      relativePath: video.relativePath,
      url: video.url,
      size: video.size,
      lastModified: video.lastModified,
      mediaRootId: video.mediaRootId,
      playbackSource: "server",
      posterUrl: video.posterUrl,
      fanartUrl: video.fanartUrl,
      thumbUrl: video.thumbUrl,
      duration: video.duration,
      width: video.width,
      height: video.height,
      playability: video.playability,
      actorHints: video.actorHints,
      nfoMetadata: video.nfoMetadata,
    })),
    subtitles: scan.subtitles.map((subtitle) => ({
      id: subtitle.id,
      name: subtitle.name,
      relativePath: subtitle.relativePath,
      url: subtitle.url,
      mediaRootId: subtitle.mediaRootId,
    })),
    scannedFiles: scan.scannedFiles,
    filteredSmallVideos: scan.filteredSmallVideos,
    metadata: scan.metadata,
    updatedAt: scan.updatedAt,
  };
}

function createApiUrl(path: string) {
  return `/api/player-data/${path}`;
}

async function readApiError(response: Response) {
  try {
    const payload = (await response.json()) as { error?: string };
    return payload.error || response.statusText;
  } catch {
    return response.statusText;
  }
}

async function loadPlayerDataStoreFromApi(
  path: string,
  metadata?: PlayerDataStore["metadata"],
): Promise<PlayerDataStore> {
  const metricName = path.replace(/[^a-z0-9]+/gi, "-");
  const fetchStartedAt = performance.now();
  const response = await fetch(createApiUrl(path), {
    headers: { Accept: "application/json" },
  });
  if (response.status === 404) return createDefaultPlayerDataStore(metadata);
  if (!response.ok) throw new Error(await readApiError(response));
  const raw = await response.text();
  performance.measure(`startup:${metricName}:fetch`, { start: fetchStartedAt, end: performance.now() });
  const parseStartedAt = performance.now();
  const parsed = parsePlayerDataStore(raw);
  performance.measure(`startup:${metricName}:parse`, { start: parseStartedAt, end: performance.now() });
  return {
    ...parsed,
    metadata: parsed.metadata ?? metadata,
  };
}

export async function loadGlobalPlayerDataStore(metadata?: PlayerGlobalMetadata): Promise<PlayerDataStore> {
  return loadPlayerDataStoreFromApi("global", metadata);
}

export async function loadGlobalPlayerStartupData(metadata?: PlayerGlobalMetadata): Promise<PlayerStartupData> {
  const store = await loadPlayerDataStoreFromApi("global?view=startup", metadata);
  return {
    version: store.version,
    progress: store.progress,
    favorites: store.favorites,
    videoRatings: store.videoRatings,
    videoComments: store.videoComments,
    videoTags: store.videoTags,
    actorProfiles: store.actorProfiles,
    actorTagDefinitions: store.actorTagDefinitions,
    videoActorOverrides: store.videoActorOverrides,
    videoStats: store.videoStats,
    watchActivity: store.watchActivity,
    tagMergeDecisions: store.tagMergeDecisions,
    preferences: store.preferences,
    settings: store.settings,
    metadata: store.metadata,
  };
}

export async function loadGlobalPlayerDeferredData(): Promise<PlayerDeferredData> {
  const store = await loadPlayerDataStoreFromApi("global?view=deferred");
  return {
    videoHighlights: store.videoHighlights,
    videoEditSegments: store.videoEditSegments,
    embeddedSubtitles: store.embeddedSubtitles,
    duplicateDetection: store.duplicateDetection,
  };
}

export async function loadCachedMediaRootScan(): Promise<CachedMediaRootScan | null> {
  try {
    const fetchStartedAt = performance.now();
    const response = await fetch("/api/media-roots/scan-cache", {
      headers: { Accept: "application/json" },
    });
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(await readApiError(response));
    const raw = await response.text();
    performance.measure("startup:media-scan-cache:fetch", { start: fetchStartedAt, end: performance.now() });
    const parseStartedAt = performance.now();
    const parsed = parseCachedMediaRootScan(raw);
    performance.measure("startup:media-scan-cache:parse", { start: parseStartedAt, end: performance.now() });
    return parsed;
  } catch {
    return null;
  }
}

export async function saveCachedMediaRootScan(scan: CachedMediaRootScan) {
  const response = await fetch("/api/media-roots/scan-cache", {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify(serializeCachedMediaRootScan(scan)),
  });
  if (!response.ok) throw new Error(await readApiError(response));
}

export async function loadPlayerDataStore(libraryId: string, metadata?: PlayerLibraryMetadata): Promise<PlayerDataStore> {
  return loadPlayerDataStoreFromApi(`libraries/${encodeURIComponent(libraryId)}`, metadata);
}

export async function loadLegacyPlayerDataStore(directory: FileSystemDirectoryHandle): Promise<PlayerDataStore | null> {
  try {
    const handle = await directory.getFileHandle(PROGRESS_FILE_NAME);
    const file = await handle.getFile();
    return parsePlayerDataStore(await file.text());
  } catch {
    return null;
  }
}

export async function deleteLegacyPlayerDataStore(directory: FileSystemDirectoryHandle) {
  if (!directory.removeEntry) throw new Error("The selected folder does not allow removing legacy progress data.");
  await directory.removeEntry(PROGRESS_FILE_NAME);
}

function createPersistedPlayerDataPayload(store: PlayerDataStore) {
  return {
    version: playerDataStoreVersion,
    items: store.progress,
    favorites: store.favorites,
    videoRatings: parseVideoRatings(store.videoRatings),
    videoComments: parseVideoComments(store.videoComments),
    videoTags: parseVideoTags(store.videoTags),
    actorProfiles: parseActorProfiles(store.actorProfiles),
    actorTagDefinitions: parseActorTagDefinitions(store.actorTagDefinitions),
    videoActorOverrides: parseVideoActorOverrides(store.videoActorOverrides),
    videoStats: parseVideoStats(store.videoStats),
    watchActivity: parseWatchActivity(store.watchActivity),
    videoHighlights: parseVideoHighlights(store.videoHighlights),
    videoEditSegments: parseVideoEditSegments(store.videoEditSegments),
    tagMergeDecisions: parseTagMergeDecisions(store.tagMergeDecisions),
    embeddedSubtitles: parsePersistedEmbeddedSubtitles(store.embeddedSubtitles),
    preferences: getPersistedPlayerPreferences(store.preferences),
    settings: parsePlayerSettings(store.settings),
    duplicateDetection: parseDuplicateDetectionResult(store.duplicateDetection),
    metadata: store.metadata,
  };
}

async function savePlayerDataStoreToApi(path: string, store: PlayerDataStore) {
  const response = await fetch(createApiUrl(path), {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify(createPersistedPlayerDataPayload(store)),
  });
  if (!response.ok) throw new Error(await readApiError(response));
}

export async function saveGlobalPlayerDataStore(store: PlayerDataStore) {
  await savePlayerDataStoreToApi("global", store);
}

export async function patchGlobalPlayerDataStore(patch: Partial<PlayerDataStore>) {
  const response = await fetch(createApiUrl("global"), {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify(patch),
  });
  if (!response.ok) throw new Error(await readApiError(response));
}

export async function savePlayerDataStore(libraryId: string, store: PlayerDataStore) {
  await savePlayerDataStoreToApi(`libraries/${encodeURIComponent(libraryId)}`, store);
}

export function openRecentFolderDatabase() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(RECENT_FOLDER_DB_NAME, 2);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(RECENT_FOLDER_STORE_NAME)) {
        request.result.createObjectStore(RECENT_FOLDER_STORE_NAME);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

// 复用 IndexedDB 连接：句柄/看图目录等操作较频繁，避免每次读写都 open/close。
let sharedRecentFolderDatabasePromise: Promise<IDBDatabase> | null = null;

function openSharedRecentFolderDatabase() {
  sharedRecentFolderDatabasePromise ??= openRecentFolderDatabase().catch((error) => {
    sharedRecentFolderDatabasePromise = null;
    throw error;
  });
  return sharedRecentFolderDatabasePromise;
}

async function runObjectStoreRequest<T>(
  storeName: string,
  mode: IDBTransactionMode,
  operation: (store: IDBObjectStore) => IDBRequest<T>,
) {
  const database = await openSharedRecentFolderDatabase();
  return new Promise<T>((resolve, reject) => {
    let result: T;
    const transaction = database.transaction(storeName, mode);
    const request = operation(transaction.objectStore(storeName));

    request.onsuccess = () => {
      result = request.result;
    };
    request.onerror = () => reject(request.error);
    transaction.oncomplete = () => resolve(result);
    transaction.onerror = () => reject(transaction.error);
  });
}

export type ThumbnailVariant = "standard" | "playlist" | "resume";

function createThumbnailId(libraryId: string, videoId: string, variant: ThumbnailVariant = "standard") {
  // 缓存文件名的版本/哈希口径在 shared/thumbnailCacheContract.mjs，服务端诊断共用。
  return createThumbnailCacheId(libraryId, videoId, variant);
}

function createActorCoverId(libraryId: string, actorId: string) {
  return `actor-cover.1.${fnv1aBase36(`actor-cover|1|${libraryId}|${actorId}`)}`;
}

function createLegacyVideoIdCandidate(videoId: string) {
  const parts = videoId.split("|");
  if (parts.length < 4) return null;
  return parts.slice(1).join("|");
}

function createThumbnailIds(libraryId: string, videoId: string, variant: ThumbnailVariant) {
  const thumbnailIds = [createThumbnailId(libraryId, videoId, variant)];
  if (variant !== "standard") return thumbnailIds;
  const legacyVideoId = libraryId === "global" ? createLegacyVideoIdCandidate(videoId) : null;
  if (legacyVideoId) thumbnailIds.push(createThumbnailId(libraryId, legacyVideoId));
  return thumbnailIds;
}

function createThumbnailUrl(thumbnailId: string) {
  return createApiUrl(`thumbnails/${encodeURIComponent(thumbnailId)}`);
}

/** 批量状态接口要的缓存槽位 id：调度器只负责查状态，不再逐张 fetch 成 blob。 */
export function createThumbnailSlotId(libraryId: string, videoId: string, variant: ThumbnailVariant = "standard") {
  return createThumbnailId(libraryId, videoId, variant);
}

export type ThumbnailQueryState = "ready" | "queued" | "rendering" | "failed";

export type ThumbnailQueryItem = {
  thumbnailId: string;
  rootId: string;
  relativePath: string;
  variant?: ThumbnailVariant;
  seekTime?: number;
};

export type ThumbnailQueryResult = {
  thumbnailId: string;
  state: ThumbnailQueryState;
  url?: string;
  reason?: string;
  retryable?: boolean;
  /** 纯浏览器目录/未绑定本机路径：服务端生成不了，由客户端 canvas 补。 */
  needsBrowser?: boolean;
};

export async function queryThumbnailStates(items: ThumbnailQueryItem[], signal?: AbortSignal) {
  if (!items.length) return [] as ThumbnailQueryResult[];
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener("abort", abort, { once: true });
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, 8000);
  try {
    const response = await fetch(createApiUrl("thumbnails/query"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ items }),
      signal: controller.signal,
    });
    if (!response.ok) {
      const error = new Error(await readApiError(response)) as Error & { status?: number };
      error.status = response.status;
      throw error;
    }
    const payload = await response.json() as { items?: ThumbnailQueryResult[] };
    return Array.isArray(payload?.items) ? payload.items : [];
  } catch (error) {
    if (timedOut) throw new Error("缩略图状态查询超时。");
    throw error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  }
}

/** 手动重试前清掉服务端的失败退避记录，下一次 query 会重新入队。 */
export async function resetServerThumbnailFailures(thumbnailIds: string[]) {
  if (!thumbnailIds.length) return;
  const response = await fetch(createApiUrl("thumbnails/retry"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ thumbnailIds }),
  });
  if (!response.ok) throw new Error(await readApiError(response));
}

export async function findCachedThumbnailUrl(libraryId: string | null, videoId: string, signal?: AbortSignal, variant: ThumbnailVariant = "standard") {
  if (!libraryId) return null;
  for (const thumbnailId of createThumbnailIds(libraryId, videoId, variant)) {
    const thumbnailUrl = createThumbnailUrl(thumbnailId);
    const response = await fetch(thumbnailUrl, { signal });
    if (response.status === 404) continue;
    if (!response.ok) throw new Error(await readApiError(response));
    return URL.createObjectURL(await response.blob());
  }
  return null;
}

export async function generateServerThumbnail(
  libraryId: string | null,
  videoId: string,
  rootId: string,
  relativePath: string,
  signal?: AbortSignal,
  variant: ThumbnailVariant = "standard",
  seekTime?: number,
  /**
   * 服务端实际按哪个尺寸生成，默认与缓存槽位 `variant` 一致。
   * 播放列表槽位（240x135）在服务端生成失败时可以退回 "standard"（960x540）：
   * 图片仍然写进播放列表缓存，避免"浏览器能不能解码"决定这张缩略图有没有。
   */
  renderVariant: ThumbnailVariant = variant,
) {
  if (!libraryId) return null;
  const thumbnailId = createThumbnailId(libraryId, videoId, variant);
  const thumbnailUrl = createThumbnailUrl(thumbnailId);
  const response = await fetch(`${thumbnailUrl}/generate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      rootId,
      relativePath,
      ...(renderVariant !== "standard" ? { variant: renderVariant } : {}),
      ...(renderVariant === "resume" && Number.isFinite(seekTime) ? { seekTime } : {}),
    }),
    signal,
  });
  if (!response.ok) {
    // 以前这里直接返回 null，服务端为什么没生成（缺 ffmpeg / 本机路径没绑 / ffmpeg 报错）
    // 就被"浏览器兜底"吞掉了：能解码的文件照样出图，坏掉的服务端路径一直无人发现。
    // 回到调用方由它决定是否回退，并能在两边都失败时把原因报出来。
    throw new Error(await readApiError(response));
  }
  return variant === "resume" && Number.isFinite(seekTime)
    ? `${thumbnailUrl}?revision=${Math.max(0, Math.round((seekTime ?? 0) * 1000))}`
    : thumbnailUrl;
}

export async function writeCachedThumbnail(libraryId: string | null, videoId: string, thumbnail: Blob, variant: ThumbnailVariant = "standard") {
  if (!libraryId) return;
  const response = await fetch(createApiUrl(`thumbnails/${encodeURIComponent(createThumbnailId(libraryId, videoId, variant))}`), {
    method: "PUT",
    headers: { "Content-Type": thumbnail.type || "application/octet-stream" },
    body: thumbnail,
  });
  if (!response.ok) throw new Error(await readApiError(response));
}

/**
 * Amane 演员头像地址：服务端按 amaneActorId 回源并缓存。
 * `version` 让演员资料刷新后绕过浏览器缓存。
 */
export function createAmaneActorCoverUrl(amaneActorId: number, version = 0) {
  if (!Number.isInteger(amaneActorId) || amaneActorId <= 0) return null;
  return createApiUrl(`actor-images/${amaneActorId}?v=${Math.max(0, Number(version) || 0)}`);
}

export async function readActorCover(libraryId: string | null, actorId: string) {  if (!libraryId) return null;
  const response = await fetch(createApiUrl(`actor-covers/${encodeURIComponent(createActorCoverId(libraryId, actorId))}`));
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(await readApiError(response));
  return response.blob();
}

export async function writeActorCover(libraryId: string | null, actorId: string, cover: Blob) {
  if (!libraryId) throw new Error("媒体库尚未就绪。");
  const response = await fetch(createApiUrl(`actor-covers/${encodeURIComponent(createActorCoverId(libraryId, actorId))}`), {
    method: "PUT",
    headers: { "Content-Type": cover.type || "image/jpeg" },
    body: cover,
  });
  if (!response.ok) throw new Error(await readApiError(response));
}

export async function deleteActorCover(libraryId: string | null, actorId: string) {
  if (!libraryId) throw new Error("媒体库尚未就绪。");
  const response = await fetch(createApiUrl(`actor-covers/${encodeURIComponent(createActorCoverId(libraryId, actorId))}`), { method: "DELETE" });
  if (!response.ok) throw new Error(await readApiError(response));
}

/**
 * 写播放进度。
 *
 * `options.playing` 同时充当服务端"正在播放"的播放心跳（刷片全库升级据此让路）：
 * - `true`：这次写入发生在真的播放时（每 5 秒一次的进度落库就是心跳）；
 * - `false`：暂停、播完、离开播放器时补写的进度，服务端据此立刻收掉心跳；
 * - 不传：这次写入与播放无关（例如批量改写进度），不改动心跳。
 */
export async function savePlayerProgress(
  videoId: string,
  progress: PlaybackProgress,
  options: { playing?: boolean } = {},
) {
  const playingQuery = options.playing === true ? "?playing=1" : options.playing === false ? "?playing=0" : "";
  const response = await fetch(createApiUrl(`progress/${encodeURIComponent(videoId)}${playingQuery}`), {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify(progress),
  });
  if (!response.ok) throw new Error(await readApiError(response));
}

export async function deletePlayerProgress(videoId: string) {
  const response = await fetch(createApiUrl(`progress/${encodeURIComponent(videoId)}`), {
    method: "DELETE",
    headers: { Accept: "application/json" },
  });
  if (!response.ok) throw new Error(await readApiError(response));
}

export async function savePlayerFavorite(videoId: string, isFavorite: boolean) {
  const response = await fetch(createApiUrl(`favorites/${encodeURIComponent(videoId)}`), {
    method: isFavorite ? "PUT" : "DELETE",
    headers: { Accept: "application/json" },
  });
  if (!response.ok) throw new Error(await readApiError(response));
}

export async function savePlayerVideoRating(videoId: string, rating: number | null) {
  const response = await fetch(createApiUrl(`ratings/${encodeURIComponent(videoId)}`), {
    method: rating === null ? "DELETE" : "PUT",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    ...(rating === null ? {} : { body: JSON.stringify({ rating }) }),
  });
  if (!response.ok) throw new Error(await readApiError(response));
}

export async function savePlayerVideoComment(videoId: string, comment: string) {
  const trimmed = comment.trim();
  const response = await fetch(createApiUrl(`comments/${encodeURIComponent(videoId)}`), {
    method: trimmed ? "PUT" : "DELETE",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    ...(trimmed ? { body: JSON.stringify({ comment: trimmed }) } : {}),
  });
  if (!response.ok) throw new Error(await readApiError(response));
}

export async function saveTagMergeDecisions(decisions: TagMergeDecisionStore) {
  const response = await fetch(createApiUrl("tag-merge-decisions"), {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify(decisions),
  });
  if (!response.ok) throw new Error(await readApiError(response));
}

export async function savePlayerVideoStats(videoId: string, stats: VideoStatsStore[string]) {
  const response = await fetch(createApiUrl(`stats/${encodeURIComponent(videoId)}`), {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify(stats),
  });
  if (!response.ok) throw new Error(await readApiError(response));
}

export async function savePlayerWatchActivity(activity: WatchActivityItem) {
  const response = await fetch(createApiUrl("watch-activity"), {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify(activity),
  });
  if (!response.ok) throw new Error(await readApiError(response));
}

export async function savePlayerVideoHighlights(videoId: string, highlights: VideoHighlightSegment[]) {
  const response = await fetch(createApiUrl(`highlights/${encodeURIComponent(videoId)}`), {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({ highlights }),
  });
  if (!response.ok) throw new Error(await readApiError(response));
}

export async function savePlayerVideoEditSegments(videoId: string, segments: VideoEditSegment[]) {
  const response = await fetch(createApiUrl(`edit-segments/${encodeURIComponent(videoId)}`), {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({ segments }),
  });
  if (!response.ok) throw new Error(await readApiError(response));
}

export async function savePlayerPreference<K extends keyof PlayerPreferences>(key: K, value: PlayerPreferences[K]) {
  const response = await fetch(createApiUrl(`preferences/${encodeURIComponent(key)}`), {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({ value }),
  });
  if (!response.ok) throw new Error(await readApiError(response));
}

export async function savePlayerSetting<K extends keyof PlayerPersistentSettings>(key: K, value: PlayerPersistentSettings[K]) {
  const response = await fetch(createApiUrl(`settings/${encodeURIComponent(key)}`), {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({ value }),
  });
  if (!response.ok) throw new Error(await readApiError(response));
}

async function readLegacyIndexedDbThumbnails() {
  if (!("indexedDB" in window)) return [];
  const database = await openSharedRecentFolderDatabase();
  if (!database.objectStoreNames.contains(LEGACY_THUMBNAIL_STORE_NAME)) {
    return [];
  }

  return new Promise<Array<{ key: string; blob: Blob }>>((resolve, reject) => {
    const transaction = database.transaction(LEGACY_THUMBNAIL_STORE_NAME, "readonly");
    const store = transaction.objectStore(LEGACY_THUMBNAIL_STORE_NAME);
    const keysRequest = store.getAllKeys();
    const valuesRequest = store.getAll();
    let keys: IDBValidKey[] = [];
    let values: unknown[] = [];

    keysRequest.onsuccess = () => {
      keys = keysRequest.result;
    };
    valuesRequest.onsuccess = () => {
      values = valuesRequest.result;
    };
    transaction.oncomplete = () => {
      resolve(
        keys.flatMap((key, index) => {
          const value = values[index];
          return typeof key === "string" && value instanceof Blob ? [{ key, blob: value }] : [];
        }),
      );
    };
    transaction.onerror = () => {
      reject(transaction.error);
    };
  });
}

async function clearLegacyIndexedDbThumbnails() {
  const database = await openSharedRecentFolderDatabase();
  if (!database.objectStoreNames.contains(LEGACY_THUMBNAIL_STORE_NAME)) {
    return;
  }

  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction(LEGACY_THUMBNAIL_STORE_NAME, "readwrite");
    transaction.objectStore(LEGACY_THUMBNAIL_STORE_NAME).clear();
    transaction.oncomplete = () => {
      resolve();
    };
    transaction.onerror = () => {
      reject(transaction.error);
    };
  });
}

export async function migrateLegacyCachedThumbnailsToLocalData() {
  const entries = await readLegacyIndexedDbThumbnails();
  if (!entries.length) return 0;

  for (const { key, blob } of entries) {
    const response = await fetch(createApiUrl(`thumbnails/${encodeURIComponent(createThumbnailId("global", key))}`), {
      method: "PUT",
      headers: { "Content-Type": blob.type || "application/octet-stream" },
      body: blob,
    });
    if (!response.ok) throw new Error(await readApiError(response));
  }

  await clearLegacyIndexedDbThumbnails();
  return entries.length;
}

export async function writeRecentFolderHandle(directory: FileSystemDirectoryHandle) {
  if (!("indexedDB" in window)) return;
  await runObjectStoreRequest<IDBValidKey>(RECENT_FOLDER_STORE_NAME, "readwrite", (store) =>
    store.put(directory, RECENT_FOLDER_KEY),
  );
}

export async function clearRecentFolderHandle() {
  if (!("indexedDB" in window)) return;
  await runObjectStoreRequest<undefined>(RECENT_FOLDER_STORE_NAME, "readwrite", (store) =>
    store.delete(RECENT_FOLDER_KEY),
  );
}

export type StoredVideoMediaRootDirectory = {
  rootId: string;
  directory: FileSystemDirectoryHandle;
};

// 目录句柄只能留在浏览器里（不可 JSON 化），所以它和看图媒体库一样进 IndexedDB。
// 只有"用户亲自选过目录"的媒体库才有句柄：旧配置里的浏览器媒体库没有，
// 它被重新选中时由用户裁决，但不会因此获得身份（见 src/mediaRootDirectoryIdentity.ts）。
export async function readVideoMediaRootDirectories(): Promise<StoredVideoMediaRootDirectory[]> {
  if (!("indexedDB" in window)) return [];
  const stored = await runObjectStoreRequest<unknown>(RECENT_FOLDER_STORE_NAME, "readonly", (store) =>
    store.get(VIDEO_MEDIA_ROOT_HANDLES_KEY),
  );
  if (!Array.isArray(stored)) return [];
  return stored.flatMap((entry) => {
    if (!entry || typeof entry !== "object") return [];
    const rootId = typeof (entry as { rootId?: unknown }).rootId === "string"
      ? ((entry as { rootId: string }).rootId).trim()
      : "";
    const directory = (entry as { directory?: FileSystemDirectoryHandle }).directory;
    if (!rootId || directory?.kind !== "directory") return [];
    return [{ rootId, directory }];
  });
}

export async function writeVideoMediaRootDirectories(entries: StoredVideoMediaRootDirectory[]) {
  if (!("indexedDB" in window)) return;
  await runObjectStoreRequest<IDBValidKey>(RECENT_FOLDER_STORE_NAME, "readwrite", (store) =>
    store.put(entries, VIDEO_MEDIA_ROOT_HANDLES_KEY),
  );
}

export async function readPhotoAlbumFolderHandle() {
  if (!("indexedDB" in window)) return null;
  return (await runObjectStoreRequest<FileSystemDirectoryHandle | undefined>(
    RECENT_FOLDER_STORE_NAME,
    "readonly",
    (store) => store.get(PHOTO_ALBUM_FOLDER_KEY),
  )) ?? null;
}

export async function clearPhotoAlbumFolderHandle() {
  if (!("indexedDB" in window)) return;
  await runObjectStoreRequest<undefined>(RECENT_FOLDER_STORE_NAME, "readwrite", (store) =>
    store.delete(PHOTO_ALBUM_FOLDER_KEY),
  );
}

function parsePhotoAlbumLibraryRoots(source: unknown) {
  if (!Array.isArray(source)) return [];
  return source.flatMap((entry) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return [];
    const root = entry as Partial<PhotoAlbumLibraryRoot>;
    const id = typeof root.id === "string" ? root.id.trim() : "";
    const label = typeof root.label === "string" ? root.label.trim() : "";
    const basename = typeof root.basename === "string" ? root.basename.trim() : "";
    if (!id || !label || !basename) return [];
    return [{
      id,
      label,
      basename,
      directory: root.directory?.kind === "directory" ? root.directory : undefined,
      createdAt: typeof root.createdAt === "number" && Number.isFinite(root.createdAt) ? root.createdAt : 0,
    }];
  });
}

export async function writePhotoAlbumLibraryRoots(roots: PhotoAlbumLibraryRoot[]) {
  if (!("indexedDB" in window)) return;
  await runObjectStoreRequest<IDBValidKey>(RECENT_FOLDER_STORE_NAME, "readwrite", (store) =>
    store.put(roots, PHOTO_ALBUM_FOLDERS_KEY),
  );
}

export async function readPhotoAlbumLibraryRoots(): Promise<PhotoAlbumLibraryRoot[]> {
  if (!("indexedDB" in window)) return [];
  const stored = await runObjectStoreRequest<unknown>(RECENT_FOLDER_STORE_NAME, "readonly", (store) =>
    store.get(PHOTO_ALBUM_FOLDERS_KEY),
  );
  const roots = parsePhotoAlbumLibraryRoots(stored);
  if (roots.length) return roots;

  const legacyDirectory = await readPhotoAlbumFolderHandle();
  if (!legacyDirectory) return [];
  const legacyLabel = legacyDirectory.name || "看图";
  const migratedRoot: PhotoAlbumLibraryRoot = {
    id: `browser-photo:${sanitizeLibraryName(legacyLabel)}-${hashString(legacyLabel)}`,
    label: legacyLabel,
    basename: legacyDirectory.name,
    directory: legacyDirectory,
    createdAt: Date.now(),
  };
  await writePhotoAlbumLibraryRoots([migratedRoot]);
  await clearPhotoAlbumFolderHandle();
  return [migratedRoot];
}

export async function hasDirectoryWritePermission(directory: FileSystemDirectoryHandle) {
  const descriptor = { mode: "readwrite" as const };
  const currentPermission = await directory.queryPermission?.(descriptor);
  return currentPermission === undefined || currentPermission === "granted";
}
