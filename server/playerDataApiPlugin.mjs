import { mkdir, readFile, rename, rm, rmdir, stat, writeFile, lstat, realpath } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";
import {
  classifyMediaProbe,
  createCompatibleMediaUrl,
  createNeedsLocalPathPlayability,
  getCachedCompatibleMedia,
  probeMediaFile,
  remuxCompatibleMedia,
  selectCompatibleMediaVideoEncoder,
  transcodeCompatibleMedia,
  resolveCompatibleMediaPath,
} from "./mediaCompatibility.mjs";
import { assertMontageMediaRoot, createHighlightMontage } from "./highlightMontage.mjs";
import {
  buildCleanupBrowse,
  buildCleanupInventory,
  cleanupConfirmationTtlMs,
  createCleanupConfirmationStore,
  createCleanupDownloadStateResolver,
  dedupeCleanupSelectionByRealPath,
  markCleanupContentChanged,
  matchesCleanupSelectionVersion,
  matchesInventoryId,
  openCleanupDirectory,
  resolveCleanupSelection,
  revealCleanupEntry,
  shouldRejectCleanupSelection,
  summarizeCleanupSelection,
  verifyCleanupEntry,
} from "./libraryCleanup.mjs";
import { createCleanupTaskController } from "./libraryCleanupTask.mjs";
import {
  assertLadaMediaRoot,
  createLadaCapabilitiesLoader,
  detectLadaExecutable,
  restoreVideoWithLada,
} from "./ladaRestoration.mjs";
import {
  ensureFileExists,
  deleteConfiguredPhotoAlbum,
  findTranslatedSubtitle,
  normalizeMediaRoots as normalizeMediaRootsFromConfig,
  removeMediaRoot as removeMediaRootFromConfig,
  resolveImagePreviewSourcePath as resolveImagePreviewSourcePathFromConfig,
  resolveMediaPath as resolveMediaPathFromConfig,
  resolvePhotoPath as resolvePhotoPathFromConfig,
  resolveVideoPath as resolveVideoPathFromConfig,
  scanConfiguredPhotoAlbums,
  scanConfiguredMediaRoots,
  updateMediaRootInfo as updateMediaRootInfoInConfig,
  updateMediaRootLocalPath as updateMediaRootLocalPathInConfig,
  upsertMediaRoot as upsertMediaRootInConfig,
} from "./mediaRoots.mjs";
import {
  createDanmakuComment,
  createDanmakuSourceId,
  dedupeDanmakuComments,
  parseDanmakuUrl,
} from "../src/danmakuUtils";
import { parseAiJsonObject } from "./aiResponseUtils.mjs";
import {
  createProgressRecapCache,
  createSubtitleAnswerCache,
  createSubtitleSummaryCache,
  writeCachedAiStreamResult,
} from "./aiStreamCache.mjs";
import { scoreDuplicateNameSimilarityWithAi, suggestTagMergeWithAi } from "./aiLibraryService.mjs";
import { resolveCommandIntentWithAi } from "./aiCommandService.mjs";
import {
  createBangumiMatchResult,
  normalizeBangumiMatchPayload,
  normalizeBangumiSearchPayload,
  normalizeBangumiTitle,
  publicBangumiCandidate,
} from "./bangumiMatchUtils.mjs";
import { requestBangumiJson } from "./bangumiClient.mjs";
import { createBilibiliDanmakuService } from "./bilibiliDanmaku.mjs";
import { createBahamutDanmakuService } from "./bahamutDanmaku.mjs";
import { clearLocalCacheItems, createCacheStatus as createLocalCacheStatus, createDanmakuSourcesStats } from "./cacheStatus.mjs";
import { callDeepSeek, chunkText, streamDeepSeek } from "./deepSeekClient.mjs";
import { createEmbeddedSubtitleService } from "./embeddedSubtitles.mjs";
import { hashValue } from "./hashUtils.mjs";
import { sendBlob, sendJson, sendMediaFile, sendNdjson, sendSerializedJson, writeStreamEvent } from "./httpResponses.mjs";
import { readJsonFile, writeJsonFile } from "./jsonFiles.mjs";
import { createPublicLocalConfig, defaultAppConfig } from "./localConfig.mjs";
import { createMediaProcessingTaskApi, createMediaProcessingTaskManager } from "./mediaProcessingTask.mjs";
import { normalizeMediaProcessingConcurrency } from "./mediaProcessingQueuePolicy.mjs";
import { recoverMediaProcessingTask } from "./mediaProcessingTaskRecovery.mjs";
import { detectTools, killActiveChildProcessesSync, runProcess, terminateActiveChildProcesses } from "./processRunner.mjs";
import { formatRemoteFetchError, requestExternalJson, requestExternalText } from "./remoteFetch.mjs";
import { ApiError, createApiError, parseJsonBody, readBody, sanitizeStorageId } from "./requestUtils.mjs";
import { LocalDataSqliteStore, databaseCacheGroupDefinitions, photoAlbumScanCacheGroupDefinition } from "./sqliteStorage.mjs";
import { BoundedLruCache } from "./boundedLruCache.mjs";
import { createPlayerDeferredData, createPlayerStartupData } from "./playerDataViews.mjs";
import { createVideoThumbnailService } from "./videoThumbnailService.mjs";
import { createImagePreviewCacheId, createImagePreviewService } from "./imagePreviewService.mjs";
import { createThumbnailMemoryCache } from "./thumbnailMemoryCache.mjs";
import { createMosaicStore } from "./mosaicStore.mjs";
import { createRecommendationFeedService } from "./recommendationFeed.mjs";
import { createThunderDownloadMonitor } from "./thunderDownloadMonitor.mjs";
import { buildLibraryVideoIndex } from "./downloadLibraryMatch.mjs";
import { createCastService, CastServiceError } from "./casting/castService.mjs";
import { createCastEnhancementCapabilitiesLoader } from "./casting/castEnhancementCapabilities.mjs";
import { prepareCastEnhancementShaders } from "./casting/castEnhancementShaders.mjs";
import {
  createInferredVideoVersionRelationGroups,
  mergeVideoVersionRelationGroups,
  normalizeVideoVersionRelationGroup,
  createVideoVersionRelationGroupId,
  parseVideoVersion,
} from "./videoVersionRelations.mjs";

// 参数化路由模式集中在模块顶层：正则只编译一次，且 middleware 中按需惰性匹配
// （静态路径路由完全不执行正则；参数路由只执行到命中的那一条为止）。
const routePatterns = {
  library: /^\/api\/player-data\/libraries\/([^/]+)$/,
  thumbnailGenerate: /^\/api\/player-data\/thumbnails\/([^/]+)\/generate$/,
  thumbnail: /^\/api\/player-data\/thumbnails\/([^/]+)$/,
  actorCover: /^\/api\/player-data\/actor-covers\/([^/]+)$/,
  mosaicAsset: /^\/api\/mosaics\/([^/]+)\/(target|preview)$/,
  mosaicProject: /^\/api\/mosaics\/([^/]+)$/,
  media: /^\/api\/media\/([^/]+)\/(.+)$/,
  compatibleMedia: /^\/api\/media-compatible\/([a-f0-9]{64})\.mp4$/,
  progress: /^\/api\/player-data\/progress\/(.+)$/,
  favorite: /^\/api\/player-data\/favorites\/(.+)$/,
  tags: /^\/api\/player-data\/tags\/(.+)$/,
  rating: /^\/api\/player-data\/ratings\/(.+)$/,
  comment: /^\/api\/player-data\/comments\/(.+)$/,
  stats: /^\/api\/player-data\/stats\/(.+)$/,
  highlights: /^\/api\/player-data\/highlights\/(.+)$/,
  editSegments: /^\/api\/player-data\/edit-segments\/(.+)$/,
  preference: /^\/api\/player-data\/preferences\/([^/]+)$/,
  setting: /^\/api\/player-data\/settings\/([^/]+)$/,
  danmakuSelection: /^\/api\/player-data\/danmaku-selection\/(.+)$/,
  videoVersionRelationGroup: /^\/api\/player-data\/video-version-relations\/([^/]+)$/,
  videoVersionRelationMember: /^\/api\/player-data\/video-version-relations\/([^/]+)\/members\/(.+)$/,
  photoAlbumProgress: /^\/api\/photo-albums\/progress\/(.+)$/,
  photoAlbumFavorite: /^\/api\/photo-albums\/favorites\/(.+)$/,
  photoAlbumCover: /^\/api\/photo-albums\/cover\/(.+)$/,
  castSession: /^\/api\/cast\/sessions\/([^/]+)$/,
  castMediaToken: /^\/api\/cast\/media-tokens\/([^/]+)$/,
  photoAlbumTags: /^\/api\/photo-albums\/tags\/(.+)$/,
  photoAlbumScanImages: /^\/api\/photo-albums\/scan-cache\/albums\/(.+)\/images$/,
  photoAlbumScanAlbum: /^\/api\/photo-albums\/scan-cache\/albums\/(.+)$/,
};

let dataRoot;
let librariesRoot;
let thumbnailsRoot;
let actorCoversRoot;
let mosaicsRoot;
let photoAlbumsRoot;
let embeddedSubtitlesRoot;
let imagePreviewsRoot;
let compatibleMediaRoot;
let castingRoot;
let castSegmentsRoot;
let castWorkingRoot;
let danmakuSourcesRoot;
let aiRoot;
let bangumiMatchesRoot;
let indexPath;
let globalDataPath;
let appConfigPath;
let localDataStore;
let bilibiliDanmaku;
let bahamutDanmaku;
let embeddedSubtitles;
let mosaicStore;

const serverPhotoAlbumCacheRootId = "server-photo-albums";
const serverPhotoAlbumCacheRootName = "媒体库看图";

function initializeApiServices(projectRoot) {
  dataRoot = path.resolve(projectRoot, ".local-web-player-data");
  librariesRoot = path.join(dataRoot, "libraries");
  thumbnailsRoot = path.join(dataRoot, "thumbnails");
  actorCoversRoot = path.join(dataRoot, "actor-covers");
  mosaicsRoot = path.join(dataRoot, "mosaics");
  photoAlbumsRoot = path.join(dataRoot, "photo-albums");
  embeddedSubtitlesRoot = path.join(dataRoot, "subtitles");
  imagePreviewsRoot = path.join(dataRoot, "image-previews");
  compatibleMediaRoot = path.join(dataRoot, "compatible-media");
  castingRoot = path.join(dataRoot, "casting");
  castSegmentsRoot = path.join(castingRoot, "segments");
  castWorkingRoot = path.join(castingRoot, "work");
  const danmakuRoot = path.join(dataRoot, "danmaku");
  danmakuSourcesRoot = path.join(danmakuRoot, "sources");
  aiRoot = path.join(dataRoot, "ai");
  const bangumiRoot = path.join(dataRoot, "bangumi");
  bangumiMatchesRoot = path.join(bangumiRoot, "matches");
  indexPath = path.join(dataRoot, "index.json");
  globalDataPath = path.join(dataRoot, "global.json");
  appConfigPath = path.resolve(projectRoot, "config", "app.json");
  localDataStore = new LocalDataSqliteStore({ dataRoot, librariesRoot, photoAlbumsRoot, indexPath, globalDataPath });
  mosaicStore = createMosaicStore(mosaicsRoot);
  bilibiliDanmaku = createBilibiliDanmakuService({
    createDanmakuComment,
    dedupeDanmakuComments,
    formatRemoteFetchError,
    requestExternalJson,
    requestExternalText,
  });
  bahamutDanmaku = createBahamutDanmakuService({
    createDanmakuComment,
    dedupeDanmakuComments,
    formatRemoteFetchError,
    requestExternalJson,
    requestExternalText,
  });
  embeddedSubtitles = createEmbeddedSubtitleService({
    cacheRoot: embeddedSubtitlesRoot,
    resolveVideoPath: resolveVideoPathFromConfig,
    ensureFileExists,
    runProcess,
    hashValue,
    readTextFile,
  });
}

async function readTextFile(filePath, fallback = null) {
  try {
    return await readFile(filePath, "utf8");
  } catch {
    return fallback;
  }
}

function createDanmakuSourcePath(sourceId, options = {}) {
  const encodedName = `${encodeURIComponent(sourceId)}.json`;
  return path.join(danmakuSourcesRoot, options.legacy ? `${sourceId}.json` : encodedName);
}

function createCacheStatusDefinitions(thumbnailMemoryStats = { entries: 0, bytes: 0 }) {
  return [
    {
      id: "bangumi-matches",
      label: "Bangumi 匹配",
      path: bangumiMatchesRoot,
      storage: "disk",
      countKind: "files",
      note: "追番模式里影片与 Bangumi 条目的匹配结果：清除后按需重新匹配。",
    },
    { id: "global", label: "全局播放数据", path: globalDataPath, clearable: false, storage: "disk", countKind: "files", note: "旧版全局数据文件：迁移进数据库后仅作后备，不清除。" },
    { id: "libraries", label: "播放数据", path: librariesRoot, clearable: false, storage: "disk", countKind: "files", note: "旧版分库数据文件：迁移进数据库后仅作后备，不清除。" },
    {
      id: "thumbnails",
      label: "视频缩略图",
      path: thumbnailsRoot,
      storage: "disk",
      countKind: "files",
      note: "影片卡片与继续观看的缩略图；同时占用服务端内存缓存，清除后下次浏览自动重建。",
      memoryBytes: thumbnailMemoryStats.bytes,
      memoryEntries: thumbnailMemoryStats.entries,
      memoryHits: thumbnailMemoryStats.hits ?? 0,
      memoryMisses: thumbnailMemoryStats.misses ?? 0,
      memoryCoalesced: thumbnailMemoryStats.coalesced ?? 0,
      memoryDiskReads: thumbnailMemoryStats.diskReads ?? 0,
    },
    {
      id: "actor-covers",
      label: "演员封面",
      path: actorCoversRoot,
      storage: "disk",
      countKind: "files",
      clearable: false,
      note: "从影片画面或同名图片生成的演员封面：只能在演员视图里单独更换，不支持整目录清除。",
    },
    {
      id: "mosaics",
      label: "千图作品",
      path: mosaicsRoot,
      storage: "disk",
      countKind: "files",
      clearable: false,
      note: "已保存的千图成像作品与素材：属于用户作品，需在千图页逐个删除。",
    },
    {
      id: "photo-albums",
      label: "看图数据",
      path: photoAlbumsRoot,
      storage: "disk",
      countKind: "files",
      clearable: false,
      note: "看图媒体库的封面与本地数据：清除需要在看图媒体库管理里操作。",
    },
    {
      ...photoAlbumScanCacheGroupDefinition,
      path: `${path.basename(localDataStore.databasePath)} · ${photoAlbumScanCacheGroupDefinition.tables.length} 张表`,
      storage: "database",
      countKind: "rows",
      clearable: false,
      note: `${photoAlbumScanCacheGroupDefinition.note} 没有独立文件可删，因此在看图媒体库管理里刷新重建。`,
      getStats: () => localDataStore.getPhotoAlbumScanCacheStats(),
    },
    {
      id: "subtitles",
      label: "内封字幕",
      path: embeddedSubtitlesRoot,
      storage: "disk",
      countKind: "files",
      note: "从视频里抽取的内封字幕文件：清除后再次播放时按需重新抽取。",
    },
    {
      id: "compatible-media",
      label: "兼容播放缓存",
      path: compatibleMediaRoot,
      storage: "disk",
      countKind: "files",
      note: "为浏览器无法直放的视频生成的转封装副本：清除后下次播放重新生成。",
    },
    {
      id: "image-previews",
      label: "图片预览转码",
      path: imagePreviewsRoot,
      storage: "disk",
      countKind: "files",
      note: "库外文件清理里 TIFF 这类浏览器不能直接显示的图片，由服务端转成的 PNG 预览：清除后再次预览时重新生成。",
    },
    {
      id: "danmaku-sources",
      label: "弹幕源",
      path: danmakuSourcesRoot,
      storage: "disk",
      countKind: "files",
      note: "从 B 站/巴哈抓取的弹幕原文：清除后再次打开弹幕时重新抓取。",
      getStats: () => createDanmakuSourcesStats(danmakuSourcesRoot),
    },
    {
      id: "cast-segments",
      label: "连续投屏分片",
      path: castSegmentsRoot,
      storage: "disk",
      countKind: "files",
      note: "连续投屏按时间窗切出的可再生成片段（含挂机增强重出的片段，体积约为源片段的 4 倍）；超过容量上限或清除后会在下次投屏时重新生成。",
    },
    {
      id: "cast-work",
      label: "连续投屏临时文件",
      path: castWorkingRoot,
      storage: "disk",
      countKind: "files",
      clearable: false,
      note: "当前连续投屏使用的拼接清单和临时 MP4；投屏停止后自动删除，不可在播放中手动清除。",
    },
    {
      id: "cast-shaders",
      label: "投屏画质着色器与编译缓存",
      path: path.join(castingRoot, "shaders"),
      storage: "disk",
      countKind: "files",
      note: "投屏增强用的着色器拼接产物（Anime4K 链）与 libplacebo 编译缓存（每个编译产物一个条目文件，按内容与尺寸分键）：清除后下次投屏会自动重新生成并重新编译，只影响首次起流速度。",
    },
    {
      id: "ai-summaries",
      label: "AI 字幕总结",
      path: path.join(aiRoot, "summaries"),
      storage: "disk",
      countKind: "files",
      note: "AI 生成的剧集总结：清除后需要重新发起生成。",
    },
    {
      id: "ai-qa",
      label: "AI 字幕问答",
      path: path.join(aiRoot, "qa"),
      storage: "disk",
      countKind: "files",
      note: "AI 问答的历史结果：清除后需要重新提问。",
    },
    {
      id: "ai-recaps",
      label: "AI 进度回顾",
      path: path.join(aiRoot, "recaps"),
      storage: "disk",
      countKind: "files",
      note: "无剧透回顾的生成结果：清除后可重新生成。",
    },
    {
      id: "index",
      label: "索引数据",
      path: indexPath,
      storage: "disk",
      countKind: "files",
      note: "媒体库索引文件：迁移进数据库后仅作后备，不清除。",
    },
  ];
}

