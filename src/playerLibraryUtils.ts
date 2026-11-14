import {
  collator,
  defaultPlayerPreferences,
  IGNORED_VIDEO_BASENAMES,
  MIN_LOCAL_VIDEO_SIZE_BYTES,
  PHOTO_EXTENSIONS,
  SUBTITLE_EXTENSIONS,
  VIDEO_EXTENSIONS,
} from "./playerConstants";
import { fnv1aBase36 } from "../shared/hashUtils.mjs";
import { createGlobalVideoId as createGlobalVideoIdShared, parseGlobalVideoId as parseGlobalVideoIdShared } from "../shared/mediaIdentity.mjs";
import { findVideoArtworkName as findVideoArtworkNameCore } from "./videoArtworkCore.mjs";
import { extractFilenameAvid, normalizeAvidKey } from "./videoAvidCore.mjs";
import type { MediaCollection, PersistedEmbeddedSubtitle, PlayerDataStore, PlayerLibraryMetadata, VideoItem } from "./playerTypes";
import { createVideoStatsKey } from "./videoStatsKey";
import { createWatchActivityKey } from "./watchActivityInsights";

type FileFingerprint = Pick<File, "size" | "lastModified">;
type LibraryDirectory = { name: string };
const defaultPlayerPreferencesJson = JSON.stringify(defaultPlayerPreferences);

export function hasExtension(name: string, extensions: Set<string>) {
  const dotIndex = name.lastIndexOf(".");
  if (dotIndex < 0) return false;
  return extensions.has(name.slice(dotIndex).toLowerCase());
}

export function isVideoFile(name: string) {
  return hasExtension(name, VIDEO_EXTENSIONS);
}

export function isIgnoredVideoFile(name: string) {
  const fileName = name.split(/[\\/]/).pop() || name;
  const dotIndex = fileName.lastIndexOf(".");
  const baseName = dotIndex >= 0 ? fileName.slice(0, dotIndex) : fileName;
  return IGNORED_VIDEO_BASENAMES.has(baseName.toLowerCase());
}

export function shouldFilterLocalVideoFile(name: string, size: number) {
  return size < MIN_LOCAL_VIDEO_SIZE_BYTES || isIgnoredVideoFile(name);
}

export function isObjectUrl(value: string) {
  return value.startsWith("blob:");
}

export function isSubtitleFile(name: string) {
  return hasExtension(name, SUBTITLE_EXTENSIONS);
}

export function isPhotoFile(name: string) {
  return hasExtension(name, PHOTO_EXTENSIONS);
}

export function findVideoArtworkName(videoName: string, fileNames: string[], suffix: "poster" | "fanart" | "thumb") {
  return findVideoArtworkNameCore(videoName, fileNames, suffix);
}

export function findVideoPosterName(videoName: string, fileNames: string[]) {
  return findVideoArtworkName(videoName, fileNames, "poster");
}

export function basePathOf(path: string) {
  const dotIndex = path.lastIndexOf(".");
  return dotIndex >= 0 ? path.slice(0, dotIndex).toLowerCase() : path.toLowerCase();
}

export function getSubtitlePathMatchPriority(videoPath: string, subtitlePath: string) {
  const videoBasePath = basePathOf(videoPath).replace(/\\/g, "/");
  const subtitleBasePath = basePathOf(subtitlePath).replace(/\\/g, "/");
  if (subtitleBasePath === `${videoBasePath}-translated`) return 0;
  if (subtitleBasePath === videoBasePath) return 1;
  return null;
}

export function createLegacyVideoId(relativePath: string, file: FileFingerprint) {
  return `${relativePath}|${file.size}|${file.lastModified}`;
}

export function createGlobalVideoId(rootId: string, relativePath: string, file: FileFingerprint) {
  // 格式本体在 shared/mediaIdentity.mjs：服务端生成同一个 id，多一段少一段就是"进度/标签全丢"。
  return createGlobalVideoIdShared(rootId, relativePath, file.size, file.lastModified);
}