async function createCacheStatus(thumbnailMemoryStats) {
  // 看图扫描缓存由 definitions 以数据库落点列出一次（按"条记录"统计、只读）：
  // 它需要走看图媒体库的级联刷新逻辑，因此不并入可直接清除的数据库分组。
  const databaseGroups = localDataStore
    .createDatabaseCacheGroupStats(databaseCacheGroupDefinitions)
    .map((group) => ({
      ...group,
      path: `${path.basename(localDataStore.databasePath)} · ${group.tables.length} 张表`,
    }));
  return createLocalCacheStatus({
    dataRoot,
    definitions: createCacheStatusDefinitions(thumbnailMemoryStats),
    createDatabaseStatusItem: () => localDataStore.createDatabaseStatusItem(),
    databaseItems: databaseGroups,
  });
}

async function clearCacheItems(payload, thumbnailMemoryStats) {
  const ids = Array.isArray(payload?.ids) ? Array.from(new Set(payload.ids.filter((id) => typeof id === "string"))) : [];
  if (!ids.length) throw new Error("No cache items selected.");
  return clearLocalCacheItems({ ids }, {
    dataRoot,
    createStatus: () => createCacheStatus(thumbnailMemoryStats),
    clearCacheEntriesByKinds: (kinds) => localDataStore.clearCacheEntriesByKinds(kinds),
    clearDatabaseCacheGroups: (groupIds) => {
      for (const groupId of groupIds) localDataStore.clearDatabaseCacheGroup(groupId);
    },
  });
}

async function upsertMediaRoot(payload) {
  return upsertMediaRootInConfig(appConfigPath, payload);
}

async function updateMediaRootLocalPath(payload) {
  return updateMediaRootLocalPathInConfig(appConfigPath, payload);
}

async function updateMediaRootInfo(payload) {
  return updateMediaRootInfoInConfig(appConfigPath, payload);
}

async function removeMediaRoot(payload) {
  return removeMediaRootFromConfig(appConfigPath, payload);
}

// config/app.json 按 mtime 缓存：避免每个请求都全量读盘 + JSON.parse。
// 文件被 upsertMediaRoot/updateMediaRootLocalPath 或外部编辑后 mtime 变化即自动失效。
// 注意：调用方均只读 config（写方自己重新读盘并写新对象），共享缓存对象是安全的。
let cachedAppConfig = null; // { mtimeMs, config }

async function loadAppConfig() {
  try {
    const fileStat = await stat(appConfigPath);
    if (cachedAppConfig && cachedAppConfig.mtimeMs === fileStat.mtimeMs) {
      return cachedAppConfig.config;
    }
    const config = await readJsonFile(appConfigPath, defaultAppConfig);
    cachedAppConfig = { mtimeMs: fileStat.mtimeMs, config };
    return config;
  } catch (error) {
    if (error?.code === "ENOENT") {
      cachedAppConfig = null;
      return defaultAppConfig;
    }
    throw error;
  }
}

function findMediaRoot(config, rootId) {
  const id = typeof rootId === "string" ? rootId.trim() : "";
  return normalizeMediaRootsFromConfig(config).find((root) => root.id === id) ?? null;
}

function createMediaProbeResponse(result) {
  return {
    probe: result.probe,
    canRemux: result.canRemux,
    canTranscode: result.canTranscode,
    metadata: {
      duration: result.probe?.format?.duration,
      width: result.probe?.video?.width,
      height: result.probe?.video?.height,
    },
    playability: {
      ...result.playability,
      canRemux: result.canRemux,
      canTranscode: result.canTranscode,
    },
  };
}

function withCompatibleMediaUrl(response, cached) {
  return {
    ...response,
    playability: {
      ...response.playability,
      ...(cached.compatibleUrl ? { compatibleUrl: cached.compatibleUrl } : {}),
    },
  };
}

function isUsableMediaProbeCache(value) {
  // 兼容处理能力变化后旧缓存必须重探，否则 VC-1 等影片拿不到新增的转码入口。
  return Boolean(
    value?.playability
      && typeof value.playability.canRemux === "boolean"
      && typeof value.playability.canTranscode === "boolean"
      && typeof value.playability.containerUndemuxable === "boolean",
  );
}

// 客户端可预期错误消息 → HTTP 状态码（400 参数错误 / 404 资源不存在），
// 未知错误返回 null 由外层按 500 处理。这些错误来自路径解析/文件存在性校验（mediaRoots.mjs）。
function classifyClientRequestError(error) {
  if (!(error instanceof Error)) return null;
  const message = error.message;
  if (
    message === "Unknown media root."
    || message.startsWith("Invalid relative path.")
    || message.startsWith("Unsupported media file.")
    || message.startsWith("Unsupported video file.")
    || message.startsWith("Unsupported photo file.")
    || message.startsWith("Unsupported image preview file.")
    || message.startsWith("Resolved video path is outside")
    || message.startsWith("请输入有效的影片文件名")
    || message.startsWith("目标文件名已存在")
    || message.startsWith("Resolved photo album path is outside")
    || message.startsWith("Browser media libraries need a configured local absolute path")
    || message.includes("需要先配置本机路径")
  ) {
    return 400;
  }
  if (message.includes("not found") || message.includes("Not found")) {
    return 404;
  }
  return null;
}

function classifyMediaRootInfoError(error) {
  if (!(error instanceof Error)) return error;
  if (error.message === "Unknown media root.") return createApiError(404, error.message);
  if (error.message.startsWith("媒体库路径已被")) return createApiError(409, error.message);
  if (
    error.message === "Media library id is required."
    || error.message.startsWith("媒体库名称")
    || error.message.startsWith("本机真实路径")
  ) {
    return createApiError(400, error.message);
  }
  return error;
}

async function probeMedia(config, payload, store) {
  const root = findMediaRoot(config, payload?.rootId);
  if (!root) throw createApiError(400, "Unknown media root.");
  if (root.source === "browser" && !root.localPath) {
    return {
      playability: createNeedsLocalPathPlayability(),
      probe: null,
    };
  }

  const videoPath = resolveVideoPathFromConfig(config, payload?.rootId, payload?.relativePath);
  await ensureFileExists(videoPath);
  const fileStat = await stat(videoPath);
  const video = {
    name: path.basename(videoPath),
    relativePath: payload.relativePath,
    size: fileStat.size,
    lastModified: Math.round(fileStat.mtimeMs),
  };
  const fileIdentity = { size: video.size, lastModified: video.lastModified };
  const cachedProbe = store.getMediaProbeCache(root.id, video.relativePath, fileIdentity);
  const cachedCompatibleMedia = await getCachedCompatibleMedia(compatibleMediaRoot, root.id, video);
  if (isUsableMediaProbeCache(cachedProbe)) {
    return withCompatibleMediaUrl(cachedProbe, cachedCompatibleMedia);
  }

  const rawProbe = await probeMediaFile(runProcess, videoPath);
  const result = classifyMediaProbe(rawProbe, video.name);
  const response = createMediaProbeResponse(result);
  store.saveMediaProbeCache(root.id, video.relativePath, fileIdentity, response);
  return withCompatibleMediaUrl(response, cachedCompatibleMedia);
}

const compatibleMediaJobs = new Map();

function waitForCompatibleMediaJob({ cachePath, run, signal, onProgress }) {
  let job = compatibleMediaJobs.get(cachePath);
  if (!job) {
    const controller = new AbortController();
    job = { controller, listeners: new Set(), lastProgress: null, promise: null };
    job.promise = run(controller.signal, (progress) => {
      job.lastProgress = progress;
      job.listeners.forEach((listener) => listener(progress));
    }).finally(() => {
      if (compatibleMediaJobs.get(cachePath) === job) compatibleMediaJobs.delete(cachePath);
    });
    // 请求方的 Promise.race 会接住结果；这里额外兜住“最后一个订阅者刚取消”的拒绝。
    job.promise.catch(() => undefined);
    compatibleMediaJobs.set(cachePath, job);
  }

  if (onProgress) {
    job.listeners.add(onProgress);
    if (job.lastProgress) onProgress(job.lastProgress);
  }

  let rejectAbort;
  const aborted = new Promise((_, reject) => {
    rejectAbort = () => reject(new Error("已取消生成兼容 MP4。"));
    if (signal?.aborted) rejectAbort();
    else signal?.addEventListener("abort", rejectAbort, { once: true });
  });

  return Promise.race([job.promise, aborted]).finally(() => {
    if (onProgress) job.listeners.delete(onProgress);
    signal?.removeEventListener("abort", rejectAbort);
    if (!job.listeners.size && compatibleMediaJobs.get(cachePath) === job) job.controller.abort();
  });
}

async function createCompatibleMedia(config, payload, options = {}) {
  const root = findMediaRoot(config, payload?.rootId);
  if (!root) throw createApiError(400, "Unknown media root.");
  if (root.source === "browser" && !root.localPath) {
    throw createApiError(400, "浏览器添加的媒体库需要先配置本机路径，才能生成兼容 MP4。");
  }

  const videoPath = resolveVideoPathFromConfig(config, payload?.rootId, payload?.relativePath);
  await ensureFileExists(videoPath);
  const fileStat = await stat(videoPath);
  const video = {
    name: path.basename(videoPath),
    relativePath: payload.relativePath,
    size: fileStat.size,
    lastModified: Math.round(fileStat.mtimeMs),
  };
  const rawProbe = await probeMediaFile(runProcess, videoPath);
  const result = classifyMediaProbe(rawProbe, video.name);
  const mode = result.canRemux && (result.playability.status === "remuxRecommended" || result.playability.status === "direct")
    ? "remux"
    : result.canTranscode && result.playability.status === "unsupported"
      ? "transcode"
      : null;
  if (!mode) throw new Error(result.playability.reason || "当前视频不能生成兼容 MP4。");

  const cached = await getCachedCompatibleMedia(compatibleMediaRoot, root.id, video);
  if (!cached.compatibleUrl) {
    await waitForCompatibleMediaJob({
      cachePath: cached.cachePath,
      signal: options.signal,
      onProgress: options.onProgress,
      run: async (signal, onProgress) => {
        const videoEncoder = mode === "transcode"
          ? await selectCompatibleMediaVideoEncoder(runProcess, { signal })
          : undefined;
        if (mode === "transcode") {
          onProgress({ message: videoEncoder === "libx264" ? "未发现可用硬件编码器，将使用软件编码。" : `将使用硬件编码器 ${videoEncoder}。` });
        }
        return (mode === "transcode" ? transcodeCompatibleMedia : remuxCompatibleMedia)({
          runProcess,
          sourcePath: videoPath,
          sourceSize: fileStat.size,
          outputPath: cached.cachePath,
          durationSeconds: Number(result.probe?.format?.duration) || 0,
          deinterlace: Boolean(result.probe?.video?.fieldOrder && !["progressive", "unknown"].includes(result.probe.video.fieldOrder)),
          videoEncoder,
          signal,
          onProgress,
        });
      },
    });
  } else {
    options.onProgress?.({ percent: 100, message: "已存在兼容缓存，直接使用缓存文件。" });
  }

  return {
    cacheId: cached.cacheId,
    compatibleUrl: createCompatibleMediaUrl(cached.cacheId),
    playability: {
      ...result.playability,
      canRemux: result.canRemux,
      canTranscode: result.canTranscode,
      compatibleUrl: createCompatibleMediaUrl(cached.cacheId),
    },
  };
}

async function deleteCompatibleMedia(config, payload) {
  const root = findMediaRoot(config, payload?.rootId);
  if (!root) throw new Error("Unknown media root.");
  if (root.source === "browser" && !root.localPath) {
    throw new Error("浏览器添加的媒体库需要先配置本机路径，才能删除兼容 MP4。");
  }

  const videoPath = resolveVideoPathFromConfig(config, payload?.rootId, payload?.relativePath);
  await ensureFileExists(videoPath);
  const fileStat = await stat(videoPath);
  const video = {
    name: path.basename(videoPath),
    relativePath: payload.relativePath,
    size: fileStat.size,
    lastModified: Math.round(fileStat.mtimeMs),
  };
  const cached = await getCachedCompatibleMedia(compatibleMediaRoot, root.id, video);
  await rm(cached.cachePath, { force: true });
  return { deleted: Boolean(cached.compatibleUrl), cacheId: cached.cacheId };
}

async function deleteMediaVideo(config, payload) {
  const root = findMediaRoot(config, payload?.rootId);
  if (!root) throw new Error("Unknown media root.");
  if (root.source === "browser" && !root.localPath) {
    throw new Error("浏览器添加的媒体库需要重新授权目录后才能删除磁盘文件。");
  }

  const videoPath = resolveVideoPathFromConfig(config, payload?.rootId, payload?.relativePath);
  try {
    await ensureFileExists(videoPath);
  } catch (error) {
    if (error?.code === "ENOENT") return { deleted: false, missing: true };
    throw error;
  }
  await rm(videoPath, { force: false });
  return { deleted: true };
}

function relationLibraryId(url, payload) {
  const value = payload?.libraryId ?? url.searchParams.get("libraryId") ?? "global";
  const libraryId = sanitizeStorageId(String(value));
  if (!libraryId) throw createApiError(400, "Invalid library id.");
  return libraryId;
}

async function validateVideoVersionRelationGroup(config, group) {
  const configuredRootIds = new Set(normalizeMediaRootsFromConfig(config).map((root) => root.id));
  for (const member of group.members) {
    if (!/^[^|]+\|.+\|-?\d+(?:\.\d+)?\|-?\d+(?:\.\d+)?$/.test(member.videoId)) {
      throw createApiError(400, "视频关系成员必须使用包含 mediaRootId 的全局视频 ID。");
    }
    const rootId = member.videoId.slice(0, member.videoId.indexOf("|"));
    if (configuredRootIds.size && !configuredRootIds.has(rootId)) {
      throw createApiError(400, "视频关系成员不属于当前媒体库。");
    }
  }
}

function resolveGeneratedRelationGroupId(rootId, relativePath, sourcePath, relationGroupId) {
  if (typeof relationGroupId === "string" && sanitizeStorageId(relationGroupId)) return relationGroupId;
  const name = path.basename(sourcePath);
  const parsed = parseVideoVersion(name);
  return createVideoVersionRelationGroupId({ mediaRootId: rootId, relativePath, name }, parsed?.baseName);
}