export function createPhotoAlbumFolderId(rootId: string, relativePath: string) {
  return `${rootId}|${relativePath}`;
}

export function hashString(value: string) {
  // 本体在 shared/hashUtils.mjs（服务端同源）；媒体库 id / 看图库 id 用它，输出必须逐字节不变。
  return fnv1aBase36(value);
}

export function sanitizeLibraryName(name: string) {
  return (
    name
      .trim()
      .replace(/[^A-Za-z0-9._~-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || "library"
  );
}

export function createLibraryMetadata(directory: LibraryDirectory, media: MediaCollection): PlayerLibraryMetadata {
  const fingerprint = [
    directory.name,
    media.videos.length,
    ...media.videos
      .map((video) => `${video.relativePath}|${video.size}|${video.lastModified}`)
      .sort((a, b) => collator.compare(a, b)),
  ].join("\n");
  const id = `${sanitizeLibraryName(directory.name)}-${hashString(fingerprint)}`;
  return {
    id,
    name: directory.name,
    videoCount: media.videos.length,
    scannedFiles: media.scannedFiles,
    updatedAt: Date.now(),
  };
}

export function hasStoredData(store: PlayerDataStore) {
  return Boolean(
    Object.keys(store.progress).length ||
      store.favorites.length ||
      Object.keys(store.videoRatings).length ||
      Object.keys(store.videoComments).length ||
      Object.keys(store.videoTags).length ||
      Object.keys(store.actorProfiles).length ||
      Object.keys(store.actorTagDefinitions).length ||
      Object.keys(store.videoActorOverrides).length ||
      Object.keys(store.videoStats).length ||
      Object.keys(store.watchActivity).length ||
      Object.keys(store.tagMergeDecisions).length ||
      store.embeddedSubtitles.length ||
      Boolean(store.duplicateDetection) ||
      JSON.stringify(store.preferences) !== defaultPlayerPreferencesJson
  );
}

type VideoIdentity = Pick<VideoItem, "id" | "name" | "relativePath" | "size" | "lastModified" | "duration">;

function normalizeFingerprintPath(path: string) {
  return path.replace(/\\/g, "/").trim().normalize("NFKC").toLowerCase();
}

function basenameOf(path: string) {
  return normalizeFingerprintPath(path).split("/").filter(Boolean).pop() ?? "";
}

function fingerprintKey(relativePath: string, size: number, lastModified: number) {
  return `${normalizeFingerprintPath(relativePath)}|${Math.max(0, Math.floor(size))}|${Math.max(0, Math.round(lastModified))}`;
}

function basenameFingerprintKey(relativePath: string, size: number, lastModified: number) {
  return `${basenameOf(relativePath)}|${Math.max(0, Math.floor(size))}|${Math.max(0, Math.round(lastModified))}`;
}

function parseGlobalVideoId(id: string) {
  // 解析口径本体在 shared/mediaIdentity.mjs；这里只保留调用方需要的三个字段。
  const parsed = parseGlobalVideoIdShared(id);
  if (!parsed) return null;
  return { relativePath: parsed.relativePath, size: parsed.size, lastModified: parsed.lastModified };
}

function addUniqueMapping(map: Map<string, string | null>, key: string, id: string) {
  if (!key) return;
  map.set(key, map.has(key) ? null : id);
}

function movedVideoAvidKey(relativePath: string, size: number) {
  const avid = normalizeAvidKey(extractFilenameAvid(basenameOf(relativePath)) ?? "");
  if (!avid) return "";
  return `${avid}|${Math.max(0, Math.floor(size))}`;
}

/** 拆出统计键尾部的 `大小|修改时间`；其它形态返回 null（不认识就跳过，不猜）。 */
function parseVideoStatsKey(statsKey: string) {
  const modifiedSeparator = statsKey.lastIndexOf("|");
  const sizeSeparator = modifiedSeparator > 0 ? statsKey.lastIndexOf("|", modifiedSeparator - 1) : -1;
  if (sizeSeparator <= 0) return null;
  const size = Number(statsKey.slice(sizeSeparator + 1, modifiedSeparator));
  const lastModified = Number(statsKey.slice(modifiedSeparator + 1));
  if (!Number.isFinite(size) || !Number.isFinite(lastModified)) return null;
  return { size: Math.max(0, Math.floor(size)), lastModified: Math.max(0, Math.round(lastModified)) };
}

/** 由影片 id 反推它在 `videoStats` 里的键（名称取相对路径的最后一段）。 */
function videoStatsKeyFromVideoId(videoId: string) {
  const parsed = parseGlobalVideoId(videoId);
  if (!parsed) return "";
  return createVideoStatsKey({
    name: basenameOf(parsed.relativePath),
    size: parsed.size,
    lastModified: parsed.lastModified,
  });
}

function migrateVideoStatsById(stats: PlayerDataStore["videoStats"], oldId: string, newId: string) {
  const oldStatsKey = videoStatsKeyFromVideoId(oldId);
  const newStatsKey = videoStatsKeyFromVideoId(newId);
  if (!oldStatsKey || !newStatsKey || oldStatsKey === newStatsKey) return stats;
  if (stats[oldStatsKey] === undefined || stats[newStatsKey] !== undefined) return stats;
  return { ...stats, [newStatsKey]: stats[oldStatsKey] };
}

function buildUniqueVideoMapping(videos: VideoIdentity[]) {
  const exact = new Map<string, string | null>();
  const basename = new Map<string, string | null>();
  const avid = new Map<string, VideoIdentity[]>();
  videos.forEach((video) => {
    addUniqueMapping(exact, fingerprintKey(video.relativePath, video.size, video.lastModified), video.id);
    addUniqueMapping(basename, basenameFingerprintKey(video.relativePath || video.name, video.size, video.lastModified), video.id);
    const key = movedVideoAvidKey(video.name || video.relativePath, video.size);
    if (!key) return;
    const candidates = avid.get(key) ?? [];
    if (!candidates.some((candidate) => candidate.id === video.id)) candidates.push(video);
    avid.set(key, candidates);
  });
  return { exact, basename, avid };
}

function resolveMovedVideoId(
  id: string,
  mapping: ReturnType<typeof buildUniqueVideoMapping>,
  duration?: number,
) {
  const parsed = parseGlobalVideoId(id);
  if (!parsed) return null;
  const exactMatch = mapping.exact.get(fingerprintKey(parsed.relativePath, parsed.size, parsed.lastModified));
  if (exactMatch) return exactMatch === id ? null : exactMatch;
  const basenameMatch = mapping.basename.get(basenameFingerprintKey(parsed.relativePath, parsed.size, parsed.lastModified));
  if (basenameMatch) return basenameMatch === id ? null : basenameMatch;

  // 跨目录改名时路径和 basename 都会变，只能按“番号 + 大小”找；
  // 同番号同大小有多版本时再用播放进度里的时长收窄，绝不盲猜。
  const candidates = (mapping.avid.get(movedVideoAvidKey(parsed.relativePath, parsed.size)) ?? [])
    .filter((candidate) => candidate.id !== id);
  if (candidates.length === 1) return candidates[0].id;
  if (candidates.length > 1 && Number.isFinite(duration)) {
    const byDuration = candidates.filter(
      (candidate) => Number.isFinite(candidate.duration) && Math.abs(Number(candidate.duration) - Number(duration)) < 1,
    );
    if (byDuration.length === 1) return byDuration[0].id;
  }
  return null;
}

function migrateEmbeddedSubtitles(
  subtitles: PersistedEmbeddedSubtitle[],
  mapping: ReturnType<typeof buildUniqueVideoMapping>,
) {
  let didMigrate = false;
  const existingKeys = new Set(subtitles.map((subtitle) => `${subtitle.videoId}:${subtitle.embeddedTrack.streamIndex}`));
  const nextSubtitles = [...subtitles];

  subtitles.forEach((subtitle) => {
    const nextVideoId = resolveMovedVideoId(subtitle.videoId, mapping);
    if (!nextVideoId) return;
    const key = `${nextVideoId}:${subtitle.embeddedTrack.streamIndex}`;
    if (existingKeys.has(key)) return;
    existingKeys.add(key);
    nextSubtitles.push({ ...subtitle, videoId: nextVideoId });
    didMigrate = true;
  });

  return { subtitles: nextSubtitles, didMigrate };
}

export function migrateMovedVideoData(store: PlayerDataStore, targetVideos: VideoIdentity[]) {
  if (!targetVideos.length || !hasStoredData(store)) return store;

  const mapping = buildUniqueVideoMapping(targetVideos);
  let didMigrate = false;

  // 播放统计按“文件名 + 大小 + 修改时间”记账（见 videoStatsKey.ts），改名会换键。
  // 同一份文件的大小与修改时间不变，所以按这两项对齐到新影片的统计键；同指纹对应多部影片时不猜。
  const statsKeyByFingerprint = new Map<string, string | null>();
  targetVideos.forEach((video) => {
    const fingerprint = `${Math.max(0, Math.floor(video.size))}|${Math.max(0, Math.round(video.lastModified))}`;
    const statsKey = createVideoStatsKey(video);
    statsKeyByFingerprint.set(fingerprint, statsKeyByFingerprint.has(fingerprint) ? null : statsKey);
  });
  const nextVideoStats = { ...store.videoStats };
  Object.entries(store.videoStats).forEach(([statsKey, stats]) => {
    const parsed = parseVideoStatsKey(statsKey);
    if (!parsed) return;
    const nextStatsKey = statsKeyByFingerprint.get(`${parsed.size}|${parsed.lastModified}`);
    if (!nextStatsKey || nextStatsKey === statsKey || nextVideoStats[nextStatsKey] !== undefined) return;
    nextVideoStats[nextStatsKey] = stats;
    didMigrate = true;
  });

  const nextProgress = { ...store.progress };
  Object.entries(store.progress).forEach(([videoId, progress]) => {
    const nextVideoId = resolveMovedVideoId(videoId, mapping, progress.duration);
    if (nextVideoId && !nextProgress[nextVideoId]) {
      nextProgress[nextVideoId] = progress;
      didMigrate = true;
    }
  });

  const favoriteIds = new Set(store.favorites);
  store.favorites.forEach((videoId) => {
    const nextVideoId = resolveMovedVideoId(videoId, mapping);
    if (nextVideoId && !favoriteIds.has(nextVideoId)) {
      favoriteIds.add(nextVideoId);
      didMigrate = true;
    }
  });

  const nextVideoTags = { ...store.videoTags };
  Object.entries(store.videoTags).forEach(([videoId, tags]) => {
    const nextVideoId = resolveMovedVideoId(videoId, mapping);
    if (nextVideoId && !nextVideoTags[nextVideoId]) {
      nextVideoTags[nextVideoId] = tags;
      didMigrate = true;
    }
  });

  const nextVideoActorOverrides = { ...store.videoActorOverrides };
  Object.entries(store.videoActorOverrides).forEach(([videoId, override]) => {
    const nextVideoId = resolveMovedVideoId(videoId, mapping);
    if (nextVideoId && !nextVideoActorOverrides[nextVideoId]) {
      nextVideoActorOverrides[nextVideoId] = override;
      didMigrate = true;
    }
  });

  const nextVideoRatings = { ...store.videoRatings };
  Object.entries(store.videoRatings).forEach(([videoId, rating]) => {
    const nextVideoId = resolveMovedVideoId(videoId, mapping);
    if (nextVideoId && nextVideoRatings[nextVideoId] === undefined) {
      nextVideoRatings[nextVideoId] = rating;
      didMigrate = true;
    }
  });

  const nextVideoComments = { ...store.videoComments };
  Object.entries(store.videoComments).forEach(([videoId, comment]) => {
    const nextVideoId = resolveMovedVideoId(videoId, mapping);
    if (nextVideoId && !nextVideoComments[nextVideoId]) {
      nextVideoComments[nextVideoId] = comment;
      didMigrate = true;
    }
  });

  const nextVideoHighlights = { ...store.videoHighlights };
  Object.entries(store.videoHighlights).forEach(([videoId, highlights]) => {
    const nextVideoId = resolveMovedVideoId(videoId, mapping);
    if (nextVideoId && nextVideoHighlights[nextVideoId] === undefined) {
      nextVideoHighlights[nextVideoId] = highlights;
      didMigrate = true;
    }
  });

  const nextVideoEditSegments = { ...store.videoEditSegments };
  Object.entries(store.videoEditSegments).forEach(([videoId, segments]) => {
    const nextVideoId = resolveMovedVideoId(videoId, mapping);
    if (nextVideoId && nextVideoEditSegments[nextVideoId] === undefined) {
      nextVideoEditSegments[nextVideoId] = segments;
      didMigrate = true;
    }
  });

  const nextWatchActivity = { ...store.watchActivity };
  Object.values(store.watchActivity).forEach((activity) => {
    const nextVideoId = resolveMovedVideoId(activity.videoId, mapping);
    if (!nextVideoId) return;
    const nextKey = createWatchActivityKey(activity.date, nextVideoId);
    if (nextWatchActivity[nextKey]) return;
    nextWatchActivity[nextKey] = { ...activity, videoId: nextVideoId };
    didMigrate = true;
  });

  const { subtitles: nextEmbeddedSubtitles, didMigrate: didMigrateSubtitles } = migrateEmbeddedSubtitles(
    store.embeddedSubtitles,
    mapping,
  );
  didMigrate ||= didMigrateSubtitles;

  return didMigrate
    ? {
        ...store,
        progress: nextProgress,
        favorites: Array.from(favoriteIds),
        videoRatings: nextVideoRatings,
        videoComments: nextVideoComments,
        videoHighlights: nextVideoHighlights,
        videoEditSegments: nextVideoEditSegments,
        videoTags: nextVideoTags,
        videoActorOverrides: nextVideoActorOverrides,
        watchActivity: nextWatchActivity,
        videoStats: nextVideoStats,
        embeddedSubtitles: nextEmbeddedSubtitles,
      }
    : store;
}

export function migrateVideoDataById(store: PlayerDataStore, oldId: string, newId: string) {
  if (!oldId || !newId || oldId === newId) return store;
  const copy = <T extends Record<string, unknown>>(value: T) => ({ ...value, ...(value[oldId] !== undefined && value[newId] === undefined ? { [newId]: value[oldId] } : {}) });
  const favorites = store.favorites.includes(oldId) && !store.favorites.includes(newId)
    ? [...store.favorites, newId]
    : store.favorites;
  const watchActivity = Object.values(store.watchActivity).reduce<PlayerDataStore["watchActivity"]>((activities, item) => {
    const migratedItem = item.videoId === oldId ? { ...item, videoId: newId } : item;
    const key = createWatchActivityKey(migratedItem.date, migratedItem.videoId);
    const existing = activities[key];
    activities[key] = existing ? {
      ...migratedItem,
      watchedSeconds: Math.max(existing.watchedSeconds, migratedItem.watchedSeconds),
      playCount: Math.max(existing.playCount, migratedItem.playCount),
      completedCount: Math.max(existing.completedCount, migratedItem.completedCount),
      emissionCount: Math.max(existing.emissionCount, migratedItem.emissionCount),
      updatedAt: Math.max(existing.updatedAt, migratedItem.updatedAt),
    } : migratedItem;
    return activities;
  }, {});
  return {
    ...store,
    progress: copy(store.progress),
    favorites,
    videoTags: copy(store.videoTags),
    videoActorOverrides: copy(store.videoActorOverrides),
    videoRatings: copy(store.videoRatings),
    videoComments: copy(store.videoComments),
    videoHighlights: copy(store.videoHighlights),
    videoEditSegments: copy(store.videoEditSegments),
    watchActivity,
    videoStats: migrateVideoStatsById(store.videoStats, oldId, newId),
    embeddedSubtitles: store.embeddedSubtitles.map((item) => item.videoId === oldId ? { ...item, videoId: newId } : item),
  };
}