function persistGeneratedVideoVersionRelation(store, { groupId, sourceVideoId, targetVideoId, role }) {
  if (!sourceVideoId || !targetVideoId || !["edit", "restored"].includes(role)) return;
  const existing = store.loadVideoVersionRelationGroups("global").find((group) => group.id === groupId);
  const members = existing?.members.slice() ?? [{ videoId: sourceVideoId, role: "original", sequence: 1, source: "generated" }];
  if (!members.some((member) => member.videoId === sourceVideoId)) {
    members.push({ videoId: sourceVideoId, role: "original", sequence: 1, source: "generated" });
  }
  if (!members.some((member) => member.videoId === targetVideoId)) {
    members.push({
      videoId: targetVideoId,
      role,
      sequence: 1 + members.filter((member) => member.role === role).length,
      source: "generated",
    });
  }
  store.upsertVideoVersionRelationGroup("global", {
    id: groupId,
    sourceVideoId: existing?.sourceVideoId ?? sourceVideoId,
    members,
    confidence: existing?.confidence === "manual" ? "manual" : "explicit",
    createdAt: existing?.createdAt ?? Date.now(),
    updatedAt: Date.now(),
  });
}

async function renameMediaVideo(config, payload) {
  const root = findMediaRoot(config, payload?.rootId);
  if (!root) throw new Error("Unknown media root.");
  if (root.source === "browser" && !root.localPath) {
    throw new Error("浏览器添加的媒体库需要配置本机路径后才能重命名磁盘文件。");
  }
  const relativePath = typeof payload?.relativePath === "string" ? payload.relativePath : "";
  const newName = typeof payload?.newName === "string" ? payload.newName.trim() : "";
  if (!newName || newName === "." || newName === ".." || /[\\/\0]/u.test(newName)) {
    throw new Error("请输入有效的影片文件名。");
  }
  const sourcePath = resolveVideoPathFromConfig(config, payload?.rootId, relativePath);
  await ensureFileExists(sourcePath);
  const targetPath = path.join(path.dirname(sourcePath), newName);
  if (targetPath === sourcePath) return { renamed: false, relativePath };
  try {
    await ensureFileExists(targetPath);
    throw new Error("目标文件名已存在。");
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
  await rename(sourcePath, targetPath);
  const normalizedRelativePath = path.join(path.dirname(relativePath), newName).replace(/\\/gu, "/");
  return { renamed: true, relativePath: normalizedRelativePath, name: newName };
}

async function deletePhotoImage(config, payload) {
  const root = findMediaRoot(config, payload?.rootId);
  if (root?.source === "browser" && !root.localPath) {
    throw new Error("浏览器添加的媒体库需要重新授权目录后才能删除磁盘图片。");
  }

  const photoPath = resolvePhotoPathFromConfig(config, payload?.rootId, payload?.relativePath);
  try {
    await ensureFileExists(photoPath);
  } catch (error) {
    if (error?.code === "ENOENT") return { deleted: false, missing: true };
    throw error;
  }
  await rm(photoPath, { force: false });
  return { deleted: true };
}

async function streamCreateCompatibleMedia(config, payload, request, response) {
  sendNdjson(response, 200);
  const controller = new AbortController();
  let finished = false;
  response.on("close", () => {
    if (!finished) controller.abort();
  });
  try {
    writeStreamEvent(response, { type: "progress", message: "正在准备生成任务..." });
    const result = await createCompatibleMedia(config, payload, {
      signal: controller.signal,
      onProgress: (progress) => writeStreamEvent(response, { type: "progress", ...progress }),
    });
    writeStreamEvent(response, { type: "done", result });
  } catch (error) {
    writeStreamEvent(response, { type: "error", error: error instanceof Error ? error.message : "生成兼容 MP4 失败。" });
  } finally {
    finished = true;
    response.end();
  }
}

async function writeDanmakuSource(record) {
  await mkdir(danmakuSourcesRoot, { recursive: true });
  const language = record.comments.reduce((selected, comment) => {
    if (selected === "mixed") return selected;
    if (comment.sourceLanguage && comment.sourceLanguage !== selected) return selected === "unknown" ? comment.sourceLanguage : "mixed";
    return selected;
  }, "unknown");
  const translatedCount = record.comments.reduce(
    (count, comment) => count + (comment.simplifiedText && comment.simplifiedText !== comment.text ? 1 : 0),
    0,
  );
  const sourceBreakdown =
    record.sourceBreakdown ||
    [
      {
        provider: record.provider,
        label: record.provider === "bilibili" ? "Bilibili" : record.title,
        sourceUrl: record.sourceUrl,
        commentCount: record.comments.length,
        translatedCount,
      },
    ];
  const source = {
    id: createDanmakuSourceId(record.provider, `${record.sourceUrl}|${record.title}|${record.comments.length}`),
    provider: record.provider,
    title: record.title,
    sourceUrl: record.sourceUrl,
    language,
    commentCount: record.comments.length,
    translatedCount,
    updatedAt: Date.now(),
    sourceBreakdown,
  };
  const payload = { source, comments: record.comments };
  await writeJsonFile(createDanmakuSourcePath(source.id), payload);
  return payload;
}

function createDanmakuRecordFromPayload(payload) {
  return {
    provider: payload.source.provider,
    title: payload.source.title,
    sourceUrl: payload.source.sourceUrl,
    comments: payload.comments,
    sourceBreakdown:
      payload.source.sourceBreakdown ||
      [
        {
          provider: payload.source.provider,
          label: payload.source.provider === "bilibili" ? "Bilibili" : payload.source.title,
          sourceUrl: payload.source.sourceUrl,
          commentCount: payload.source.commentCount,
          translatedCount: payload.source.translatedCount,
        },
      ],
  };
}

function mergeDanmakuRecords(currentRecord, nextRecord) {
  const nextSourceUrls = new Set((nextRecord.sourceBreakdown || []).map((source) => source.sourceUrl).filter(Boolean));
  const currentBreakdown = (currentRecord.sourceBreakdown || []).filter((source) => !source.sourceUrl || !nextSourceUrls.has(source.sourceUrl));
  const sourceBreakdown = [...currentBreakdown, ...(nextRecord.sourceBreakdown || [])];
  const comments = dedupeDanmakuComments([...currentRecord.comments, ...nextRecord.comments]);
  return {
    provider: sourceBreakdown.length > 1 ? "combined" : nextRecord.provider,
    title: sourceBreakdown.length > 1 ? "多来源弹幕" : nextRecord.title,
    sourceUrl: sourceBreakdown.map((source) => source.sourceUrl).filter(Boolean).join(" | ") || nextRecord.sourceUrl,
    comments,
    sourceBreakdown,
  };
}

async function readDanmakuSource(sourceId) {
  const id = typeof sourceId === "string" ? sourceId : "";
  if (!/^[A-Za-z0-9:_-]{1,120}$/.test(id)) throw new Error("Invalid danmaku source id.");
  const payload =
    (await readJsonFile(createDanmakuSourcePath(id), null)) ??
    (await readJsonFile(createDanmakuSourcePath(id, { legacy: true }), null));
  if (!payload?.source || !Array.isArray(payload?.comments)) throw new Error("弹幕源缓存不存在。");
  return payload;
}

async function fetchDanmakuSource(payload) {
  const manualUrl = typeof payload?.url === "string" ? payload.url.trim() : "";
  const parsed = parseDanmakuUrl(manualUrl);
  if (!parsed) throw new Error("请输入支持的 Bilibili 或巴哈姆特动画疯弹幕链接。");

  const record =
    parsed.provider === "bilibili"
      ? await bilibiliDanmaku.fetchBilibiliDanmaku(parsed)
      : parsed.provider === "bahamut"
        ? await bahamutDanmaku.fetchBahamutDanmaku(parsed)
      : null;
  if (!record) throw new Error("Unsupported danmaku provider.");
  if (!record.comments.length) throw new Error("没有解析到弹幕。");
  const mergeSourceId = typeof payload?.mergeSourceId === "string" ? payload.mergeSourceId : "";
  if (!mergeSourceId) return writeDanmakuSource(record);
  try {
    const currentPayload = await readDanmakuSource(mergeSourceId);
    return writeDanmakuSource(mergeDanmakuRecords(createDanmakuRecordFromPayload(currentPayload), record));
  } catch {
    return writeDanmakuSource(record);
  }
}

async function streamSubtitleSummary(env, payload, response) {
  sendNdjson(response, 200);
  try {
    const subtitleText = typeof payload?.subtitleText === "string" ? payload.subtitleText.trim() : "";
    if (!subtitleText) throw new Error("Subtitle text is required.");
    const { cachePath } = createSubtitleSummaryCache(aiRoot, payload?.videoName, subtitleText);
    const cached = await readJsonFile(cachePath, null);
    if (writeCachedAiStreamResult(response, cached, "summary")) return;

    const chunks = chunkText(subtitleText);
    const parts = [];
    for (let index = 0; index < chunks.length; index += 1) {
      if (chunks.length > 1) {
        writeStreamEvent(response, { type: "message", text: `正在分析第 ${index + 1}/${chunks.length} 段字幕...` });
      }
      parts.push(
        await callDeepSeek(env, [
          { role: "system", content: "你是一个视频字幕分析助手。只根据字幕内容总结，不要编造。输出简洁中文，控制在 80-120 字。" },
          { role: "user", content: `视频：${payload?.videoName || "未命名"}\n\n请概括这段字幕的关键事件、人物关系和情绪变化：\n\n${chunks[index]}` },
        ]),
      );
    }

    if (chunks.length > 1) {
      writeStreamEvent(response, { type: "message", text: "正在合并字幕总结..." });
    }
    const messages =
      parts.length === 1
        ? [
            { role: "system", content: "你是一个视频字幕分析助手。只根据字幕内容总结，不要编造。输出简洁中文，控制在 180-260 字。" },
            { role: "user", content: `视频：${payload?.videoName || "未命名"}\n\n请总结这段字幕的主要内容、人物关系、情绪基调和关键词：\n\n${subtitleText}` },
          ]
        : [
            { role: "system", content: "你是一个视频字幕分析助手。请合并分段摘要，避免重复，不要加入字幕外信息。输出简洁中文，控制在 180-260 字。" },
            { role: "user", content: `视频：${payload?.videoName || "未命名"}\n\n请合并以下分段摘要，输出本集概要、关键事件、人物关系、情绪基调和关键词：\n\n${parts.join("\n\n---\n\n")}` },
          ];
    let summary = "";
    summary = await streamDeepSeek(env, messages, (delta) => {
      writeStreamEvent(response, { type: "delta", text: delta });
    });
    const result = { summary, updatedAt: Date.now() };
    await writeJsonFile(cachePath, result);
    writeStreamEvent(response, { type: "done" });
  } catch (error) {
    writeStreamEvent(response, { type: "error", error: error instanceof Error ? error.message : "Failed to summarize subtitles." });
  } finally {
    response.end();
  }
}

async function streamSubtitleAnswer(env, payload, response) {
  sendNdjson(response, 200);
  try {
    const question = typeof payload?.question === "string" ? payload.question.trim() : "";
    const chunks = Array.isArray(payload?.chunks) ? payload.chunks : [];
    if (!question) throw new Error("Question is required.");
    if (!chunks.length) throw new Error("Relevant subtitle chunks are required.");
    const context = chunks
      .map((chunk) => `[${chunk.start || "?"} - ${chunk.end || "?"}]\n${chunk.text || ""}`)
      .join("\n\n");
    const { cachePath } = createSubtitleAnswerCache(aiRoot, payload?.videoName, question, context);
    const cached = await readJsonFile(cachePath, null);
    if (writeCachedAiStreamResult(response, cached, "answer")) return;

    const answer = await streamDeepSeek(
      env,
      [
        {
          role: "system",
          content:
            "你是一个视频字幕问答助手。只能根据给定字幕片段回答；如果片段不足以回答，请明确说明。回答要直接、简洁，控制在 120-220 字，必要时引用时间范围。",
        },
        { role: "user", content: `视频：${payload?.videoName || "未命名"}\n问题：${question}\n\n相关字幕片段：\n${context}` },
      ],
      (delta) => {
        writeStreamEvent(response, { type: "delta", text: delta });
      },
    );
    const result = { answer, updatedAt: Date.now() };
    await writeJsonFile(cachePath, result);
    writeStreamEvent(response, { type: "done" });
  } catch (error) {
    writeStreamEvent(response, { type: "error", error: error instanceof Error ? error.message : "Failed to answer subtitle question." });
  } finally {
    response.end();
  }
}

async function streamProgressRecap(env, payload, response) {
  sendNdjson(response, 200);
  try {
    const viewedText = typeof payload?.viewedText === "string" ? payload.viewedText.trim() : "";
    const currentTime = Number(payload?.currentTime);
    const subtitleId = typeof payload?.subtitleId === "string" ? payload.subtitleId : "";
    if (!viewedText) throw new Error("Viewed subtitle text is required.");
    if (!Number.isFinite(currentTime) || currentTime < 0) throw new Error("Current time is required.");

    const recapEndSeconds = Math.floor(currentTime);
    const { cachePath } = createProgressRecapCache(aiRoot, payload?.videoName, subtitleId, recapEndSeconds, viewedText);
    const cached = await readJsonFile(cachePath, null);
    if (writeCachedAiStreamResult(response, cached, "recap")) return;

    writeStreamEvent(response, { type: "message", text: "正在生成无剧透进度回顾..." });
    const recap = await streamDeepSeek(
      env,
      [
        {
          role: "system",
          content:
            "你是视频字幕进度回顾助手。只能基于用户提供的已观看字幕内容回答，不得推断、补充或暗示后续剧情，不得提及尚未在字幕中出现的事件。请用简洁中文输出 120-220 字。",
        },
        {
          role: "user",
          content: `视频：${payload?.videoName || "未命名"}\n看到这里为止：${recapEndSeconds} 秒\n\n请生成“看到这里为止”的无剧透回顾，概括已发生的关键事件、人物关系和当前悬念。只使用下面这些字幕：\n\n${viewedText}`,
        },
      ],
      (delta) => {
        writeStreamEvent(response, { type: "delta", text: delta });
      },
    );
    const result = { recap, updatedAt: Date.now() };
    await writeJsonFile(cachePath, result);
    writeStreamEvent(response, { type: "done" });
  } catch (error) {
    writeStreamEvent(response, { type: "error", error: error instanceof Error ? error.message : "Failed to generate progress recap." });
  } finally {
    response.end();
  }
}

async function searchBangumiSubjects(env, title) {
  const queries = Array.from(new Set([title.trim(), normalizeBangumiTitle(title)].filter(Boolean))).slice(0, 2);
  const subjectsById = new Map();
  for (const query of queries) {
    const payload = await requestBangumiJson(env, "/v0/search/subjects?limit=5", {
      keyword: query,
      sort: "match",
      filter: { type: [2] },
    });
    normalizeBangumiSearchPayload(payload, title).forEach((subject) => {
      const existing = subjectsById.get(subject.id);
      if (!existing || subject.matchScore > existing.matchScore) {
        subjectsById.set(subject.id, subject);
      }
    });
  }
  return Array.from(subjectsById.values()).sort((a, b) => b.matchScore - a.matchScore || (b.score ?? 0) - (a.score ?? 0));
}

async function selectBangumiCandidateWithAi(env, title, samples, candidates) {
  if (!env.DEEPSEEK_API_KEY || !candidates.length) return null;
  const catalog = candidates
    .slice(0, 5)
    .map(
      (candidate, index) =>
        `${index + 1}. id=${candidate.id} | name=${candidate.name || "-"} | name_cn=${candidate.nameCn || "-"} | date=${candidate.date || "-"} | rank=${candidate.rank ?? "-"} | matchScore=${candidate.matchScore}`,
    )
    .join("\n");
  const raw = await callDeepSeek(env, [
    {
      role: "system",
      content:
        "You match a local anime series title to one Bangumi candidate. Return strict JSON only: {\"subjectId\":123,\"confidence\":\"medium\",\"reason\":\"short Chinese reason\"}. Use null subjectId if no candidate is reliable. Never invent ids.",
    },
    {
      role: "user",
      content: `Local series title: ${title}\nSample files:\n${samples.slice(0, 8).join("\n") || "-"}\n\nBangumi candidates:\n${catalog}`,
    },
  ]);
  const parsed = parseAiJsonObject(raw);
  const selectedId = Number(parsed?.subjectId ?? parsed?.id);
  return candidates.find((candidate) => candidate.id === selectedId) ?? null;
}

async function matchBangumiSeries(env, rawPayload) {
  const payload = normalizeBangumiMatchPayload(rawPayload);
  if (!payload.libraryId || !payload.seriesKey || !payload.title) {
    return createBangumiMatchResult(payload, "error", { error: "Bangumi match payload is incomplete." });
  }

  const cacheId = hashValue(`bangumi|${payload.libraryId}|${payload.seriesKey}|${payload.title}`);
  const cachePath = path.join(bangumiMatchesRoot, `${cacheId}.json`);
  if (!payload.force) {
    const cached = await readJsonFile(cachePath, null);
    if (cached?.status) return { ...cached, source: "cache" };
  }

  if (!env.BANGUMI_USER_AGENT || !env.BANGUMI_ACCESS_TOKEN) {
    return createBangumiMatchResult(payload, "error", { error: "Bangumi is not configured." });
  }

  try {
    const candidates = await searchBangumiSubjects(env, payload.title);
    if (!candidates.length) {
      const result = createBangumiMatchResult(payload, "none");
      await writeJsonFile(cachePath, result);
      return result;
    }

    const top = candidates[0];
    const next = candidates[1];
    const gap = top.matchScore - (next?.matchScore ?? 0);
    if (top.matchScore >= 92 || (top.matchScore >= 82 && gap >= 18)) {
      const result = createBangumiMatchResult(payload, "matched", {
        subject: publicBangumiCandidate(top),
        confidence: "high",
        source: "bangumi",
        candidates: candidates.slice(0, 5).map(publicBangumiCandidate),
      });
      await writeJsonFile(cachePath, result);
      return result;
    }

    const aiSelected = await selectBangumiCandidateWithAi(
      env,
      payload.title,
      [...payload.sampleVideoNames, ...payload.sampleRelativePaths],
      candidates,
    );
    if (aiSelected) {
      const result = createBangumiMatchResult(payload, "matched", {
        subject: publicBangumiCandidate(aiSelected),
        confidence: "medium",
        source: "ai",
        candidates: candidates.slice(0, 5).map(publicBangumiCandidate),
      });
      await writeJsonFile(cachePath, result);
      return result;
    }

    const result = createBangumiMatchResult(payload, "none", {
      confidence: top.matchScore >= 60 ? "low" : "none",
      candidates: candidates.slice(0, 5).map(publicBangumiCandidate),
    });
    await writeJsonFile(cachePath, result);
    return result;
  } catch (error) {
    return createBangumiMatchResult(payload, "error", {
      error: error instanceof Error ? error.message : "Failed to match Bangumi subject.",
    });
  }
}

async function updateIndex(libraryId, metadata) {
  await mkdir(dataRoot, { recursive: true });
  const index = await readJsonFile(indexPath, { version: 1, libraries: {} });
  index.version = 1;
  index.libraries = index.libraries && typeof index.libraries === "object" ? index.libraries : {};
  index.libraries[libraryId] = {
    ...(index.libraries[libraryId] ?? {}),
    ...(metadata && typeof metadata === "object" ? metadata : {}),
    updatedAt: Date.now(),
  };
  await writeFile(indexPath, `${JSON.stringify(index, null, 2)}\n`, "utf8");
}

/**
 * 影片处理任务（马赛克修复 / 剪辑拼接 / 高能识别）的并发上限。
 *
 * 默认 2：资源够时放行第二个任务，不够时调度策略自己会退回串行（见 `mediaProcessingQueuePolicy`）。
 * 用环境变量覆盖是因为插件是同步构造的，读 config/app.json 要 async——真放 3 个 ffmpeg
 * 重编码的机器毕竟是少数，需要时设 `WEB_PLAYER_MEDIA_TASK_CONCURRENCY=3` 即可。
 */
function mediaProcessingTaskConcurrency() {
  return normalizeMediaProcessingConcurrency(process.env?.WEB_PLAYER_MEDIA_TASK_CONCURRENCY);
}

export function playerDataApiPlugin({ projectRoot, env }) {
  initializeApiServices(projectRoot);
  const videoThumbnailService = createVideoThumbnailService({ cacheRoot: thumbnailsRoot, runProcess, maxConcurrency: 1 });
  const imagePreviewService = createImagePreviewService({ cacheRoot: imagePreviewsRoot, runProcess, maxConcurrency: 1 });
  const thumbnailMemoryCache = createThumbnailMemoryCache();
  const mediaRootScanCache = new BoundedLruCache({ maxEntries: 2, maxBytes: 8 * 1024 * 1024 });
  let toolsPromise = null;
  let ladaAvailablePromise = null;
  let mediaRootsScanPromise = null;
  let mediaRootsScanSnapshot = null;
  let mediaScanTaskSnapshot = null;
  let photoAlbumsScanPromise = null;
  let localDataStoreReadyPromise = null;
  let castServicePromise = null;
  let enhancementCastActive = false;
  const getLocalDataStore = async () => {
    localDataStoreReadyPromise ??= localDataStore.initialize();
    await localDataStoreReadyPromise;
    return localDataStore;
  };
  const getTools = () => {
    toolsPromise ??= detectTools();
    return toolsPromise;
  };
  const getLadaAvailable = () => {
    ladaAvailablePromise ??= detectLadaExecutable();
    return ladaAvailablePromise;
  };
  const loadLadaCapabilities = createLadaCapabilitiesLoader(runProcess);
  const prepareEnhancementShaderPaths = () => prepareCastEnhancementShaders({ projectRoot, cacheRoot: dataRoot });
  const loadCastEnhancementCapabilities = createCastEnhancementCapabilitiesLoader({
    runProcess,
    prepareShaderPaths: prepareEnhancementShaderPaths,
  });
  const mediaProcessingTaskManager = createMediaProcessingTaskManager({
    persist: (snapshots) => persistMediaProcessingTaskQueue(snapshots),
    concurrency: mediaProcessingTaskConcurrency(),
  });
  const mediaProcessingTaskApi = createMediaProcessingTaskApi(mediaProcessingTaskManager);

  // 任务快照落库是"串行 + 后台"的：调用方（进度回调）不能因为磁盘慢而卡住，
  // 但写入顺序必须保持——否则迟到的旧队列会盖掉新状态。
  let mediaProcessingTaskWriteChain = Promise.resolve();
  function persistMediaProcessingTaskQueue(snapshots) {
    const queue = Array.isArray(snapshots) ? snapshots : [];
    mediaProcessingTaskWriteChain = mediaProcessingTaskWriteChain
      .then(() => getLocalDataStore())
      .then((store) => (store.saveMediaProcessingTaskQueue
        ? store.saveMediaProcessingTaskQueue(queue)
        : queue.at(-1) ? store.saveMediaProcessingTask(queue.at(-1)) : null))
      .catch((error) => {
        console.error(`[media-task] 任务队列落库失败：${error?.message ?? error}`);
      });
    return mediaProcessingTaskWriteChain;
  }

  /**
   * 认领服务重启前没跑完的任务（并清扫它留在源片目录里的半成品）。
   * 失败不能让 dev server 起不来，但也不能只做一次就永远放弃：清掉缓存 Promise，下次请求再试。
   */
  let mediaProcessingTaskRecoveryPromise = null;
  function recoverInterruptedMediaProcessingTasks() {
    if (!mediaProcessingTaskRecoveryPromise) {
      mediaProcessingTaskRecoveryPromise = (async () => {
        const store = await getLocalDataStore();
        // 先等已排队的快照写完，再读"最新状态"，否则可能读回被新进度覆盖前的旧快照。
        await mediaProcessingTaskWriteChain;
        return recoverMediaProcessingTask({ store, manager: mediaProcessingTaskManager });
      })().catch((error) => {
        mediaProcessingTaskRecoveryPromise = null;
        console.error(`[media-task] 恢复中断任务失败：${error?.message ?? error}`);
        return null;
      });
    }
    return mediaProcessingTaskRecoveryPromise;
  }

  let childProcessExitGuardRegistered = false;
  function registerChildProcessExitGuard() {
    if (childProcessExitGuardRegistered) return;
    childProcessExitGuardRegistered = true;
    // 进程被强杀时 httpServer 的 close 不一定会跑到，最后再兜一次同步收尾。
    process.once("exit", () => killActiveChildProcessesSync());
  }

  function shutdownMediaProcessingRuntime() {
    return terminateActiveChildProcesses({ killTree: true }).catch(() => undefined);
  }

  const startMediaProcessingTask = (input) => {
    const result = mediaProcessingTaskApi.start(input);
    if (enhancementCastActive) mediaProcessingTaskManager.pauseForEnhancement();
    return result;
  };
  const mediaRootsScanSnapshotTtlMs = 60_000;
  const invalidateMediaRootsScanSnapshot = () => {
    mediaRootsScanSnapshot = null;
  };
  const getCastService = async () => {
    if (!castServicePromise) {
      castServicePromise = loadAppConfig().then((config) => {
        if (config?.casting?.enabled === false) throw createApiError(409, "投屏功能已在本机配置中禁用。");
        const gatewayPort = Number.isInteger(config?.casting?.gatewayPort) ? config.casting.gatewayPort : 3002;
        return createCastService({
          compatibleMediaRoot,
          segmentCacheRoot: castSegmentsRoot,
          castWorkingRoot,
          gatewayPort,
          hasFfmpeg: async () => (await getTools()).ffmpeg,
          probeMedia: (filePath) => probeMediaFile(runProcess, filePath),
          loadEnhancementCapabilities: loadCastEnhancementCapabilities,
          prepareEnhancementShaderPaths,
          loadConfig: loadAppConfig,
          onPlaybackActivity: (playing) => { reportPlaybackActivity(playing !== false); },
          onEnhancementActivityChange: (active) => {
            enhancementCastActive = active;
            if (active) mediaProcessingTaskManager.pauseForEnhancement();
            else mediaProcessingTaskManager.resumeAfterEnhancement();
            void recommendationFeed.handleEnhancementActivity(active);
          },
        });
      }).catch((error) => {
        castServicePromise = null;
        throw error;
      });
    }
    return castServicePromise;
  };
  const scanMediaRootsOnce = async ({ force = false } = {}) => {
    if (!force && mediaRootsScanSnapshot && Date.now() - mediaRootsScanSnapshot.createdAt < mediaRootsScanSnapshotTtlMs) {
      return mediaRootsScanSnapshot.result;
    }
    if (force) invalidateMediaRootsScanSnapshot();
    if (!mediaRootsScanPromise) {
      mediaRootsScanPromise = (async () => {
        const store = await getLocalDataStore();
        const config = await loadAppConfig();
        const roots = normalizeMediaRootsFromConfig(config);
        const directoryCaches = new Map(
          roots.map((root) => [root.id, store.loadMediaScanDirectoryCache(root.id)]),
        );
        const runId = randomUUID();
        const rootProgress = Object.fromEntries(roots.map((root) => [root.id, {
          id: root.id,
          label: root.label,
          status: "pending",
          visitedDirectories: 0,
          reusedDirectories: 0,
          changedDirectories: 0,
        }]));
        mediaScanTaskSnapshot = {
          runId,
          status: "running",
          rootsTotal: roots.length,
          rootsCompleted: 0,
          visitedFiles: 0,
          reusedFiles: 0,
          changedFiles: 0,
          startedAt: Date.now(),
          roots: Object.values(rootProgress),
        };
        store.startMediaScanRun(mediaScanTaskSnapshot);
        try {
          const result = await scanConfiguredMediaRoots(config, {
            getDirectoryRecord(rootId, relativeDirectory) {
              return directoryCaches.get(rootId)?.get(relativeDirectory);
            },
            onDirectoryScanned({ rootId, reused, record }) {
              const progress = rootProgress[rootId];
              if (!progress) return;
              const fileCount = Number(record?.scannedFiles) || 0;
              progress.status = "running";
              progress.visitedDirectories += 1;
              progress[reused ? "reusedDirectories" : "changedDirectories"] += 1;
              mediaScanTaskSnapshot.visitedFiles += fileCount;
              mediaScanTaskSnapshot[reused ? "reusedFiles" : "changedFiles"] += fileCount;
              mediaScanTaskSnapshot.roots = Object.values(rootProgress);
            },
            onRootComplete(rootResult, directories) {
              const progress = rootProgress[rootResult.root.id];
              if (progress) {
                progress.status = rootResult.status.status;
                progress.error = rootResult.status.error;
              }
              mediaScanTaskSnapshot.rootsCompleted += 1;
              mediaScanTaskSnapshot.roots = Object.values(rootProgress);
              if (rootResult.status.status === "ready") {
                store.commitMediaScanRoot({
                  runId,
                  rootId: rootResult.root.id,
                  directories,
                });
              }
              store.updateMediaScanRun(mediaScanTaskSnapshot);
            },
          });
          const failedRoots = result.roots.filter((item) => item.status.status === "error");
          mediaScanTaskSnapshot = {
            ...mediaScanTaskSnapshot,
            status: failedRoots.length ? "error" : "completed",
            completedAt: Date.now(),
            ...(failedRoots.length ? { error: `${failedRoots.length} 个媒体库扫描失败。` } : {}),
          };
          store.updateMediaScanRun(mediaScanTaskSnapshot);
          if (!failedRoots.length) mediaRootsScanSnapshot = { result, createdAt: Date.now() };
          // 扫描结果就是库内影片清单的权威来源：新入库的影片要立刻能被下载监测查到。
          if (!failedRoots.length) invalidateLibraryVideoIndex();
          return result;
        } catch (error) {
          mediaScanTaskSnapshot = {
            ...mediaScanTaskSnapshot,
            status: "error",
            completedAt: Date.now(),
            error: error instanceof Error ? error.message : "媒体库扫描失败。",
          };
          store.updateMediaScanRun(mediaScanTaskSnapshot);
          throw error;
        }
      })().finally(() => {
        mediaRootsScanPromise = null;
      });
    }
    return mediaRootsScanPromise;
  };
  let pendingThunderRefreshRootIds = new Set();
  let thunderRefreshTimer = null;
  const scheduleThunderMediaRootRefresh = (rootIds) => {
    rootIds.forEach((rootId) => pendingThunderRefreshRootIds.add(rootId));
    if (thunderRefreshTimer !== null) return;
    thunderRefreshTimer = setTimeout(() => {
      thunderRefreshTimer = null;
      pendingThunderRefreshRootIds = new Set();
      void scanMediaRootsOnce({ force: true }).catch(() => undefined);
    }, 10_000);
  };
  /**
   * 库内影片索引：下载监测按番号判断"库里是不是已经有这部片"时要用。
   *
   * 迅雷采样是同步判定的（`listMediaDownloads` 里逐条目查索引），而读扫描缓存要走 sqlite，
   * 所以这里做成**缓存 + 后台刷新**：先给出上一份索引，过期后在后台重建，下一次采样自然用上。
   * 缓存为空且从未成功读过时返回 null —— 调用方必须把它当"查不了"而不是"库里没有"。
   *
   * 不做增长预算：扫描缓存本身就是全库影片数组（几万部量级），索引只多存一份 key → 影片的引用，
   * 且整个对象随下一次扫描结果整体替换，不存在逐次累积。
   */
  const libraryVideoIndexTtlMs = 60_000;
  let libraryVideoIndexCache = { index: null, loadedAt: 0 };
  let libraryVideoIndexPromise = null;
  const loadLibraryVideoIndex = async () => {
    const store = await getLocalDataStore();
    const config = await loadAppConfig();
    const cache = store.loadMediaRootScanCache();
    const videos = Array.isArray(cache?.videos) ? cache.videos : [];
    const libraryLabels = new Map(normalizeMediaRootsFromConfig(config).map((root) => [root.id, root.label]));
    return buildLibraryVideoIndex(videos, { libraryLabels });
  };
  const refreshLibraryVideoIndex = ({ force = false } = {}) => {
    if (libraryVideoIndexPromise) return libraryVideoIndexPromise;
    if (!force && libraryVideoIndexCache.index && Date.now() - libraryVideoIndexCache.loadedAt < libraryVideoIndexTtlMs) {
      return Promise.resolve(libraryVideoIndexCache.index);
    }
    libraryVideoIndexPromise = loadLibraryVideoIndex()
      .then((index) => {
        libraryVideoIndexCache = { index, loadedAt: Date.now() };
        return index;
      })
      .catch(() => libraryVideoIndexCache.index)
      .finally(() => {
        libraryVideoIndexPromise = null;
      });
    return libraryVideoIndexPromise;
  };
  const thunderDownloadMonitor = createThunderDownloadMonitor({
    onCompleted: async (rootId) => {
      scheduleThunderMediaRootRefresh([rootId]);
    },
    // 采样发生在同步逐条目循环里，不能用 await 换索引：先交出手上这份（可能来自慢一拍的缓存），
    // 并顺手把过期刷新排到后台，避免"第一次轮询永远查不到库"。
    getLibraryVideoIndex: () => {
      if (!libraryVideoIndexCache.index || Date.now() - libraryVideoIndexCache.loadedAt >= libraryVideoIndexTtlMs) {
        void refreshLibraryVideoIndex();
      }
      return libraryVideoIndexCache.index;
    },
  });
  // 库外文件清理要判断「这个临时文件是不是正在下载的任务」：监控读不到时 fail closed，
  // 同一份采样在 5 秒内复用，避免清单列表和预览各查一次迅雷任务库。
  const resolveCleanupDownloadState = createCleanupDownloadStateResolver({
    listActiveTaskPaths: (options) => thunderDownloadMonitor.listActiveTaskPaths(options),
  });
  // 库内影片清单变了（扫描完成、客户端写回扫描缓存）就重建索引：
  // 否则用户刚入库一部片、马上又去下载同一个番号，1 分钟 TTL 之内会漏报"库里已经有了"。
  const invalidateLibraryVideoIndex = () => {
    libraryVideoIndexCache = { index: null, loadedAt: 0 };
    void refreshLibraryVideoIndex({ force: true });
  };
  const cleanupConfirmations = createCleanupConfirmationStore();
  const cleanupTask = createCleanupTaskController({
    verifyEntry: async (entry) => {
      const config = await loadAppConfig();
      const root = normalizeMediaRootsFromConfig(config).find((item) => item.id === entry.rootId);
      if (!root) return { ok: false, status: "failed", reason: "UNKNOWN_ROOT", message: "媒体库已经不在配置里。" };
      return verifyCleanupEntry({
        root,
        entry,
        downloadState: await resolveCleanupDownloadState(config),
        lstat,
        realpath,
      });
    },
    removeFile: (filePath, entry) => entry?.entryKind === "directory"
      ? rmdir(filePath)
      : rm(filePath, { force: false }),
    onEntryRemoved: async (entry) => {
      const store = await getLocalDataStore();
      store.deleteMediaScanEntry(entry.rootId, entry.relativePath);
      markCleanupContentChanged();
      // 用户可能试看过这个文件，probe 缓存留着就是孤儿行。
      store.deleteMediaProbeCache?.(entry.rootId, entry.relativePath);
      invalidateMediaRootsScanSnapshot();
    },
  });
  const resolveCleanupRootIds = async () => {
    const config = await loadAppConfig();
    const roots = normalizeMediaRootsFromConfig(config).filter((root) => {
      const rootPath = root.source === "browser" ? root.localPath || "" : root.path;
      return Boolean(rootPath) && path.isAbsolute(rootPath);
    });
    const store = await getLocalDataStore();
    return { config, roots, store, commits: store.loadMediaScanRootCommits() };
  };
  const requireCleanupInventory = async (inventoryId) => {
    const { roots, commits } = await resolveCleanupRootIds();
    return matchesInventoryId(inventoryId, { rootIds: roots.map((root) => root.id), commits });
  };
  const scanPhotoAlbumsOnce = async () => {
    if (!photoAlbumsScanPromise) {
      photoAlbumsScanPromise = (async () => {
        const scan = await scanConfiguredPhotoAlbums(await loadAppConfig());
        const store = await getLocalDataStore();
        store.savePhotoAlbumScanCache({
          rootId: serverPhotoAlbumCacheRootId,
          rootName: serverPhotoAlbumCacheRootName,
          albums: scan.albums,
          scannedFiles: scan.scannedFiles,
          updatedAt: scan.metadata?.updatedAt ?? Date.now(),
        });
        return scan;
      })().finally(() => {
        photoAlbumsScanPromise = null;
      });
    }
    return photoAlbumsScanPromise;
  };
  // 播放心跳：只有"真的在播放"才续期。刷片全库升级据此让路，避免一边看片一边被 2 路 ffmpeg 抢 CPU；
  // 窗口取 20 秒，覆盖一次上报间隔加网络抖动。
  //
  // 心跳来源必须是**显式的播放状态**（进度写入带 `playing`、挂机心跳带 `playing`、服务器端投屏读电视状态），
  // 不能见到一次进度写入就当成"在播放"：暂停、停止、离开播放器、开多路播放时都会补写一次进度，
  // 那些写入会把心跳续上，于是用户明明停了片，后台任务卡片还停在"正在播放，全库升级自动让路；停止播放后继续"。
  let lastPlaybackActivityAt = 0;
  const playbackActivityWindowMs = 20_000;
  const isPlaybackHeartbeatFresh = () => Date.now() - lastPlaybackActivityAt < playbackActivityWindowMs;
  /**
   * 记录一次播放状态上报。`playing` 为 false 时立刻清零，并让刷片分析马上继续
   * （不等 20 秒的让路重试），否则界面会一直挂着"停止播放后继续"却迟迟不见动静。
   */
  const reportPlaybackActivity = (playing) => {
    const wasPlaying = isPlaybackHeartbeatFresh();
    lastPlaybackActivityAt = playing ? Date.now() : 0;
    if (wasPlaying !== Boolean(playing)) void recommendationFeed.handlePlaybackActivity(Boolean(playing));
  };
  const recommendationFeed = createRecommendationFeedService({
    loadConfig: loadAppConfig,
    loadPlayerStore: async (view) => (await getLocalDataStore()).loadPlayerDataStore("global", view),
    loadRecommendationStore: getLocalDataStore,
    resolveMediaPath: resolveMediaPathFromConfig,
    resolveVideoPath: resolveVideoPathFromConfig,
    runProcess,
    scanMediaRoots: scanMediaRootsOnce,
    isPlaybackActive: isPlaybackHeartbeatFresh,
    isEnhancementActive: () => enhancementCastActive,
    // 统一后台队列（高能识别、马赛克修复、剪辑拼接）里只要还有在跑的重任务，就别再开刷片探针。
    // 口径按整条队列判断：只看"当前那条"会在并发两个任务时漏掉另一个。
    isOtherAnalysisRunning: () => mediaProcessingTaskManager.hasUnfinishedTasks(),
  });

  const middleware = async (request, response, next) => {
    if (!request.url?.startsWith("/api/")) {
      next();
      return;
    }

    const url = new URL(request.url, "http://127.0.0.1");
    // 参数化路由按需惰性匹配：每个分支在需要时才执行一次正则（结果按请求缓存）。
    const matchResults = new Map();
    const match = (patternName) => {
      let result = matchResults.get(patternName);
      if (result === undefined) {
        result = url.pathname.match(routePatterns[patternName]);
        matchResults.set(patternName, result);
      }
      return result;
    };

    try {
      const store = await getLocalDataStore();

      if (url.pathname === "/api/cast/enhancement" && request.method === "GET") {
        sendJson(response, 200, await loadCastEnhancementCapabilities());
        return;
      }

      if (url.pathname === "/api/cast/dlna/discovery" && request.method === "POST") {
        sendJson(response, 200, await (await getCastService()).discover());
        return;
      }

      if (url.pathname === "/api/cast/sessions" && request.method === "GET") {
        // 投屏在本机配置里被禁用时清单就是空的：这不是错误，不该用 409 让首页后台任务一直报错。
        const castConfig = await loadAppConfig();
        if (castConfig?.casting?.enabled === false) {
          sendJson(response, 200, { sessions: [], updatedAt: Date.now() });
          return;
        }
        sendJson(response, 200, (await getCastService()).listSessions());
        return;
      }

      if (url.pathname === "/api/cast/sessions" && request.method === "POST") {
        sendJson(response, 201, await (await getCastService()).createSession(await parseJsonBody(request)));
        return;
      }

      const castSessionMatch = match("castSession");
      if (castSessionMatch) {
        const sessionId = decodeURIComponent(castSessionMatch[1]);
        if (request.method === "GET") {
          sendJson(response, 200, await (await getCastService()).getSession(sessionId));
          return;
        }
        if (request.method === "PATCH") {
          sendJson(response, 200, await (await getCastService()).command(sessionId, await parseJsonBody(request)));
          return;
        }
        if (request.method === "DELETE") {
          sendJson(response, 200, await (await getCastService()).stopSession(sessionId));
          return;
        }
      }

      if (url.pathname === "/api/cast/media-tokens" && request.method === "POST") {
        sendJson(response, 201, await (await getCastService()).createMediaToken(await parseJsonBody(request)));
        return;
      }

      const castMediaTokenMatch = match("castMediaToken");
      if (castMediaTokenMatch) {
        const tokenId = decodeURIComponent(castMediaTokenMatch[1]);
        if (request.method === "PATCH") {
          sendJson(response, 200, (await getCastService()).refreshMediaToken(tokenId));
          return;
        }
        if (request.method === "DELETE") {
          sendJson(response, 200, (await getCastService()).revokeMediaToken(tokenId));
          return;
        }
      }

      if (url.pathname === "/api/recommendations/feed" && request.method === "GET") {
        sendJson(response, 200, await recommendationFeed.getFeed({
          mode: url.searchParams.get("mode"),
          cursor: url.searchParams.get("cursor"),
          limit: url.searchParams.get("limit"),
          seed: url.searchParams.get("seed"),
          purpose: url.searchParams.get("purpose"),
        }));
        return;
      }

      if (url.pathname === "/api/idle/heartbeat" && request.method === "POST") {
        // 挂机页每 5 秒一次：`playing=0` 表示挂机已暂停/正在准备，退出挂机时也会补一次，
        // 让全库升级立刻接上（没带参数按"在播放"处理，兼容旧客户端）。
        reportPlaybackActivity(url.searchParams.get("playing") !== "0");
        sendJson(response, 200, { ok: true });
        return;
      }

      if (url.pathname === "/api/recommendations/feedback" && request.method === "POST") {
        sendJson(response, 200, await recommendationFeed.recordFeedback(await parseJsonBody(request)));
        return;
      }

      if (url.pathname === "/api/recommendations/status" && request.method === "GET") {
        sendJson(response, 200, await recommendationFeed.getStatus({ mode: url.searchParams.get("mode") }));
        return;
      }

      if (url.pathname === "/api/recommendations/retry-failed" && request.method === "POST") {
        sendJson(response, 200, await recommendationFeed.retryFailedAnalyses());
        return;
      }

      // 刷片分析的显式控制：打开刷片页只分析当前页，全库升级由这里发起，并可暂停/恢复/取消。
      if (url.pathname === "/api/recommendations/analysis" && request.method === "POST") {
        const payload = await parseJsonBody(request);
        const action = typeof payload?.action === "string" ? payload.action : "";
        if (action === "upgrade") sendJson(response, 200, await recommendationFeed.startLibraryUpgrade({ mode: payload?.mode }));
        else if (action === "pause") sendJson(response, 200, await recommendationFeed.pauseAnalyses());
        else if (action === "resume") sendJson(response, 200, await recommendationFeed.resumeAnalyses());
        else if (action === "cancel") sendJson(response, 200, await recommendationFeed.cancelAnalyses());
        else throw new Error("未知的刷片分析操作。");
        return;
      }

      if (url.pathname === "/api/recommendations/blocks" && request.method === "GET") {
        sendJson(response, 200, await recommendationFeed.listBlocked());
        return;
      }

      if (url.pathname === "/api/recommendations/restore" && request.method === "POST") {
        sendJson(response, 200, await recommendationFeed.restoreBlocked(await parseJsonBody(request)));
        return;
      }

      if (url.pathname === "/api/highlights/analyze" && request.method === "POST") {
        const payload = await parseJsonBody(request);
        try {
          sendJson(response, 202, startMediaProcessingTask({
            kind: "highlight-analysis",
            videoName: typeof payload?.videoName === "string" && payload.videoName.trim() ? payload.videoName.trim() : "当前影片",
            initialStatus: "正在准备高能片段识别...",
            run: async ({ signal, onProgress }) => {
              const result = await recommendationFeed.analyzeHighlights({ ...payload, signal, onProgress });
              return { generated: result.generated };
            },
          }));
        } catch (error) {
          sendJson(response, 409, { error: error instanceof Error ? error.message : "加入后台任务队列失败。" });
        }
        return;
      }


      if (url.pathname === "/api/mosaics") {
        if (request.method === "GET") {
          sendJson(response, 200, await mosaicStore.listProjects());
          return;
        }
      }

      if (url.pathname === "/api/mosaics/features") {
        if (request.method === "POST") {
          const payload = await parseJsonBody(request);
          const sourceIds = Array.isArray(payload?.sourceIds) ? payload.sourceIds.filter((value) => typeof value === "string") : [];
          sendJson(response, 200, await mosaicStore.readFeatures(sourceIds));
          return;
        }
        if (request.method === "PUT") {
          const payload = await parseJsonBody(request);
          await mosaicStore.writeFeatures(Array.isArray(payload?.features) ? payload.features : []);
          sendJson(response, 200, { ok: true });
          return;
        }
      }

      const mosaicAssetMatch = match("mosaicAsset");
      if (mosaicAssetMatch) {
        const projectId = sanitizeStorageId(decodeURIComponent(mosaicAssetMatch[1]));
        const kind = mosaicAssetMatch[2];
        if (!projectId) {
          sendJson(response, 400, { error: "Invalid mosaic project id." });
          return;
        }
        if (request.method === "GET") {
          try {
            const asset = await mosaicStore.readAsset(projectId, kind);
            sendBlob(response, 200, asset.buffer, { contentType: asset.contentType, cacheControl: "no-cache" });
          } catch {
            response.statusCode = 404;
            response.end();
          }
          return;
        }
        if (request.method === "PUT") {
          const rawBody = await readBody(request);
          await mosaicStore.writeAsset(projectId, kind, rawBody, request.headers["content-type"]);
          sendJson(response, 200, { ok: true });
          return;
        }
      }

      const mosaicProjectMatch = match("mosaicProject");
      if (mosaicProjectMatch) {
        const projectId = sanitizeStorageId(decodeURIComponent(mosaicProjectMatch[1]));
        if (!projectId) {
          sendJson(response, 400, { error: "Invalid mosaic project id." });
          return;
        }
        if (request.method === "GET") {
          const project = await mosaicStore.readProject(projectId);
          sendJson(response, project ? 200 : 404, project ?? { error: "Mosaic project not found." });
          return;
        }
        if (request.method === "PUT") {
          await mosaicStore.writeProject(projectId, await parseJsonBody(request));
          sendJson(response, 200, { ok: true });
          return;
        }
        if (request.method === "DELETE") {
          await mosaicStore.deleteProject(projectId);
          sendJson(response, 200, { ok: true });
          return;
        }
      }

      if (url.pathname === "/api/local-config" && request.method === "GET") {
        sendJson(response, 200, createPublicLocalConfig(await loadAppConfig(), await getTools(), env, await getLadaAvailable()));
        return;
      }

      if (url.pathname === "/api/media/lada/options" && request.method === "GET") {
        if (!await getLadaAvailable()) {
          sendJson(response, 404, { error: "未找到 D:\\lada\\lada-cli.exe。" });
          return;
        }
        sendJson(response, 200, await loadLadaCapabilities());
        return;
      }

      if (url.pathname === "/api/media-roots/scan" && request.method === "GET") {
        sendJson(response, 200, await scanMediaRootsOnce({ force: true }));
        return;
      }

      if (url.pathname === "/api/media-roots/downloads" && request.method === "GET") {
        const config = await loadAppConfig();
        sendJson(response, 200, await thunderDownloadMonitor.listMediaDownloads({
          roots: normalizeMediaRootsFromConfig(config),
        }));
        return;
      }

      if (url.pathname === "/api/media-roots/cleanup-inventory" && request.method === "GET") {
        const config = await loadAppConfig();
        sendJson(response, 200, await buildCleanupInventory({
          config,
          store,
          downloadState: await resolveCleanupDownloadState(config),
          category: url.searchParams.get("category") ?? "",
          // 媒体库筛选是多选：同名参数可以重复出现。
          rootIds: url.searchParams.getAll("rootId"),
          query: url.searchParams.get("query") ?? "",
          sort: url.searchParams.get("sort") ?? "size-desc",
          page: url.searchParams.get("page") ?? 1,
          pageSize: url.searchParams.get("pageSize") ?? 50,
          isScanRunning: Boolean(mediaRootsScanPromise),
        }));
        return;
      }

      if (url.pathname === "/api/media-roots/cleanup/browse" && request.method === "GET") {
        try {
          const config = await loadAppConfig();
          const store = await getLocalDataStore();
          sendJson(response, 200, await buildCleanupBrowse({
            config,
            store,
            downloadState: await resolveCleanupDownloadState(config),
            rootId: url.searchParams.get("rootId") ?? "",
            filterRootIds: url.searchParams.getAll("filterRootId"),
            directory: url.searchParams.get("directory") ?? "",
            view: url.searchParams.get("view") === "list" ? "list" : "folders",
            category: url.searchParams.get("category") ?? "",
            query: url.searchParams.get("query") ?? "",
            sort: url.searchParams.get("sort") ?? "size-desc",
            page: url.searchParams.get("page") ?? 1,
            pageSize: url.searchParams.get("pageSize") ?? 50,
          }));
        } catch (error) {
          sendJson(response, Number(error?.status) || 500, { error: error instanceof Error ? error.message : "目录清单加载失败。", code: error?.code || "browseFailed" });
        }
        return;
      }

      if (url.pathname === "/api/media-roots/cleanup/open-directory" && request.method === "POST") {
        const payload = await parseJsonBody(request);
        const rootId = typeof payload?.rootId === "string" ? payload.rootId : "";
        const roots = normalizeMediaRootsFromConfig(await loadAppConfig());
        const root = roots.find((item) => item.id === rootId);
        if (!root) {
          sendJson(response, 404, { error: "这个媒体库已经不在配置里了。", code: "rootNotFound" });
          return;
        }
        const opened = await openCleanupDirectory({ root, directory: payload?.directory, cwd: dataRoot });
        if (opened.ok) sendJson(response, 200, opened);
        else sendJson(response, opened.code === "DIRECTORY_MISSING" ? 404 : opened.code === "NO_LOCAL_PATH" ? 409 : 400, { error: opened.message, code: opened.code });
        return;
      }

      if (url.pathname === "/api/media-roots/cleanup/reveal" && request.method === "POST") {
        const payload = await parseJsonBody(request);
        const rootId = typeof payload?.rootId === "string" ? payload.rootId : "";
        const relativePath = typeof payload?.relativePath === "string" ? payload.relativePath : "";
        const roots = normalizeMediaRootsFromConfig(await loadAppConfig());
        const root = roots.find((item) => item.id === rootId);
        if (!root) {
          sendJson(response, 404, { error: "这个媒体库已经不在配置里了，请重新扫描媒体库。", code: "ROOT_NOT_FOUND" });
          return;
        }
        // 工作目录固定成数据目录：文件管理器进程不继承服务进程的 cwd，相对路径就没法被误解成 cwd。
        const revealed = await revealCleanupEntry({ root, relativePath, cwd: dataRoot });
        if (revealed.ok) {
          sendJson(response, 200, { absolutePath: revealed.absolutePath, directory: revealed.directory });
          return;
        }
        const status = revealed.code === "NO_LOCAL_PATH" ? 409
          : revealed.code === "TARGET_MISSING" ? 404
            : revealed.code === "OUTSIDE_ROOT" ? 403
              : 400;
        sendJson(response, status, { error: revealed.message, code: revealed.code });
        return;
      }

      if ((url.pathname === "/api/media-roots/cleanup/selection-summary"
        || url.pathname === "/api/media-roots/cleanup/selection-items") && request.method === "POST") {
        const payload = await parseJsonBody(request);
        const inventoryId = typeof payload?.inventoryId === "string" ? payload.inventoryId : "";
        const { config, roots, store: cleanupStore, commits } = await resolveCleanupRootIds();
        if (!inventoryId || !matchesInventoryId(inventoryId, { rootIds: roots.map((root) => root.id), commits })) {
          sendJson(response, 409, { error: "清单已经变化，请刷新后重新选择。", code: "inventoryStale" });
          return;
        }
        let resolvedItems;
        try {
          const downloadState = await resolveCleanupDownloadState(config);
          if (!matchesCleanupSelectionVersion(payload?.selection, roots, commits, downloadState)) {
            sendJson(response, 409, { error: "清单或下载保护状态已经变化，请重新选择。", code: "selectionChanged" });
            return;
          }
          resolvedItems = resolveCleanupSelection({
            store: cleanupStore,
            commits,
            rootIds: roots.map((root) => root.id),
            selection: payload?.selection,
            downloadState,
          });
        } catch (error) {
          sendJson(response, Number(error?.status) || 400, { error: error instanceof Error ? error.message : "选择范围无效。", code: error?.code || "invalidSelection" });
          return;
        }
        const selectableItems = resolvedItems.filter((item) => item.selectable);
        if (url.pathname.endsWith("selection-summary")) {
          sendJson(response, 200, {
            selectionRevision: Number(payload?.selectionRevision) || 0,
            summary: summarizeCleanupSelection(selectableItems),
            blockedCount: resolvedItems.length - selectableItems.length,
          });
          return;
        }
        const pageSize = Math.min(200, Math.max(1, Number(payload?.pageSize) || 50));
        const pageCount = Math.max(1, Math.ceil(selectableItems.length / pageSize));
        const page = Math.min(pageCount, Math.max(1, Number(payload?.page) || 1));
        sendJson(response, 200, {
          selectionRevision: Number(payload?.selectionRevision) || 0,
          items: selectableItems.slice((page - 1) * pageSize, page * pageSize),
          page: { page, pageSize, total: selectableItems.length, pageCount },
        });
        return;
      }

      if (url.pathname === "/api/media-roots/cleanup/prepare" && request.method === "POST") {
        const payload = await parseJsonBody(request);
        const inventoryId = typeof payload?.inventoryId === "string" ? payload.inventoryId : "";
        const { config, roots, store: cleanupStore, commits } = await resolveCleanupRootIds();
        if (!inventoryId || !matchesInventoryId(inventoryId, { rootIds: roots.map((root) => root.id), commits })) {
          sendJson(response, 409, {
            error: "清单已经变化，请刷新清单后重新确认。",
            code: "inventoryStale",
          });
          return;
        }
        let items;
        try {
          const downloadState = await resolveCleanupDownloadState(config);
          if (!matchesCleanupSelectionVersion(payload?.selection, roots, commits, downloadState)) {
            sendJson(response, 409, { error: "清单或下载保护状态已经变化，请重新选择。", code: "selectionChanged" });
            return;
          }
          items = resolveCleanupSelection({
            store: cleanupStore,
            commits,
            rootIds: roots.map((root) => root.id),
            selection: payload?.selection,
            downloadState,
          });
        } catch (error) {
          sendJson(response, Number(error?.status) || 400, { error: error instanceof Error ? error.message : "选择范围无效。", code: error?.code || "invalidSelection" });
          return;
        }
        const selectableItems = items.filter((item) => item.selectable);
        // 空选择不是错误：取消最后一个勾选、或「当前筛选」一条都没匹配到都会走到这里。
        // 这类请求回一份 0 的汇总（页面用它显示「已选 0 个」）即可，不要让界面弹
        // 「选中的文件都不可删除」——用户什么都没选，那不是问题。
        if (shouldRejectCleanupSelection(items)) {
          sendJson(response, 400, { error: "选中的文件都不可删除（可能是正在下载的任务或清单已过期）。" });
          return;
        }
        const deduplicated = await dedupeCleanupSelectionByRealPath(selectableItems, roots);
        const blockedCount = items.length - selectableItems.length;
        const summary = { ...summarizeCleanupSelection(deduplicated.items), blockedCount };
        const confirmationId = cleanupConfirmations.create({
          inventoryId,
          items: deduplicated.items.map((item) => ({
            rootId: item.rootId,
            relativePath: item.relativePath,
            name: item.name,
            size: item.size,
            lastModified: item.lastModified,
            category: item.category,
            entryKind: item.entryKind,
          })),
          summary,
        });
        sendJson(response, 200, {
          confirmationId,
          expiresAt: Date.now() + cleanupConfirmationTtlMs,
          summary,
          blockedCount,
          mergedDuplicateCount: deduplicated.mergedDuplicateCount,
          scopeSelection: payload?.selection?.mode === "scopes",
        });
        return;
      }

      if (url.pathname === "/api/media-roots/cleanup" && request.method === "POST") {
        const payload = await parseJsonBody(request);
        const confirmationId = typeof payload?.confirmationId === "string" ? payload.confirmationId : "";
        const confirmation = cleanupConfirmations.read(confirmationId);
        if (!confirmation) {
          sendJson(response, 409, { error: "确认信息已过期，请重新确认。", code: "confirmationExpired" });
          return;
        }
        if (!confirmation.items.length) {
          // 空确认（prepare 时空选择会给出 0 的汇总）不该启动一个什么都不删的任务。
          sendJson(response, 400, { error: "这份确认里没有可删除的文件。" });
          return;
        }
        if (!await requireCleanupInventory(confirmation.inventoryId)) {
          sendJson(response, 409, { error: "清单已经变化，请刷新清单后重新确认。", code: "inventoryStale" });
          return;
        }
        if (cleanupTask.isRunning()) {
          sendJson(response, 409, { error: "已经有一个清理任务在进行中。", code: "taskBusy" });
          return;
        }
        const consumed = cleanupConfirmations.consume(confirmationId);
        if (!consumed) {
          sendJson(response, 409, { error: "确认信息已经被使用，请重新确认。", code: "confirmationConsumed" });
          return;
        }
        sendNdjson(response, 200);
        const unsubscribe = cleanupTask.subscribe((event) => {
          writeStreamEvent(response, event);
        });
        response.on("close", () => unsubscribe());
        try {
          await cleanupTask.start({ ...consumed, confirmationId });
        } catch (error) {
          // 任务还没真正开始就把确认还回去，别让用户重新点一遍「准备」。
          cleanupConfirmations.release(confirmationId);
          writeStreamEvent(response, { type: "error", error: error instanceof Error ? error.message : "清理任务启动失败。" });
        } finally {
          unsubscribe();
          response.end();
        }
        return;
      }

      if (url.pathname === "/api/media-roots/cleanup-task" && request.method === "GET") {
        sendJson(response, 200, cleanupTask.getState(true));
        return;
      }

      if (url.pathname === "/api/media-roots/cleanup-task/pause" && request.method === "POST") {
        try {
          sendJson(response, 200, cleanupTask.pause());
        } catch (error) {
          sendJson(response, 409, { error: error instanceof Error ? error.message : "清理任务没有在运行。" });
        }
        return;
      }

      if (url.pathname === "/api/media-roots/cleanup-task/resume" && request.method === "POST") {
        try {
          sendJson(response, 200, cleanupTask.resume());
        } catch (error) {
          sendJson(response, 409, { error: error instanceof Error ? error.message : "清理任务没有暂停。" });
        }
        return;
      }

      if (url.pathname === "/api/media-roots/cleanup-task" && request.method === "DELETE") {
        try {
          sendJson(response, 200, cleanupTask.cancel());
        } catch (error) {
          sendJson(response, 409, { error: error instanceof Error ? error.message : "清理任务没有在运行。" });
        }
        return;
      }

      if (url.pathname === "/api/media-roots/scan-status" && request.method === "GET") {
        sendJson(response, 200, mediaScanTaskSnapshot ?? store.loadMediaScanTaskSnapshot() ?? {
          status: "idle",
          rootsTotal: 0,
          rootsCompleted: 0,
          visitedFiles: 0,
          reusedFiles: 0,
          changedFiles: 0,
        });
        return;
      }

      if (url.pathname === "/api/media-roots/scan-cache") {
        if (request.method === "GET") {
          const cached = mediaRootScanCache.get("global");
          if (cached) {
            sendSerializedJson(response, 200, cached.serialized, { cacheStatus: "HIT", timings: { cache: 0 } });
            return;
          }
          const startedAt = performance.now();
          const payload = store.loadMediaRootScanCache();
          if (!payload) {
            sendJson(response, 404, { error: "Media root scan cache not found." }, { cacheStatus: "MISS" });
            return;
          }
          const serialized = JSON.stringify(payload);
          mediaRootScanCache.set("global", { serialized }, Buffer.byteLength(serialized));
          sendSerializedJson(response, 200, serialized, {
            cacheStatus: "MISS",
            timings: { sqlite: performance.now() - startedAt },
          });
          return;
        }
        if (request.method === "PUT") {
          const payload = await parseJsonBody(request);
          store.saveMediaRootScanCache(payload);
          const serialized = JSON.stringify(payload);
          mediaRootScanCache.set("global", { serialized }, Buffer.byteLength(serialized));
          invalidateLibraryVideoIndex();
          sendJson(response, 200, { ok: true });
          return;
        }
      }

      if (url.pathname === "/api/photo-albums/scan" && request.method === "GET") {
        sendJson(response, 200, await scanPhotoAlbumsOnce());
        return;
      }

      if (url.pathname === "/api/local-config/media-root" && request.method === "POST") {
        const payload = await parseJsonBody(request);
        const mediaRoot = await upsertMediaRoot(payload);
        invalidateMediaRootsScanSnapshot();
        sendJson(response, 200, {
          ...createPublicLocalConfig(await loadAppConfig(), await getTools(), env, await getLadaAvailable()),
          mediaRoot,
        });
        return;
      }

      if (url.pathname === "/api/local-config/media-root" && request.method === "PATCH") {
        if (mediaRootsScanPromise) {
          throw createApiError(409, "媒体库正在扫描，请扫描完成后再修改信息。");
        }
        const payload = await parseJsonBody(request);
        let result;
        try {
          result = await updateMediaRootInfo(payload);
        } catch (error) {
          throw classifyMediaRootInfoError(error);
        }
        invalidateMediaRootsScanSnapshot();
        sendJson(response, 200, {
          ...createPublicLocalConfig(result.config, await getTools(), env, await getLadaAvailable()),
          mediaRoot: result.mediaRoot,
          changes: result.changes,
        });
        return;
      }

      if (url.pathname === "/api/local-config/media-root" && request.method === "DELETE") {
        if (mediaRootsScanPromise) {
          throw createApiError(409, "媒体库正在扫描，请扫描完成后再移除。");
        }
        const payload = await parseJsonBody(request);
        const result = await removeMediaRoot(payload);
        invalidateMediaRootsScanSnapshot();
        sendJson(response, 200, {
          ...createPublicLocalConfig(result.config, await getTools(), env, await getLadaAvailable()),
          mediaRoot: result.mediaRoot,
        });
        return;
      }

      if (url.pathname === "/api/local-config/media-root/local-path" && request.method === "PUT") {
        const payload = await parseJsonBody(request);
        const result = await updateMediaRootLocalPath(payload);
        invalidateMediaRootsScanSnapshot();
        sendJson(response, 200, {
          ...createPublicLocalConfig(result.config, await getTools(), env, await getLadaAvailable()),
          mediaRoot: result.mediaRoot,
        });
        return;
      }

      if (url.pathname === "/api/cache-status" && request.method === "GET") {
        sendJson(response, 200, await createCacheStatus(thumbnailMemoryCache.stats()));
        return;
      }

      if (url.pathname === "/api/cache-status/clear" && request.method === "POST") {
        const payload = await parseJsonBody(request);
        const result = await clearCacheItems(payload, thumbnailMemoryCache.stats());
        if (result.cleared.includes("thumbnails")) {
          thumbnailMemoryCache.clear();
          result.status = await createCacheStatus(thumbnailMemoryCache.stats());
        }
        sendJson(response, 200, result);
        return;
      }

      // 浏览器解不了的图片（TIFF）预览：就地用 ffmpeg 转成 PNG 再发回缓存文件。
      // 走查询参数而不是路径段，避免和上面的 /api/media/<rootId>/<相对路径> 抢路由。
      if (url.pathname === "/api/media/image-preview" && (request.method === "GET" || request.method === "HEAD")) {
        const config = await loadAppConfig();
        const rootId = url.searchParams.get("rootId") ?? "";
        const relativePath = url.searchParams.get("relativePath") ?? "";
        const root = findMediaRoot(config, rootId);
        if (!root) {
          sendJson(response, 400, { error: "Unknown media root." });
          return;
        }
        if (root.source === "browser" && !root.localPath) {
          sendJson(response, 409, { error: "浏览器媒体库需要先配置本机路径，才能由服务端转换图片预览。" });
          return;
        }
        const sourcePath = resolveImagePreviewSourcePathFromConfig(config, rootId, relativePath);
        await ensureFileExists(sourcePath);
        if (!(await getTools()).ffmpeg) {
          sendJson(response, 409, { error: "未检测到 ffmpeg，无法把这张图片转成浏览器可显示的样子。" });
          return;
        }
        const sourceStat = await stat(sourcePath);
        const previewId = createImagePreviewCacheId(rootId, relativePath, sourceStat.size, Math.round(sourceStat.mtimeMs));
        const generated = await imagePreviewService.generate({ previewId, sourcePath });
        // 缓存文件名以 .png 结尾，sendMediaFile 会据此给出 image/png 并支持 Range/HEAD。
        await sendMediaFile(request, response, generated.filePath);
        return;
      }

      const mediaMatch = match("media");
      if (mediaMatch && request.method === "GET") {
        const rootId = decodeURIComponent(mediaMatch[1]);
        const relativePath = mediaMatch[2].split("/").map((segment) => decodeURIComponent(segment)).join("/");
        const filePath = resolveMediaPathFromConfig(await loadAppConfig(), rootId, relativePath);
        await sendMediaFile(request, response, filePath);
        return;
      }

      const compatibleMediaMatch = match("compatibleMedia");
      if (compatibleMediaMatch && request.method === "GET") {
        const filePath = resolveCompatibleMediaPath(compatibleMediaRoot, compatibleMediaMatch[1]);
        await sendMediaFile(request, response, filePath);
        return;
      }

      if (url.pathname === "/api/media/probe" && request.method === "POST") {
        const payload = await parseJsonBody(request);
        sendJson(response, 200, await probeMedia(await loadAppConfig(), payload, store));
        return;
      }

      if ((url.pathname === "/api/media/compatible/create" || url.pathname === "/api/media/compatible/remux") && request.method === "POST") {
        if (enhancementCastActive) {
          sendJson(response, 409, { error: "投屏画质增强正在使用 GPU，请关闭增强后再生成兼容版。" });
          return;
        }
        const payload = await parseJsonBody(request);
        await streamCreateCompatibleMedia(await loadAppConfig(), payload, request, response);
        return;
      }

      if (url.pathname === "/api/media/processing-task" && request.method === "GET") {
        // 先认领上次没跑完的任务：否则页面刷新后只会看到"暂无后台任务"，
        // 而残留进程还在往磁盘里写。
        await recoverInterruptedMediaProcessingTasks();
        sendJson(response, 200, mediaProcessingTaskApi.get());
        return;
      }

      if (url.pathname === "/api/media/processing-task" && request.method === "DELETE") {
        const payload = await parseJsonBody(request);
        try {
          sendJson(response, 200, mediaProcessingTaskApi.cancel(payload));
        } catch (error) {
          sendJson(response, 404, { error: error instanceof Error ? error.message : "媒体处理任务不存在或已结束。" });
        }
        return;
      }

      // 排队中的任务置顶：队列只按顺序放行，没有这个入口用户只能把前面的任务逐个取消。
      if (url.pathname === "/api/media/processing-task/priority" && request.method === "POST") {
        const payload = await parseJsonBody(request);
        try {
          sendJson(response, 200, mediaProcessingTaskApi.moveToFront(payload));
        } catch (error) {
          sendJson(response, 404, { error: error instanceof Error ? error.message : "媒体处理任务不存在或已结束。" });
        }
        return;
      }

      if (url.pathname === "/api/media/highlight-montage" && request.method === "POST") {
        const payload = await parseJsonBody(request);
        const config = await loadAppConfig();
        const root = findMediaRoot(config, payload?.rootId);
        assertMontageMediaRoot(root);
        const sourcePath = resolveVideoPathFromConfig(config, root.id, payload?.relativePath);
        await ensureFileExists(sourcePath);
        const sourceVideoId = typeof payload?.sourceVideoId === "string" ? payload.sourceVideoId : "";
        const sourceHighlights = Array.isArray(payload?.highlights)
          ? payload.highlights
          : store.loadPlayerDataStore("global").videoHighlights[sourceVideoId] ?? [];
        const relationGroupId = resolveGeneratedRelationGroupId(root.id, payload?.relativePath, sourcePath, payload?.relationGroupId);
        try {
          sendJson(response, 202, startMediaProcessingTask({
            kind: "montage",
            videoName: path.basename(sourcePath),
            sourcePath,
            initialStatus: "正在准备剪辑任务...",
            run: ({ signal, onProgress }) => createHighlightMontage({
              runProcess,
              sourcePath,
              rootId: root.id,
              relativePath: payload?.relativePath,
              sourceVideoId,
              relationGroupId,
              mode: payload?.mode === "lossless" ? "lossless" : "precise",
              segments: payload?.segments,
              sourceHighlights,
              signal,
              onProgress,
              persistMetadata: (videoId, highlights) => store.copyVideoMetadata("global", sourceVideoId, videoId, {
                actorIds: payload?.actorIds,
                highlights,
              }),
            }).then((result) => {
              persistGeneratedVideoVersionRelation(store, {
                groupId: relationGroupId,
                sourceVideoId,
                targetVideoId: result.videoId,
                role: result.role,
              });
              return result;
            }),
          }));
        } catch (error) {
          sendJson(response, 409, { error: error instanceof Error ? error.message : "加入后台任务队列失败。" });
        }
        return;
      }

      if (url.pathname === "/api/media/lada/restore" && request.method === "POST") {
        const payload = await parseJsonBody(request);
        const config = await loadAppConfig();
        const root = findMediaRoot(config, payload?.rootId);
        if (!await getLadaAvailable()) throw new Error("未找到 D:\\lada\\lada-cli.exe。");
        assertLadaMediaRoot(root);
        const sourcePath = resolveVideoPathFromConfig(config, root.id, payload?.relativePath);
        await ensureFileExists(sourcePath);
        const capabilities = await loadLadaCapabilities();
        const sourceVideoId = typeof payload?.sourceVideoId === "string" ? payload.sourceVideoId : "";
        const sourceHighlights = Array.isArray(payload?.highlights)
          ? payload.highlights
          : store.loadPlayerDataStore("global").videoHighlights[sourceVideoId] ?? [];
        const relationGroupId = resolveGeneratedRelationGroupId(root.id, payload?.relativePath, sourcePath, payload?.relationGroupId);
        try {
          sendJson(response, 202, startMediaProcessingTask({
            kind: "lada",
            videoName: path.basename(sourcePath),
            sourcePath,
            initialStatus: "正在准备马赛克修复...",
            run: ({ signal, onProgress }) => restoreVideoWithLada({
              runProcess,
              sourcePath,
              rootId: root.id,
              relativePath: payload?.relativePath,
              sourceVideoId,
              relationGroupId,
              sourceHighlights,
              highlightsOnly: payload?.highlightsOnly === true,
              highlightMontageMode: payload?.highlightMontageMode === "precise" ? "precise" : "lossless",
              options: payload?.options,
              capabilities,
              signal,
              onProgress,
              persistHighlights: (videoId, highlights) => payload?.highlightsOnly === true
                ? store.copyVideoMetadata("global", sourceVideoId, videoId, { highlights: [] })
                : store.replaceVideoHighlights("global", videoId, highlights),
            }).then((result) => {
              persistGeneratedVideoVersionRelation(store, {
                groupId: relationGroupId,
                sourceVideoId,
                targetVideoId: result.videoId,
                role: result.role,
              });
              return result;
            }),
          }));
        } catch (error) {
          sendJson(response, 409, { error: error instanceof Error ? error.message : "加入后台任务队列失败。" });
        }
        return;
      }

      if (url.pathname === "/api/media/compatible" && request.method === "DELETE") {
        const payload = await parseJsonBody(request);
        sendJson(response, 200, await deleteCompatibleMedia(await loadAppConfig(), payload));
        return;
      }

      if (url.pathname === "/api/media/video" && request.method === "DELETE") {
        const payload = await parseJsonBody(request);
        sendJson(response, 200, await deleteMediaVideo(await loadAppConfig(), payload));
        return;
      }

      if (url.pathname === "/api/media/video/rename" && request.method === "POST") {
        const payload = await parseJsonBody(request);
        const result = await renameMediaVideo(await loadAppConfig(), payload);
        invalidateMediaRootsScanSnapshot();
        sendJson(response, 200, result);
        return;
      }

      if (url.pathname === "/api/photo-albums/photo" && request.method === "DELETE") {
        const payload = await parseJsonBody(request);
        sendJson(response, 200, await deletePhotoImage(await loadAppConfig(), payload));
        return;
      }

      if (url.pathname === "/api/photo-albums/album" && request.method === "DELETE") {
        const payload = await parseJsonBody(request);
        sendJson(response, 200, await deleteConfiguredPhotoAlbum(
          await loadAppConfig(),
          payload?.rootId,
          payload?.relativePath,
        ));
        return;
      }

      if (url.pathname === "/api/subtitles/embedded/probe" && request.method === "POST") {
        const payload = await parseJsonBody(request);
        sendJson(response, 200, await embeddedSubtitles.probeEmbeddedSubtitles(await loadAppConfig(), payload));
        return;
      }

      if (url.pathname === "/api/subtitles/translated" && request.method === "POST") {
        const payload = await parseJsonBody(request);
        const subtitle = await findTranslatedSubtitle(
          await loadAppConfig(),
          payload?.rootId,
          payload?.relativePath,
        );
        sendJson(response, 200, { subtitle });
        return;
      }

      if (url.pathname === "/api/subtitles/embedded/extract" && request.method === "POST") {
        const payload = await parseJsonBody(request);
        sendJson(response, 200, await embeddedSubtitles.extractEmbeddedSubtitle(await loadAppConfig(), payload));
        return;
      }

      if (url.pathname === "/api/subtitles/embedded/cached" && request.method === "POST") {
        const payload = await parseJsonBody(request);
        sendJson(response, 200, await embeddedSubtitles.readCachedEmbeddedSubtitle(await loadAppConfig(), payload));
        return;
      }

      if (url.pathname === "/api/danmaku/fetch" && request.method === "POST") {
        const payload = await parseJsonBody(request);
        sendJson(response, 200, await fetchDanmakuSource(payload));
        return;
      }

      if (url.pathname === "/api/danmaku/source" && request.method === "POST") {
        const payload = await parseJsonBody(request);
        sendJson(response, 200, await readDanmakuSource(payload?.sourceId));
        return;
      }

      if (url.pathname === "/api/ai/subtitles/summarize" && request.method === "POST") {
        const payload = await parseJsonBody(request);
        await streamSubtitleSummary(env, payload, response);
        return;
      }

      if (url.pathname === "/api/ai/subtitles/ask" && request.method === "POST") {
        const payload = await parseJsonBody(request);
        await streamSubtitleAnswer(env, payload, response);
        return;
      }

      if (url.pathname === "/api/ai/subtitles/recap" && request.method === "POST") {
        const payload = await parseJsonBody(request);
        await streamProgressRecap(env, payload, response);
        return;
      }

      if (url.pathname === "/api/ai/duplicate/name-similarity" && request.method === "POST") {
        const payload = await parseJsonBody(request);
        sendJson(response, 200, await scoreDuplicateNameSimilarityWithAi(env, payload));
        return;
      }

      if (url.pathname === "/api/ai/command/intent" && request.method === "POST") {
        const payload = await parseJsonBody(request);
        sendJson(response, 200, await resolveCommandIntentWithAi(env, payload));
        return;
      }

      if (url.pathname === "/api/player-data/global") {
        if (request.method === "GET") {
          const startedAt = performance.now();
          const view = url.searchParams.get("view");
          const payload = store.loadPlayerDataStore("global", view === "startup" || view === "deferred" ? view : undefined);
          const responsePayload = view === "startup"
            ? createPlayerStartupData(payload)
            : view === "deferred"
              ? createPlayerDeferredData(payload)
              : payload;
          sendJson(response, responsePayload ? 200 : 404, responsePayload ?? { error: "Global data not found." }, {
            timings: { sqlite: performance.now() - startedAt },
          });
          return;
        }

        if (request.method === "PUT") {
          const payload = await parseJsonBody(request);
          store.savePlayerDataStore("global", payload);
          sendJson(response, 200, { ok: true });
          return;
        }

        if (request.method === "PATCH") {
          const payload = await parseJsonBody(request);
          store.patchPlayerDataStore("global", payload);
          sendJson(response, 200, { ok: true });
          return;
        }
      }

      if (url.pathname === "/api/player-data/video-version-relations/infer" && request.method === "POST") {
        const payload = await parseJsonBody(request);
        const libraryId = relationLibraryId(url, payload);
        const videos = Array.isArray(payload?.videos) ? payload.videos : store.loadMediaRootScanCache()?.videos ?? [];
        const persistedGroups = store.loadVideoVersionRelationGroups(libraryId);
        const groups = mergeVideoVersionRelationGroups(videos, persistedGroups);
        if (payload?.dryRun !== true) {
          const config = await loadAppConfig();
          for (const group of groups) await validateVideoVersionRelationGroup(config, group);
          store.replaceVideoVersionRelationGroups(libraryId, groups);
        }
        sendJson(response, 200, { libraryId, dryRun: payload?.dryRun === true, groups, candidates: createInferredVideoVersionRelationGroups(videos) });
        return;
      }

      if (url.pathname === "/api/player-data/video-version-relations" && request.method === "GET") {
        const libraryId = relationLibraryId(url);
        sendJson(response, 200, { libraryId, groups: store.loadVideoVersionRelationGroups(libraryId) });
        return;
      }

      const videoVersionRelationMemberMatch = match("videoVersionRelationMember");
      if (videoVersionRelationMemberMatch) {
        const groupId = sanitizeStorageId(decodeURIComponent(videoVersionRelationMemberMatch[1]));
        const videoId = decodeURIComponent(videoVersionRelationMemberMatch[2]);
        if (!groupId) {
          sendJson(response, 400, { error: "Invalid video version relation group id." });
          return;
        }
        if (request.method === "DELETE") {
          const libraryId = relationLibraryId(url);
          store.deleteVideoVersionRelationMember(libraryId, groupId, videoId);
          sendJson(response, 200, { ok: true });
          return;
        }
      }

      const videoVersionRelationGroupMatch = match("videoVersionRelationGroup");
      if (videoVersionRelationGroupMatch) {
        const groupId = sanitizeStorageId(decodeURIComponent(videoVersionRelationGroupMatch[1]));
        if (!groupId) {
          sendJson(response, 400, { error: "Invalid video version relation group id." });
          return;
        }
        if (request.method === "PUT") {
          const payload = await parseJsonBody(request);
          const libraryId = relationLibraryId(url, payload);
          const group = normalizeVideoVersionRelationGroup(payload?.group ?? payload, groupId);
          if (!group || group.id !== groupId) throw createApiError(400, "Invalid video version relation group.");
          await validateVideoVersionRelationGroup(await loadAppConfig(), group);
          store.upsertVideoVersionRelationGroup(libraryId, group);
          const savedGroup = store.loadVideoVersionRelationGroups(libraryId).find((item) => item.id === groupId);
          sendJson(response, 200, { group: savedGroup ?? group });
          return;
        }
      }

      if (url.pathname === "/api/photo-albums/global") {
        if (request.method === "GET") {
          const payload = store.loadPhotoAlbumStore();
          sendJson(response, payload ? 200 : 404, payload ?? { error: "Photo album data not found." });
          return;
        }

        if (request.method === "PUT") {
          const payload = await parseJsonBody(request);
          store.savePhotoAlbumStore(payload);
          sendJson(response, 200, { ok: true });
          return;
        }
      }

      const progressMatch = match("progress");
      if (progressMatch) {
        const videoId = decodeURIComponent(progressMatch[1]);
        if (request.method === "PUT") {
          const payload = await parseJsonBody(request);
          // `playing` 是客户端对"此刻是否真的在播"的显式声明（写进度自带 5 秒一次的心跳）。
          // 没带这个参数说明这次写入与播放无关（例如批量改写进度）：保持心跳原样，不能顺手续期。
          const playingParam = url.searchParams.get("playing");
          if (playingParam !== null) reportPlaybackActivity(playingParam !== "0");
          store.upsertProgress("global", videoId, payload);
          sendJson(response, 200, { ok: true });
          return;
        }
        if (request.method === "DELETE") {
          store.upsertProgress("global", videoId, null);
          sendJson(response, 200, { ok: true });
          return;
        }
      }

      const favoriteMatch = match("favorite");
      if (favoriteMatch) {
        const videoId = decodeURIComponent(favoriteMatch[1]);
        if (request.method === "PUT" || request.method === "DELETE") {
          store.setFavorite("global", videoId, request.method === "PUT");
          sendJson(response, 200, { ok: true });
          return;
        }
      }

      const tagsMatch = match("tags");
      if (tagsMatch && request.method === "PUT") {
        const videoId = decodeURIComponent(tagsMatch[1]);
        const payload = await parseJsonBody(request);
        store.replaceVideoTags("global", videoId, payload?.tags ?? payload);
        sendJson(response, 200, { ok: true });
        return;
      }

      const ratingMatch = match("rating");
      if (ratingMatch) {
        const videoId = decodeURIComponent(ratingMatch[1]);
        if (request.method === "PUT") {
          const payload = await parseJsonBody(request);
          store.setVideoRating("global", videoId, payload?.rating ?? payload);
          sendJson(response, 200, { ok: true });
          return;
        }
        if (request.method === "DELETE") {
          store.setVideoRating("global", videoId, null);
          sendJson(response, 200, { ok: true });
          return;
        }
      }

      const commentMatch = match("comment");
      if (commentMatch) {
        const videoId = decodeURIComponent(commentMatch[1]);
        if (request.method === "PUT") {
          const payload = await parseJsonBody(request);
          store.setVideoComment("global", videoId, payload?.comment ?? payload);
          sendJson(response, 200, { ok: true });
          return;
        }
        if (request.method === "DELETE") {
          store.setVideoComment("global", videoId, "");
          sendJson(response, 200, { ok: true });
          return;
        }
      }

      if (url.pathname === "/api/player-data/tag-merge-decisions" && request.method === "PUT") {
        const payload = await parseJsonBody(request);
        store.replaceTagMergeDecisions("global", payload);
        sendJson(response, 200, { ok: true });
        return;
      }

      const statsMatch = match("stats");
      if (statsMatch && request.method === "PUT") {
        const videoId = decodeURIComponent(statsMatch[1]);
        const payload = await parseJsonBody(request);
        store.upsertVideoStats("global", videoId, payload);
        sendJson(response, 200, { ok: true });
        return;
      }

      if (url.pathname === "/api/player-data/watch-activity" && request.method === "PUT") {
        const payload = await parseJsonBody(request);
        store.upsertWatchActivity("global", payload);
        sendJson(response, 200, { ok: true });
        return;
      }

      const highlightsMatch = match("highlights");
      if (highlightsMatch && request.method === "PUT") {
        const videoId = decodeURIComponent(highlightsMatch[1]);
        const payload = await parseJsonBody(request);
        store.replaceVideoHighlights("global", videoId, payload?.highlights ?? payload);
        sendJson(response, 200, { ok: true });
        return;
      }

      const editSegmentsMatch = match("editSegments");
      if (editSegmentsMatch && request.method === "PUT") {
        const videoId = decodeURIComponent(editSegmentsMatch[1]);
        const payload = await parseJsonBody(request);
        store.replaceVideoEditSegments("global", videoId, payload?.segments ?? payload);
        sendJson(response, 200, { ok: true });
        return;
      }

      const preferenceMatch = match("preference");
      if (preferenceMatch && request.method === "PUT") {
        const key = decodeURIComponent(preferenceMatch[1]);
        const payload = await parseJsonBody(request);
        store.setPreferenceValue("global", key, payload?.value ?? payload);
        sendJson(response, 200, { ok: true });
        return;
      }

      const settingMatch = match("setting");
      if (settingMatch && request.method === "PUT") {
        const key = decodeURIComponent(settingMatch[1]);
        const payload = await parseJsonBody(request);
        store.setSettingValue("global", key, payload?.value ?? payload);
        sendJson(response, 200, { ok: true });
        return;
      }

      const danmakuSelectionMatch = match("danmakuSelection");
      if (danmakuSelectionMatch) {
        const videoId = decodeURIComponent(danmakuSelectionMatch[1]);
        if (request.method === "PUT") {
          const payload = await parseJsonBody(request);
          store.upsertDanmakuSelection("global", videoId, payload);
          sendJson(response, 200, { ok: true });
          return;
        }
        if (request.method === "DELETE") {
          store.upsertDanmakuSelection("global", videoId, null);
          sendJson(response, 200, { ok: true });
          return;
        }
      }

      if (url.pathname === "/api/player-data/danmaku-preferences" && request.method === "PUT") {
        const payload = await parseJsonBody(request);
        store.replaceDanmakuPreferences("global", payload);
        sendJson(response, 200, { ok: true });
        return;
      }

      const photoAlbumProgressMatch = match("photoAlbumProgress");
      if (photoAlbumProgressMatch && request.method === "PUT") {
        const albumId = decodeURIComponent(photoAlbumProgressMatch[1]);
        const payload = await parseJsonBody(request);
        store.replacePhotoAlbumProgress(albumId, payload);
        sendJson(response, 200, { ok: true });
        return;
      }

      const photoAlbumFavoriteMatch = match("photoAlbumFavorite");
      if (photoAlbumFavoriteMatch) {
        const albumId = decodeURIComponent(photoAlbumFavoriteMatch[1]);
        if (request.method === "PUT" || request.method === "DELETE") {
          store.setPhotoAlbumFavorite(albumId, request.method === "PUT");
          sendJson(response, 200, { ok: true });
          return;
        }
      }

      const photoAlbumCoverMatch = match("photoAlbumCover");
      if (photoAlbumCoverMatch) {
        const albumId = decodeURIComponent(photoAlbumCoverMatch[1]);
        if (request.method === "PUT") {
          const payload = await parseJsonBody(request);
          store.setPhotoAlbumCoverPreference(albumId, payload?.imageId ?? payload);
          sendJson(response, 200, { ok: true });
          return;
        }
        if (request.method === "DELETE") {
          store.setPhotoAlbumCoverPreference(albumId, "");
          sendJson(response, 200, { ok: true });
          return;
        }
      }

      const photoAlbumTagsMatch = match("photoAlbumTags");
      if (photoAlbumTagsMatch && request.method === "PUT") {
        const albumId = decodeURIComponent(photoAlbumTagsMatch[1]);
        const payload = await parseJsonBody(request);
        store.replacePhotoAlbumTags(albumId, payload?.tags ?? payload);
        sendJson(response, 200, { ok: true });
        return;
      }

      if (url.pathname === "/api/photo-albums/preferences" && request.method === "PUT") {
        const payload = await parseJsonBody(request);
        store.replacePhotoAlbumPreferences(payload);
        sendJson(response, 200, { ok: true });
        return;
      }

      if (url.pathname === "/api/photo-albums/scan-cache") {
        if (request.method === "GET") {
          const payload = store.loadLatestPhotoAlbumScanCache({
            includeImages: url.searchParams.get("includeImages") === "true",
            rootId: url.searchParams.get("rootId") ?? undefined,
          });
          sendJson(response, payload ? 200 : 404, payload ?? { error: "Photo album scan cache not found." });
          return;
        }
        if (request.method === "PUT") {
          const payload = await parseJsonBody(request);
          store.savePhotoAlbumScanCache(payload);
          sendJson(response, 200, { ok: true });
          return;
        }
        if (request.method === "DELETE") {
          store.clearPhotoAlbumScanCache();
          sendJson(response, 200, { ok: true });
          return;
        }
      }

      const photoAlbumScanImagesMatch = match("photoAlbumScanImages");
      if (photoAlbumScanImagesMatch && request.method === "GET") {
        const albumId = decodeURIComponent(photoAlbumScanImagesMatch[1]);
        const images = store.loadPhotoAlbumScanCacheImages(albumId, url.searchParams.get("rootId") ?? undefined);
        sendJson(response, images ? 200 : 404, images ?? { error: "Photo album scan cache images not found." });
        return;
      }

      const photoAlbumScanAlbumMatch = match("photoAlbumScanAlbum");
      if (photoAlbumScanAlbumMatch && request.method === "PUT") {
        const albumId = decodeURIComponent(photoAlbumScanAlbumMatch[1]);
        const payload = await parseJsonBody(request);
        const updated = store.replacePhotoAlbumScanCacheAlbum({
          rootId: payload?.rootId,
          albumId,
          album: payload?.album ?? null,
          scannedFilesDelta: payload?.scannedFilesDelta,
          updatedAt: payload?.updatedAt,
        });
        sendJson(response, updated ? 200 : 404, updated ? { ok: true } : { error: "Photo album scan cache not found." });
        return;
      }

      if (url.pathname === "/api/ai/tags/merge-suggestion" && request.method === "POST") {
        const payload = await parseJsonBody(request);
        sendJson(response, 200, await suggestTagMergeWithAi(env, payload));
        return;
      }

      if (url.pathname === "/api/bangumi/series/match" && request.method === "POST") {
        const payload = await parseJsonBody(request);
        sendJson(response, 200, await matchBangumiSeries(env, payload));
        return;
      }

      const libraryMatch = match("library");
      if (libraryMatch) {
        const libraryId = sanitizeStorageId(decodeURIComponent(libraryMatch[1]));
        if (!libraryId) {
          sendJson(response, 400, { error: "Invalid library id." });
          return;
        }

        if (request.method === "GET") {
          const payload = store.loadPlayerDataStore(libraryId);
          sendJson(response, payload ? 200 : 404, payload ?? { error: "Library data not found." });
          return;
        }

        if (request.method === "PUT") {
          const payload = await parseJsonBody(request);
          store.savePlayerDataStore(libraryId, payload);
          store.updateIndex(libraryId, payload.metadata);
          sendJson(response, 200, { ok: true });
          return;
        }
      }

      const thumbnailGenerateMatch = match("thumbnailGenerate");
      if (thumbnailGenerateMatch && request.method === "POST") {
        const thumbnailId = sanitizeStorageId(decodeURIComponent(thumbnailGenerateMatch[1]));
        if (!thumbnailId) {
          sendJson(response, 400, { error: "Invalid thumbnail id." });
          return;
        }
        const payload = await parseJsonBody(request);
        const config = await loadAppConfig();
        const root = findMediaRoot(config, payload?.rootId);
        if (!root) {
          sendJson(response, 400, { error: "Unknown media root." });
          return;
        }
        if (root.source === "browser" && !root.localPath) {
          sendJson(response, 409, { error: "浏览器媒体库需要先配置本机路径，才能由服务端生成缩略图。" });
          return;
        }
        if (!(await getTools()).ffmpeg) {
          sendJson(response, 409, { error: "未检测到 ffmpeg，无法由服务端生成缩略图。" });
          return;
        }
        const sourcePath = resolveVideoPathFromConfig(config, root.id, payload?.relativePath);
        await ensureFileExists(sourcePath);
        const variant = payload?.variant === "mosaic-target" || payload?.variant === "playlist" || payload?.variant === "resume"
          ? payload.variant
          : "standard";
        const seekTime = variant === "resume" && Number.isFinite(payload?.seekTime)
          ? Math.max(0, payload.seekTime)
          : undefined;
        const generated = await videoThumbnailService.generate({
          force: variant === "resume",
          seekTime,
          thumbnailId,
          sourcePath,
          variant,
        });
        store.recordCacheEntry("thumbnail", thumbnailId, generated.filePath, "image/jpeg", generated.size);
        if (variant === "resume") thumbnailMemoryCache.invalidate(thumbnailId);
        await thumbnailMemoryCache.getOrLoad({ thumbnailId, filePath: generated.filePath, contentType: "image/jpeg" });
        sendJson(response, 200, {
          thumbnailUrl: `/api/player-data/thumbnails/${encodeURIComponent(thumbnailId)}`,
          cached: generated.cached,
        });
        return;
      }

      const thumbnailMatch = match("thumbnail");
      if (thumbnailMatch) {
        const thumbnailId = sanitizeStorageId(decodeURIComponent(thumbnailMatch[1]));
        if (!thumbnailId) {
          sendJson(response, 400, { error: "Invalid thumbnail id." });
          return;
        }

        const filePath = path.join(thumbnailsRoot, `${thumbnailId}.blob`);
        if (request.method === "GET" || request.method === "HEAD") {
          try {
            const etag = `"${thumbnailId}"`;
            const thumbnail = await thumbnailMemoryCache.getOrLoad({
              thumbnailId,
              filePath,
              contentType: "image/jpeg",
            });
            const headers = {
              contentType: thumbnail.contentType,
              cacheControl: "public, max-age=31536000, immutable",
              etag,
            };
            response.setHeader("X-Thumbnail-Memory-Cache", thumbnail.cacheStatus);
            if (request.headers["if-none-match"] === etag) {
              response.statusCode = 304;
              response.setHeader("Cache-Control", headers.cacheControl);
              response.setHeader("ETag", etag);
              response.end();
              return;
            }
            if (request.method === "HEAD") {
              response.statusCode = 200;
              response.setHeader("Content-Type", headers.contentType);
              response.setHeader("Content-Length", thumbnail.buffer.length);
              response.setHeader("Cache-Control", headers.cacheControl);
              response.setHeader("ETag", etag);
              response.end();
              return;
            }
            sendBlob(response, 200, thumbnail.buffer, headers);
          } catch {
            response.statusCode = 404;
            response.end();
          }
          return;
        }

        if (request.method === "PUT") {
          const rawBody = await readBody(request);
          await mkdir(thumbnailsRoot, { recursive: true });
          await writeFile(filePath, rawBody);
          store.recordCacheEntry("thumbnail", thumbnailId, filePath, request.headers["content-type"] ?? null, rawBody.length);
          thumbnailMemoryCache.set(thumbnailId, rawBody, request.headers["content-type"] ?? "image/jpeg");
          sendJson(response, 200, { ok: true });
          return;
        }
      }

      const actorCoverMatch = match("actorCover");
      if (actorCoverMatch) {
        const coverId = sanitizeStorageId(decodeURIComponent(actorCoverMatch[1]));
        if (!coverId) {
          sendJson(response, 400, { error: "Invalid actor cover id." });
          return;
        }

        const filePath = path.join(actorCoversRoot, `${coverId}.blob`);
        if (request.method === "GET") {
          try {
            const cacheEntry = store.getCacheEntry("actor-cover", coverId);
            const etag = `"${coverId}-${cacheEntry?.updated_at ?? 0}"`;
            await stat(filePath);
            if (request.headers["if-none-match"] === etag) {
              response.statusCode = 304;
              response.setHeader("Cache-Control", "no-cache");
              response.setHeader("ETag", etag);
              response.end();
              return;
            }
            sendBlob(response, 200, await readFile(filePath), {
              contentType: cacheEntry?.content_type || "image/jpeg",
              cacheControl: "no-cache",
              etag,
            });
          } catch {
            response.statusCode = 404;
            response.end();
          }
          return;
        }

        if (request.method === "PUT") {
          const rawBody = await readBody(request);
          await mkdir(actorCoversRoot, { recursive: true });
          await writeFile(filePath, rawBody);
          store.recordCacheEntry("actor-cover", coverId, filePath, request.headers["content-type"] ?? null, rawBody.length);
          sendJson(response, 200, { ok: true });
          return;
        }

        if (request.method === "DELETE") {
          await rm(filePath, { force: true });
          store.deleteCacheEntry("actor-cover", coverId);
          sendJson(response, 200, { ok: true });
          return;
        }
      }

      sendJson(response, 404, { error: "Not found." });
    } catch (error) {
      // 统一错误码：客户端可预期错误返回 400/404，其余视为服务端故障返回 500，
      // 避免同类错误在 probe/缩略图等路径口径不一致。
      const status = error instanceof ApiError || error instanceof CastServiceError
        ? error.status
        : classifyClientRequestError(error) ?? 500;
      sendJson(response, status, {
        error: error instanceof Error ? error.message : "Internal server error.",
        ...(error instanceof CastServiceError ? { code: error.code } : {}),
      });
    }
  };

  const onServerStarted = (server) => {
    server.middlewares.use(middleware);
    // 启动即认领上次没跑完的影片处理任务并清扫残留产物（不 await：不能阻塞 dev server 起来）。
    void recoverInterruptedMediaProcessingTasks();
    registerChildProcessExitGuard();
    server.httpServer?.once("close", () => {
      void castServicePromise?.then((service) => service.close()).catch(() => undefined);
      // 服务要走人了：把还在跑的 ffmpeg / lada-cli 一起收掉，别留孤儿进程继续写盘。
      void shutdownMediaProcessingRuntime();
    });
  };

  return {
    name: "local-web-player-data-api",
    async configureServer(server) {
      // 预热改为后台执行：大媒体库的缩略图缓存可能成千上万份，
      // 在 configureServer 里 await 会阻塞 dev server 启动直到全盘读完。
      // 后台预热 + 容量封顶后，首次请求最多退化为一次磁盘读取（getOrLoad 会合并并缓存）。
      void thumbnailMemoryCache.warmDirectory({ cacheRoot: thumbnailsRoot }).catch((error) => {
        console.error(`[thumbnail-cache] 启动预热失败：${error?.message ?? error}`);
      });
      onServerStarted(server);
    },
    async configurePreviewServer(server) {
      void thumbnailMemoryCache.warmDirectory({ cacheRoot: thumbnailsRoot }).catch((error) => {
        console.error(`[thumbnail-cache] 启动预热失败：${error?.message ?? error}`);
      });
      onServerStarted(server);
    },
  };
}
