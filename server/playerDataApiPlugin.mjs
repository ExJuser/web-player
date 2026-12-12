import { mkdir, readFile, readdir, rename, rm, rmdir, stat, writeFile, lstat, realpath } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { hostname, networkInterfaces } from "node:os";
import path from "node:path";
import { createAllowedApiHosts, evaluateApiRequestGuard, parseAllowedHostsExtra } from "./apiRequestGuard.mjs";
import { createThumbnailCacheId } from "../shared/thumbnailCacheContract.mjs";
import {
  classifyMediaProbe,
  createNeedsLocalPathPlayability,
  probeMediaFile,
} from "./mediaCompatibility.mjs";
import { createLiveHlsService } from "./liveHlsService.mjs";
import { createFanartTimelineService } from "./fanartTimelineService.mjs";
import { computeXunleiCid, downloadOnlineSubtitleContent, searchOnlineSubtitles } from "./onlineSubtitleService.mjs";
import {
  JAVDB_REVIEWS_CACHE_TTL_MS,
  buildJavdbSearchUrl,
  fetchJavdbReviews,
  normalizeJavdbAvidKey,
  normalizeJavdbCookie,
} from "./javdbReviewsService.mjs";
import {
  ensureFileExists,
  deleteConfiguredPhotoAlbum,
  findMatchingSubtitles,
  findTranslatedSubtitle,
  mediaRootServerPath,
  normalizeMediaRoots as normalizeMediaRootsFromConfig,
  removeMediaRoot as removeMediaRootFromConfig,
  resolveMediaPath as resolveMediaPathFromConfig,
  resolveMediaPathInsideRealRoot as resolveMediaPathInsideRealRootFromConfig,
  resolvePhotoPath as resolvePhotoPathFromConfig,
  readConfiguredPhotoArchiveEntry,
  resolveVideoPath as resolveVideoPathFromConfig,
  saveVideoSubtitle,
  scanConfiguredPhotoAlbums,
  scanConfiguredMediaRoots,
  updateMediaRootInfo as updateMediaRootInfoInConfig,
  updateMediaRootLocalPath as updateMediaRootLocalPathInConfig,
  upsertMediaRoot as upsertMediaRootInConfig,
  videoExtensions,
} from "./mediaRoots.mjs";
import { clearLocalCacheItems, createCacheStatus as createLocalCacheStatus } from "./cacheStatus.mjs";
import { releaseMediaFileStreams, sendBlob, sendJson, sendMediaFile, sendNdjson, sendSerializedJson, writeStreamEvent } from "./httpResponses.mjs";
import { readJsonFile, writeJsonFile } from "./jsonFiles.mjs";
import { createPublicLocalConfig, defaultAppConfig } from "./localConfig.mjs";
import { buildLocalNetworkInfo, resolveBindAddress } from "./localNetworkInfo.mjs";
import { createMetadataScrapeTaskQueue } from "./metadataScrapeTaskQueue.mjs";
import { createAmaneClient } from "./amaneClient.mjs";
import { createAmaneActorDirectoryLoader, createAmaneActorProfileLoader } from "./amaneActorDirectory.mjs";
import { createAmaneActorImageService } from "./amaneActorImageService.mjs";
import { createGfriendsActorImageSource } from "./gfriendsActorImageSource.mjs";
import { createMetadataScrapeService } from "./metadataScrapeService.mjs";
import { backupVideoSidecars } from "./metadataScrapeBackup.mjs";
import { deleteConfiguredVideo } from "./videoDeletion.mjs";
import { detectTools, killActiveChildProcessesSync, runProcess, terminateActiveChildProcesses } from "./processRunner.mjs";
import { ApiError, createApiError, parseJsonBody, readBody, sanitizeStorageId } from "./requestUtils.mjs";
import { LocalDataSqliteStore, databaseCacheGroupDefinitions, photoAlbumScanCacheGroupDefinition } from "./sqliteStorage.mjs";
import { BoundedLruCache } from "./boundedLruCache.mjs";
import { createPlayerDeferredData, createPlayerStartupData } from "./playerDataViews.mjs";
import { createVideoThumbnailService } from "./videoThumbnailService.mjs";
import { createThumbnailMemoryCache } from "./thumbnailMemoryCache.mjs";
import {
  isRetryableThumbnailJobError,
  parseThumbnailQueryItems,
  summarizeThumbnailJobError,
} from "./thumbnailQueryPolicy.mjs";
import { revealMediaPathInFileManager } from "./fileManagerReveal.mjs";
import { createCastService, CastServiceError } from "./casting/castService.mjs";
import { createCastEnhancementCapabilitiesLoader } from "./casting/castEnhancementCapabilities.mjs";
import { prepareCastEnhancementShaders } from "./casting/castEnhancementShaders.mjs";

// 参数化路由模式集中在模块顶层：正则只编译一次，且 middleware 中按需惰性匹配
// （静态路径路由完全不执行正则；参数路由只执行到命中的那一条为止）。
const routePatterns = {
  library: /^\/api\/player-data\/libraries\/([^/]+)$/,
  thumbnailQuery: /^\/api\/player-data\/thumbnails\/query$/,
  thumbnailRetry: /^\/api\/player-data\/thumbnails\/retry$/,
  thumbnailDiagnostics: /^\/api\/player-data\/thumbnails\/diagnostics$/,
  thumbnailGenerate: /^\/api\/player-data\/thumbnails\/([^/]+)\/generate$/,
  thumbnail: /^\/api\/player-data\/thumbnails\/([^/]+)$/,
  actorCover: /^\/api\/player-data\/actor-covers\/([^/]+)$/,
  gfriendsActorImage: /^\/api\/player-data\/actor-images\/gfriends\/([A-Za-z0-9_-]+)$/,
  actorImageCandidates: /^\/api\/player-data\/actor-images\/(\d+)\/candidates$/,
  actorImageCandidate: /^\/api\/player-data\/actor-images\/(\d+)\/candidates\/(\d+)$/,
  actorImage: /^\/api\/player-data\/actor-images\/(\d+)$/,
  media: /^\/api\/media\/([^/]+)\/(.+)$/,
  liveHlsPlaylist: /^\/api\/media-live-hls\/sessions\/([a-f0-9]{24})\/index\.m3u8$/,
  liveHlsSegment: /^\/api\/media-live-hls\/sessions\/([a-f0-9]{24})\/seg_(\d{5})\.ts$/,
  liveHlsSessionClose: /^\/api\/media-live-hls\/sessions\/([a-f0-9]{24})\/close$/,
  liveHlsSession: /^\/api\/media-live-hls\/sessions\/([a-f0-9]{24})$/,
  progress: /^\/api\/player-data\/progress\/(.+)$/,
  favorite: /^\/api\/player-data\/favorites\/(.+)$/,
  tags: /^\/api\/player-data\/tags\/(.+)$/,
  comment: /^\/api\/player-data\/comments\/(.+)$/,
  stats: /^\/api\/player-data\/stats\/(.+)$/,
  highlights: /^\/api\/player-data\/highlights\/(.+)$/,
  preference: /^\/api\/player-data\/preferences\/([^/]+)$/,
  setting: /^\/api\/player-data\/settings\/([^/]+)$/,
  metadataTask: /^\/api\/metadata\/tasks\/([^/]+)$/,
  metadataTaskRetry: /^\/api\/metadata\/tasks\/([^/]+)\/retry$/,
  metadataTaskResume: /^\/api\/metadata\/tasks\/([^/]+)\/resume$/,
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
let amaneActorCoversRoot;
let photoAlbumsRoot;
let liveHlsRoot;
let castingRoot;
let indexPath;
let globalDataPath;
let appConfigPath;
let localDataStore;
let localDataStoreEntry;

const serverPhotoAlbumCacheRootId = "server-photo-albums";
const serverPhotoAlbumCacheRootName = "媒体库看图";

/**
 * 进程级共享的数据存储。
 *
 * sqlite 句柄不会因为对象被回收而关闭（实测 GC 之后连数据库文件都删不掉），而 dev 热加载
 * 每次换代都会重建整个服务：每代新开一个句柄就是一份泄漏。同一个 `dataRoot` 在本进程里
 * 只留一份实例，顺带让换代后不必重跑建表与迁移，热加载更快。
 *
 * 登记表挂 `globalThis`：换代后的 `server/*.mjs` 是**另一份模块实例**，模块级变量新实例看不见。
 * 运行时的 `transaction()` 是同步的，两代共用一个句柄不会互相插进对方的事务里。
 */
const localDataStoreRegistryKey = Symbol.for("local-web-player.localDataStoreRegistry");

function resolveProcessLocalDataStore(options) {
  const registry = (globalThis[localDataStoreRegistryKey] ??= new Map());
  let entry = registry.get(options.dataRoot);
  if (!entry) {
    entry = { store: new LocalDataSqliteStore(options), ready: null };
    registry.set(options.dataRoot, entry);
  }
  return entry;
}

function initializeApiServices(projectRoot) {
  dataRoot = path.resolve(projectRoot, ".local-web-player-data");
  librariesRoot = path.join(dataRoot, "libraries");
  thumbnailsRoot = path.join(dataRoot, "thumbnails");
  actorCoversRoot = path.join(dataRoot, "actor-covers");
  amaneActorCoversRoot = path.join(dataRoot, "amane-actor-covers");
  photoAlbumsRoot = path.join(dataRoot, "photo-albums");
  liveHlsRoot = path.join(dataRoot, "live-hls");
  castingRoot = path.join(dataRoot, "casting");
  indexPath = path.join(dataRoot, "index.json");
  globalDataPath = path.join(dataRoot, "global.json");
  appConfigPath = path.resolve(projectRoot, "config", "app.json");
  localDataStoreEntry = resolveProcessLocalDataStore({ dataRoot, librariesRoot, photoAlbumsRoot, indexPath, globalDataPath });
  localDataStore = localDataStoreEntry.store;
}

async function isUsableThumbnailFile(filePath) {
  try {
    const fileStat = await stat(filePath);
    return fileStat.isFile() && fileStat.size > 0;
  } catch {
    return false;
  }
}

function createCacheStatusDefinitions(thumbnailMemoryStats = { entries: 0, bytes: 0 }) {
  return [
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
      id: "amane-actor-covers",
      label: "Amane 演员头像缓存",
      path: amaneActorCoversRoot,
      storage: "disk",
      countKind: "files",
      clearable: true,
      note: "从 Amane 演员资料下载的演员头像；清除后下次打开演员视图会重新回源下载。",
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
      id: "live-hls",
      label: "实时播放转码缓存",
      path: liveHlsRoot,
      storage: "disk",
      countKind: "files",
      clearable: true,
      note: "浏览器无法直放的影片在实时转码播放时产生的临时 HLS 切片：切换影片或关闭页面后会自动清理，手动清除不影响原影片。",
    },
    {
      id: "metadata-backups",
      label: "刮削前备份",
      path: path.join(dataRoot, "metadata-backups"),
      storage: "disk",
      countKind: "files",
      clearable: true,
      note: "重新刮削前备份的 NFO/海报/剧照，每部影片只保留最近一次；清除后不影响影片本身，只是不能再恢复上一次的元数据。",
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

function isUsableMediaProbeCache(value) {
  // 兼容处理能力变化后旧缓存必须重探，否则 VC-1 或 PTS 倒流等影片拿不到新增的自动处理入口。
  return Boolean(
    value?.playability
      && typeof value.playability.canRemux === "boolean"
      && typeof value.playability.canTranscode === "boolean"
      && typeof value.playability.containerUndemuxable === "boolean"
      && typeof value.playability.nonMonotonicPts === "boolean",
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
    || message.startsWith("Resolved media path is outside")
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

/** 探测 / 兼容 MP4 / 删除缓存三处都要同一份「文件身份」：路径、stat 与兼容缓存的 key。 */
async function resolveVideoFileInfo(config, payload) {
  const videoPath = resolveVideoPathFromConfig(config, payload?.rootId, payload?.relativePath);
  await ensureFileExists(videoPath);
  const fileStat = await stat(videoPath);
  return {
    videoPath,
    fileStat,
    video: {
      name: path.basename(videoPath),
      relativePath: payload.relativePath,
      size: fileStat.size,
      lastModified: Math.round(fileStat.mtimeMs),
    },
  };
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

  const { videoPath, video } = await resolveVideoFileInfo(config, payload);
  const fileIdentity = { size: video.size, lastModified: video.lastModified };
  const cachedProbe = store.getMediaProbeCache(root.id, video.relativePath, fileIdentity);
  if (isUsableMediaProbeCache(cachedProbe)) {
    return cachedProbe;
  }

  const rawProbe = await probeMediaFile(runProcess, videoPath);
  const result = classifyMediaProbe(rawProbe, video.name);
  const response = createMediaProbeResponse(result);
  store.saveMediaProbeCache(root.id, video.relativePath, fileIdentity, response);
  return response;
}

async function deleteMediaVideo(config, payload, options = {}) {
  const root = findMediaRoot(config, payload?.rootId);
  if (!root) throw new Error("Unknown media root.");
  if (root.source === "browser" && !root.localPath) {
    throw new Error("浏览器添加的媒体库需要重新授权目录后才能删除磁盘文件。");
  }

  // 视频 + 同目录的 NFO/海报/剧照/字幕 + 空掉的目录：口径在 src/videoSidecarCore.mjs，
  // 浏览器删除路径共用同一份，不在视图层再写一套后缀列表。
  return deleteConfiguredVideo(config, payload?.rootId, payload?.relativePath, options);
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

/**
 * httpServer 现在绑在哪。
 * 只读不缓存：端口被占用后换口、或者 server 还没 listen 完，缓存下来的都是错的地址。
 */
function readHttpServerAddress(httpServer) {
  try {
    return httpServer?.address?.() ?? null;
  } catch {
    return null;
  }
}

async function updateIndex(libraryId, metadata) {
  // 读-改-写整个 index.json：必须走 writeJsonFile 的 temp+rename，否则并发写/断电会留下半个 JSON。
  const index = await readJsonFile(indexPath, { version: 1, libraries: {} });
  index.version = 1;
  index.libraries = index.libraries && typeof index.libraries === "object" ? index.libraries : {};
  index.libraries[libraryId] = {
    ...(index.libraries[libraryId] ?? {}),
    ...(metadata && typeof metadata === "object" ? metadata : {}),
    updatedAt: Date.now(),
  };
  await writeJsonFile(indexPath, index);
}

export function playerDataApiPlugin({ projectRoot, env, bindHost = "", resolveHttpServer = null }) {
  // 监听真正绑在哪：standalone 传进来的是 httpServer，dev 传给 configureServer 的是假 server，
  // 都统一由 onServerStarted 捕获，请求时再读 address()（那时候一定已经 listen 了）。
  let apiHttpServer = null;
  // dev 的 vite 在 configureServer 阶段还没建好 httpServer，只能请求时再向宿主要一次；
  // 宿主给了真实 server 就以它为准（facade 里的 httpServer 只是收 close 事件用的空壳）。
  const currentHttpServer = () => {
    try {
      const resolved = resolveHttpServer?.();
      if (resolved) return resolved;
    } catch {
      // 宿主的 server 已经关掉：退回 onServerStarted 记下的那个。
    }
    return apiHttpServer;
  };
  initializeApiServices(projectRoot);
  // `/api/*` 的请求来源校验（审计文档 A-1）：信任名单按"回环地址 + 本机网卡地址 + 主机名"建立，
  // 需要额外放行自定义域名时用 LOCAL_WEB_PLAYER_ALLOWED_HOSTS 显式加。
  const allowedApiHosts = createAllowedApiHosts({
    hostname: hostname(),
    interfaces: networkInterfaces(),
    extraHosts: parseAllowedHostsExtra(env?.LOCAL_WEB_PLAYER_ALLOWED_HOSTS ?? process.env?.LOCAL_WEB_PLAYER_ALLOWED_HOSTS),
  });
  const videoThumbnailService = createVideoThumbnailService({ cacheRoot: thumbnailsRoot, runProcess, maxConcurrency: 2 });
  /**
   * 最近一次生成失败的记录：批量查询据此在退避窗口内直接回答 failed，
   * 避免客户端每秒轮询时又把同一个坏任务塞回队列。
   */
  const thumbnailJobFailures = new Map();
  const recordThumbnailJobFailure = (thumbnailId, error) => {
    const message = summarizeThumbnailJobError(error);
    thumbnailJobFailures.set(thumbnailId, {
      message,
      retryAt: Date.now() + 3000,
      retryable: isRetryableThumbnailJobError(message),
    });
    // 失败记录只用于退避窗口与诊断，不需要无限增长
    if (thumbnailJobFailures.size > 500) {
      const oldest = thumbnailJobFailures.keys().next().value;
      if (oldest) thumbnailJobFailures.delete(oldest);
    }
  };
  const thumbnailMemoryCache = createThumbnailMemoryCache();
  const mediaRootScanCache = new BoundedLruCache({ maxEntries: 2, maxBytes: 8 * 1024 * 1024 });
  let toolsPromise = null;
  let mediaRootsScanPromise = null;
  /** 当前这轮扫描的取消句柄；没有扫描在跑时为 null。 */
  let mediaRootsScanController = null;
  let mediaRootsScanSnapshot = null;
  let mediaScanTaskSnapshot = null;
  let photoAlbumsScanPromise = null;
  let castServicePromise = null;
  let enhancementCastActive = false;
  const getLocalDataStore = async () => {
    // 共享实例的初始化只跑一次：重复 `initialize()` 会再开一个句柄盖掉 `this.db`，
    // 旧的那份就漏在进程里了（上一代已经初始化过时不能再初始化一遍）。
    localDataStoreEntry.ready ??= localDataStore.initialize().catch((error) => {
      // 初始化失败不能把这一代钉死：先把半开的句柄收掉，下一次请求再试一次。
      localDataStore.close();
      localDataStoreEntry.ready = null;
      throw error;
    });
    await localDataStoreEntry.ready;
    return localDataStore;
  };
  const getTools = () => {
    toolsPromise ??= detectTools();
    return toolsPromise;
  };
  const prepareEnhancementShaderPaths = () => prepareCastEnhancementShaders({ projectRoot, cacheRoot: dataRoot });
  const loadCastEnhancementCapabilities = createCastEnhancementCapabilitiesLoader({
    runProcess,
    prepareShaderPaths: prepareEnhancementShaderPaths,
  });
  const metadataScrapeTaskQueue = createMetadataScrapeTaskQueue({
    persist: (snapshots) => persistMetadataScrapeTaskQueue(snapshots),
  });

  // 元数据任务是网络任务，和影片处理队列分开落库；写入同样串行，避免旧快照盖掉新状态。
  let metadataScrapeTaskWriteChain = Promise.resolve();
  function persistMetadataScrapeTaskQueue(snapshots) {
    const queue = Array.isArray(snapshots) ? snapshots : [];
    metadataScrapeTaskWriteChain = metadataScrapeTaskWriteChain
      .then(() => getLocalDataStore())
      .then((store) => store.saveMetadataScrapeTaskQueue?.(queue) ?? null)
      .catch((error) => {
        console.error(`[metadata-task] 任务队列落库失败：${error?.message ?? error}`);
      });
    return metadataScrapeTaskWriteChain;
  }

  let metadataScrapeTaskRestorePromise = null;
  async function ensureMetadataScrapeTaskQueue() {
    const store = await getLocalDataStore();
    metadataScrapeTaskRestorePromise ??= Promise.resolve().then(() => {
      const snapshots = store.loadMetadataScrapeTaskQueue?.() ?? [];
      metadataScrapeTaskQueue.restore(snapshots);
      metadataScrapeTaskQueue.recoverInterrupted?.();
      metadataScrapeService?.kick?.();
      return snapshots;
    });
    await metadataScrapeTaskRestorePromise;
    return metadataScrapeTaskQueue;
  }

  const amaneBaseUrl = String(env?.AMANE_BASE_URL ?? "").trim();
  const amaneToken = String(env?.AMANE_TOKEN ?? "").trim();
  let amaneClient = null;
  if (amaneBaseUrl) {
    try {
      amaneClient = createAmaneClient({ baseUrl: amaneBaseUrl, token: amaneToken });
    } catch (error) {
      console.error(`[metadata-task] Amane 客户端初始化失败：${error?.message ?? error}`);
    }
  }
  const metadataScrapeService = amaneClient
    ? createMetadataScrapeService({ queue: metadataScrapeTaskQueue, client: amaneClient })
    : null;
  // 演员目录与刮削任务共用同一个 Amane 客户端；未配置时由路由直接回 409。
  const amaneActorDirectory = amaneClient
    ? createAmaneActorDirectoryLoader({ client: amaneClient })
    : null;
  const amaneActorImageService = amaneClient
    ? createAmaneActorImageService({ client: amaneClient, cacheRoot: amaneActorCoversRoot })
    : null;
  /**
   * Gfriends 官图库：不依赖 Amane 客户端，索引与图片都按需拉取并落在同一个缓存根下。
   * 本轮只做接口骨架（列表 + 取图），前端尚未接这块分区。
   */
  const gfriendsActorImageSource = createGfriendsActorImageSource({
    cacheRoot: path.join(amaneActorCoversRoot, "gfriends"),
  });
  // 人物简介同样按需拉：列表接口不填 overview，全量拉 633 位既慢又白拉。
  const amaneActorProfileLoader = amaneClient
    ? createAmaneActorProfileLoader({ client: amaneClient })
    : null;
  const fanartTimelineService = createFanartTimelineService({
    loadConfig: loadAppConfig,
    getStore: getLocalDataStore,
    getTools,
  });

  async function getMetadataScrapeService() {
    if (!metadataScrapeService) {
      const error = new Error("尚未配置 Amane 刮削服务。");
      error.code = "METADATA_PROVIDER_NOT_CONFIGURED";
      throw error;
    }
    await ensureMetadataScrapeTaskQueue();
    return metadataScrapeService;
  }

  /**
   * 进程被强杀时 httpServer 的 close 不一定会跑到，最后再兜一次同步收尾。
   *
   * 监听器挂在 `globalThis` 上并顶掉上一代的那一个：dev 热加载每次换代都会重新执行这里，
   * 只用 `process.once` 的话每一代都留一个监听器（十几次之后就是 MaxListenersExceededWarning），
   * 而且那些旧监听器收的是上一代早就交接掉的子进程集合，收了也没用。
   */
  const childProcessExitGuardKey = Symbol.for("local-web-player.childProcessExitGuard");
  function registerChildProcessExitGuard() {
    const previous = globalThis[childProcessExitGuardKey];
    if (previous) process.off("exit", previous);
    const guard = () => killActiveChildProcessesSync();
    globalThis[childProcessExitGuardKey] = guard;
    process.once("exit", guard);
  }

  const mediaRootsScanSnapshotTtlMs = 60_000;
  const invalidateMediaRootsScanSnapshot = () => {
    mediaRootsScanSnapshot = null;
  };
  const liveHlsService = createLiveHlsService({ rootDir: liveHlsRoot });
  const getCastService = async () => {
    if (!castServicePromise) {
      castServicePromise = loadAppConfig().then((config) => {
        if (config?.casting?.enabled === false) throw createApiError(409, "投屏功能已在本机配置中禁用。");
        const gatewayPort = Number.isInteger(config?.casting?.gatewayPort) ? config.casting.gatewayPort : 3002;
        return createCastService({
          gatewayPort,
          hasFfmpeg: async () => (await getTools()).ffmpeg,
          probeMedia: (filePath) => probeMediaFile(runProcess, filePath),
          loadEnhancementCapabilities: loadCastEnhancementCapabilities,
          prepareEnhancementShaderPaths,
          loadConfig: loadAppConfig,
          onEnhancementActivityChange: (active) => {
            enhancementCastActive = active;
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
      // 每次真正开扫都新建一个 controller：DELETE /api/media-roots/scan 靠它中断当前这一轮。
      const scanController = new AbortController();
      mediaRootsScanController = scanController;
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
            signal: scanController.signal,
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
          return result;
        } catch (error) {
          // 取消不是失败：状态写成 cancelled（界面说"已取消"），也绝不把半套结果当成库内清单。
          const isCancelled = scanController.signal.aborted || error?.name === "AbortError";
          mediaScanTaskSnapshot = {
            ...mediaScanTaskSnapshot,
            status: isCancelled ? "cancelled" : "error",
            completedAt: Date.now(),
            error: isCancelled ? "扫描已取消。" : error instanceof Error ? error.message : "媒体库扫描失败。",
          };
          store.updateMediaScanRun(mediaScanTaskSnapshot);
          if (isCancelled) {
            throw createApiError(409, "媒体库扫描已取消。");
          }
          throw error;
        }
      })().finally(() => {
        mediaRootsScanPromise = null;
        mediaRootsScanController = null;
      });
    }
    return mediaRootsScanPromise;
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
  const middleware = async (request, response, next) => {
    if (!request.url?.startsWith("/api/")) {
      next();
      return;
    }

    // 本机端口对任意网页可见：先判定来源，再进入业务分发。
    const requestGuard = evaluateApiRequestGuard({ headers: request.headers, allowedHosts: allowedApiHosts });
    if (!requestGuard.ok) {
      sendJson(response, requestGuard.status, { error: requestGuard.error });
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

      if (url.pathname === "/api/local-config" && request.method === "GET") {
        sendJson(response, 200, createPublicLocalConfig(await loadAppConfig(), await getTools()));
        return;
      }

      // 首页那行"局域网地址"：端口与网卡都按真实状态取，不按配置猜。
      if (url.pathname === "/api/local-network" && request.method === "GET") {
        sendJson(response, 200, buildLocalNetworkInfo({
          interfaces: networkInterfaces(),
          port: request.socket?.localPort,
          bindAddress: resolveBindAddress({
            explicitBindHost: bindHost,
            serverAddress: readHttpServerAddress(currentHttpServer()),
            remoteAddress: request.socket?.remoteAddress,
            localAddress: request.socket?.localAddress,
          }),
        }));
        return;
      }

      if (url.pathname === "/api/media-roots/scan" && request.method === "GET") {
        sendJson(response, 200, await scanMediaRootsOnce({ force: true }));
        return;
      }

      // 大库扫描几十分钟起步，必须有取消：否则用户只能等它跑完（审计文档 D-3）。
      if (url.pathname === "/api/media-roots/scan" && request.method === "DELETE") {
        if (!mediaRootsScanController) {
          sendJson(response, 409, { error: "当前没有正在进行的媒体库扫描。" });
          return;
        }
        mediaRootsScanController.abort();
        sendJson(response, 200, { ok: true, status: mediaScanTaskSnapshot ?? { status: "cancelled" } });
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
          sendJson(response, 200, { ok: true });
          return;
        }
        // 扫描缓存以前只能靠"强制重扫"覆盖，没有清理出口：库挪走/权限失效之后
        // 客户端会一直读这份陈旧快照（审计文档 §2 E 第 5 条）。
        if (request.method === "DELETE") {
          store.clearMediaRootScanCache();
          mediaRootScanCache.clear();
          invalidateMediaRootsScanSnapshot();
          sendJson(response, 200, { ok: true });
          return;
        }
      }

      // 播放器的「打开所在文件夹」：browser 源媒体库的本机路径只存在服务端配置里，
      // 所以定位动作一律走后端，客户端只递 `rootId + relativePath`。
      if (url.pathname === "/api/media-roots/reveal" && request.method === "POST") {
        const payload = await parseJsonBody(request);
        const root = findMediaRoot(await loadAppConfig(), payload?.rootId);
        if (!root) {
          throw createApiError(400, "未知的媒体库根目录。");
        }
        const rootPath = mediaRootServerPath(root);
        try {
          sendJson(response, 200, await revealMediaPathInFileManager({
            rootPath,
            relativePath: payload?.relativePath,
            cwd: rootPath,
          }));
        } catch (error) {
          if (!(error instanceof Error)) throw error;
          // NO_LOCAL_PATH：这个库还没配本机路径；TARGET_MISSING：文件已经不在磁盘上。
          throw createApiError(error.code === "TARGET_MISSING" ? 404 : 409, error.message);
        }
        return;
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
          ...createPublicLocalConfig(await loadAppConfig(), await getTools()),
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
          ...createPublicLocalConfig(result.config, await getTools()),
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
          ...createPublicLocalConfig(result.config, await getTools()),
          mediaRoot: result.mediaRoot,
        });
        return;
      }

      if (url.pathname === "/api/local-config/media-root/local-path" && request.method === "PUT") {
        const payload = await parseJsonBody(request);
        const result = await updateMediaRootLocalPath(payload);
        invalidateMediaRootsScanSnapshot();
        sendJson(response, 200, {
          ...createPublicLocalConfig(result.config, await getTools()),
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
          thumbnailJobFailures.clear();
          result.status = await createCacheStatus(thumbnailMemoryCache.stats());
        }
        sendJson(response, 200, result);
        return;
      }

      // 剧照时间轴是 `/api/media/` 下的静态子路径，必须先于下面的 `media` 通配路由处理：
      // 否则 `GET /api/media/fanart-timeline/job?jobId=…` 会被当成 rootId="fanart-timeline" 的文件请求，
      // 每次轮询都返回 400 "Unknown media root."（query/start 是 POST 才没被吞）。
      if (url.pathname === "/api/media/fanart-timeline/query" && request.method === "POST") {
        const payload = await parseJsonBody(request);
        const result = await fanartTimelineService.query({
          rootId: payload?.rootId,
          relativePath: payload?.relativePath,
        });
        sendJson(response, 200, result);
        return;
      }

      if (url.pathname === "/api/media/fanart-timeline/start" && request.method === "POST") {
        const payload = await parseJsonBody(request);
        try {
          const result = await fanartTimelineService.start({
            rootId: payload?.rootId,
            relativePath: payload?.relativePath,
            force: Boolean(payload?.force),
          });
          sendJson(response, result.status === "running" ? 202 : 200, result);
        } catch (error) {
          const status = error?.code === "FANART_TIMELINE_UNAVAILABLE" ? 409 : 400;
          sendJson(response, status, {
            error: error instanceof Error ? error.message : "启动剧照时间轴定位失败。",
            code: error?.code ?? "FANART_TIMELINE_START_FAILED",
          });
        }
        return;
      }

      if (url.pathname === "/api/media/fanart-timeline/job") {
        const jobId = String(url.searchParams.get("jobId") ?? "").trim();
        if (!jobId) {
          sendJson(response, 400, { error: "缺少任务标识 jobId。" });
          return;
        }
        if (request.method === "GET") {
          const job = fanartTimelineService.getJob(jobId);
          sendJson(response, job ? 200 : 404, job ? { job } : { error: "定位任务不存在或已过期。" });
          return;
        }
        if (request.method === "DELETE") {
          const job = fanartTimelineService.cancelJob(jobId);
          sendJson(response, job ? 200 : 404, job ? { job } : { error: "定位任务不存在或已过期。" });
          return;
        }
      }

      const mediaMatch = match("media");
      if (mediaMatch && request.method === "GET") {
        const rootId = decodeURIComponent(mediaMatch[1]);
        const relativePath = mediaMatch[2].split("/").map((segment) => decodeURIComponent(segment)).join("/");
        // 这里会真正把文件内容发给调用方，必须用 realpath 确认路径没有靠符号链接逃出媒体根。
        const filePath = await resolveMediaPathInsideRealRootFromConfig(await loadAppConfig(), rootId, relativePath);
        await sendMediaFile(request, response, filePath);
        return;
      }

      if (url.pathname === "/api/photo-albums/archive-entry" && request.method === "GET") {
        // 压缩包里的一页：条目名必须走查询参数，否则名字里的 `/`、`#`、`?` 会把路径切坏。
        // 库归属、包路径 realpath、条目名解析全部在 readConfiguredPhotoArchiveEntry 里校验。
        const archiveEntry = await readConfiguredPhotoArchiveEntry(await loadAppConfig(), {
          rootId: url.searchParams.get("root") ?? "",
          archivePath: url.searchParams.get("archive") ?? "",
          entryName: url.searchParams.get("entry") ?? "",
        });
        // 压缩包内容不会原地变：换包就是换 mtime/size，ETag 随之变化，所以可以长缓存。
        sendBlob(response, 200, archiveEntry.buffer, {
          contentType: archiveEntry.contentType,
          cacheControl: "private, max-age=31536000, immutable",
          etag: archiveEntry.etag,
        });
        return;
      }

      if (url.pathname === "/api/media/probe" && request.method === "POST") {
        const payload = await parseJsonBody(request);
        sendJson(response, 200, await probeMedia(await loadAppConfig(), payload, store));
        return;
      }

      if (url.pathname === "/api/media-live-hls/sessions" && request.method === "POST") {
        const payload = await parseJsonBody(request);
        const config = await loadAppConfig();
        const root = findMediaRoot(config, payload?.rootId);
        if (!root) throw createApiError(400, "Unknown media root.");
        if (root.source === "browser" && !root.localPath) {
          throw createApiError(400, "浏览器添加的媒体库需要先配置本机路径，才能启用实时转码播放。");
        }
        const tools = await getTools();
        if (!tools.ffmpeg || !tools.ffprobe) {
          throw createApiError(503, "本机未检测到 ffmpeg/ffprobe，无法启用实时转码播放。");
        }
        const { videoPath } = await resolveVideoFileInfo(config, payload);
        const session = await liveHlsService.createSession({
          sourcePath: videoPath,
          startSeconds: Number(payload?.startSeconds) || 0,
        });
        sendJson(response, 200, session);
        return;
      }

      const liveHlsPlaylistMatch = match("liveHlsPlaylist");
      if (liveHlsPlaylistMatch && request.method === "GET") {
        const playlist = liveHlsService.getPlaylist(liveHlsPlaylistMatch[1]);
        if (!playlist) {
          sendJson(response, 404, { error: "实时播放会话不存在或已过期。" });
          return;
        }
        const body = Buffer.from(playlist, "utf8");
        response.writeHead(200, {
          "Content-Type": "application/vnd.apple.mpegurl; charset=utf-8",
          "Content-Length": body.length,
          "Cache-Control": "no-store",
        });
        response.end(body);
        return;
      }

      const liveHlsSegmentMatch = match("liveHlsSegment");
      if (liveHlsSegmentMatch && request.method === "GET") {
        const controller = new AbortController();
        const abortOnClose = () => controller.abort();
        response.once("close", abortOnClose);
        try {
          const segPath = await liveHlsService.getSegmentPath(
            liveHlsSegmentMatch[1],
            Number(liveHlsSegmentMatch[2]),
            { signal: controller.signal },
          );
          if (controller.signal.aborted || response.writableEnded) return;
          const body = await readFile(segPath);
          if (controller.signal.aborted || response.writableEnded) return;
          response.writeHead(200, {
            "Content-Type": "video/mp2t",
            "Content-Length": body.length,
            "Cache-Control": "private, max-age=300",
          });
          response.end(body);
        } finally {
          response.removeListener("close", abortOnClose);
        }
        return;
      }

      const liveHlsSessionCloseMatch = match("liveHlsSessionClose");
      if (liveHlsSessionCloseMatch && request.method === "POST") {
        const deleted = await liveHlsService.deleteSession(liveHlsSessionCloseMatch[1]);
        sendJson(response, 200, { deleted });
        return;
      }

      const liveHlsSessionMatch = match("liveHlsSession");
      if (liveHlsSessionMatch && request.method === "DELETE") {
        const deleted = await liveHlsService.deleteSession(liveHlsSessionMatch[1]);
        sendJson(response, 200, { deleted });
        return;
      }

      if (url.pathname === "/api/metadata/provider-status" && request.method === "GET") {
        sendJson(response, 200, {
          configured: Boolean(metadataScrapeService),
          baseUrl: amaneBaseUrl || "",
        });
        return;
      }

      if (url.pathname === "/api/metadata/actors" && request.method === "GET") {
        if (!amaneActorDirectory) {
          sendJson(response, 409, {
            error: "尚未配置 Amane 刮削服务。",
            code: "METADATA_PROVIDER_NOT_CONFIGURED",
          });
          return;
        }
        try {
          const directory = await amaneActorDirectory.load({
            force: url.searchParams.get("refresh") === "1",
          });
          sendJson(response, 200, {
            configured: true,
            baseUrl: amaneBaseUrl || "",
            fetchedAt: directory.fetchedAt,
            stale: directory.stale,
            warning: directory.warning || "",
            items: directory.items,
          });
        } catch (error) {
          sendJson(response, 502, {
            error: `读取 Amane 演员资料失败：${error instanceof Error ? error.message : String(error)}`,
            code: "AMANE_ACTOR_DIRECTORY_FAILED",
          });
        }
        return;
      }

      const actorProfileMatch = /^\/api\/metadata\/actors\/(\d{1,12})\/profile$/u.exec(url.pathname);
      if (actorProfileMatch && request.method === "GET") {
        if (!amaneActorProfileLoader) {
          sendJson(response, 409, {
            error: "尚未配置 Amane 刮削服务。",
            code: "METADATA_PROVIDER_NOT_CONFIGURED",
          });
          return;
        }
        try {
          const profile = await amaneActorProfileLoader.load(Number(actorProfileMatch[1]));
          if (!profile) {
            sendJson(response, 404, { error: "Amane 里没有这位演员。" });
            return;
          }
          sendJson(response, 200, { configured: true, ...profile });
        } catch (error) {
          sendJson(response, 502, {
            error: `读取 Amane 演员简介失败：${error instanceof Error ? error.message : String(error)}`,
            code: "AMANE_ACTOR_PROFILE_FAILED",
          });
        }
        return;
      }

      if (url.pathname === "/api/metadata/tasks" && request.method === "POST") {
        const payload = await parseJsonBody(request);
        try {
          const service = await getMetadataScrapeService();
          const config = await loadAppConfig();
          const root = findMediaRoot(config, payload?.rootId);
          if (!root) {
            sendJson(response, 404, { error: "媒体库不存在。", code: "MEDIA_ROOT_NOT_FOUND" });
            return;
          }
          if (payload?.isRescrape) {
            const localRoot = root.localPath || (root.source === "browser" ? "" : root.path);
            if (localRoot) {
              await backupVideoSidecars({
                rootPath: localRoot,
                relativePath: String(payload?.relativePath ?? ""),
                rootId: root.id,
                backupRoot: path.join(dataRoot, "metadata-backups"),
              }).catch((backupError) => {
                console.error(`[metadata-task] 重新刮削前备份失败：${backupError?.message ?? backupError}`);
              });
            }
          }
          const result = await service.start({
            root,
            relativePath: String(payload?.relativePath ?? ""),
            videoId: String(payload?.videoId ?? ""),
            videoName: String(payload?.videoName ?? ""),
            nfoStatus: String(payload?.nfoStatus ?? "none"),
            isRescrape: Boolean(payload?.isRescrape),
            deferOrganize: Boolean(payload?.deferOrganize),
            number: typeof payload?.number === "string" && payload.number.trim() ? payload.number.trim() : null,
          });
          sendJson(response, 202, result);
        } catch (error) {
          const code = String(error?.code ?? "METADATA_TASK_START_FAILED");
          const status = code === "METADATA_PROVIDER_NOT_CONFIGURED" ? 409 : 400;
          sendJson(response, status, {
            error: error instanceof Error ? error.message : "启动元数据任务失败。",
            code,
          });
        }
        return;
      }

      const metadataTaskResumeMatch = url.pathname.match(routePatterns.metadataTaskResume);
      if (metadataTaskResumeMatch && request.method === "POST") {
        try {
          const service = await getMetadataScrapeService();
          const task = await service.resume(decodeURIComponent(metadataTaskResumeMatch[1]));
          sendJson(response, 200, task);
        } catch (error) {
          sendJson(response, 404, { error: error instanceof Error ? error.message : "元数据任务不存在。" });
        }
        return;
      }

      if (url.pathname === "/api/metadata/tasks" && request.method === "GET") {
        const queue = await ensureMetadataScrapeTaskQueue();
        sendJson(response, 200, { tasks: queue.list(), task: queue.latest() });
        return;
      }

      const metadataTaskRetryMatch = url.pathname.match(routePatterns.metadataTaskRetry);
      if (metadataTaskRetryMatch && request.method === "POST") {
        const queue = await ensureMetadataScrapeTaskQueue();
        const taskId = decodeURIComponent(metadataTaskRetryMatch[1]);
        const retried = metadataScrapeService
          ? metadataScrapeService.retry(taskId)
          : queue.retry(taskId);
        if (!retried) {
          sendJson(response, 404, { error: "元数据任务不存在。" });
          return;
        }
        sendJson(response, 202, { task: retried.task, duplicate: retried.duplicate });
        return;
      }

      const metadataTaskMatch = url.pathname.match(routePatterns.metadataTask);
      if (metadataTaskMatch && request.method === "DELETE") {
        const queue = await ensureMetadataScrapeTaskQueue();
        const taskId = decodeURIComponent(metadataTaskMatch[1]);
        const cancelled = metadataScrapeService
          ? await metadataScrapeService.cancel(taskId)
          : queue.cancel(taskId);
        if (!cancelled) {
          sendJson(response, 404, { error: "元数据任务不存在。" });
          return;
        }
        sendJson(response, 200, cancelled);
        return;
      }

      if (url.pathname === "/api/media/video" && request.method === "DELETE") {
        const payload = await parseJsonBody(request);
        const result = await deleteMediaVideo(await loadAppConfig(), payload, {
          beforeDeleteVideo: async ({ videoPath, realVideoPath }) => {
            releaseMediaFileStreams(videoPath);
            if (realVideoPath && realVideoPath !== videoPath) {
              releaseMediaFileStreams(realVideoPath);
            }
            await liveHlsService.closeSessionsForSourcePath(videoPath);
            if (realVideoPath && realVideoPath !== videoPath) {
              await liveHlsService.closeSessionsForSourcePath(realVideoPath);
            }
          },
        });
        if (result?.deleted && payload?.rootId && payload?.relativePath) {
          store.deleteFanartTimelineCache(payload.rootId, payload.relativePath);
        }
        sendJson(response, 200, result);
        return;
      }

      if (url.pathname === "/api/media/video/rename" && request.method === "POST") {
        const payload = await parseJsonBody(request);
        const result = await renameMediaVideo(await loadAppConfig(), payload);
        if (payload?.rootId && payload?.relativePath) {
          store.deleteFanartTimelineCache(payload.rootId, payload.relativePath);
        }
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

      if (url.pathname === "/api/subtitles/matching" && request.method === "POST") {
        const payload = await parseJsonBody(request);
        const subtitles = await findMatchingSubtitles(
          await loadAppConfig(),
          payload?.rootId,
          payload?.relativePath,
        );
        sendJson(response, 200, { subtitles });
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

      if (url.pathname === "/api/javdb/reviews" && request.method === "POST") {
        const payload = await parseJsonBody(request);
        const avid = String(payload?.avid ?? "").trim();
        const avidKey = normalizeJavdbAvidKey(avid);
        const cookie = normalizeJavdbCookie(env?.JAVDB_COOKIE);
        const configured = Boolean(cookie);
        const cacheOnly = Boolean(payload?.cacheOnly);
        const force = Boolean(payload?.force);
        const convertToSimplified = payload?.convertToSimplified !== false;
        const fallbackUrl = buildJavdbSearchUrl(avid);

        if (!avidKey) {
          sendJson(response, 200, {
            status: "error",
            code: "invalid_avid",
            message: "未识别到当前影片的番号。",
            avid,
            detailUrl: fallbackUrl,
            rating: null,
            votes: null,
            reviews: [],
            hasMore: false,
            configured,
            cached: false,
            stale: false,
            fetchedAt: null,
          });
          return;
        }

        const cached = store.loadJavdbReviewsCache(avidKey);
        const isFresh = Boolean(cached && Date.now() - cached.updatedAt <= JAVDB_REVIEWS_CACHE_TTL_MS);

        if (cacheOnly) {
          if (cached) {
            sendJson(response, 200, {
              ...cached,
              configured,
              cached: true,
              stale: !isFresh,
            });
            return;
          }
          sendJson(response, 200, {
            status: "idle",
            code: null,
            message: "",
            avid,
            detailUrl: fallbackUrl,
            rating: null,
            votes: null,
            reviews: [],
            hasMore: false,
            configured,
            cached: false,
            stale: false,
            fetchedAt: null,
          });
          return;
        }

        if (!force && cached && isFresh) {
          sendJson(response, 200, {
            ...cached,
            configured,
            cached: true,
            stale: false,
          });
          return;
        }

        const fetched = await fetchJavdbReviews({
          avid,
          cookie,
          convertToSimplified,
        });
        if (fetched.status === "ok" || fetched.status === "not_found") {
          store.saveJavdbReviewsCache(avidKey, fetched, fetched.fetchedAt);
        }
        sendJson(response, 200, {
          ...fetched,
          configured,
          cached: false,
          stale: false,
        });
        return;
      }

      if (url.pathname === "/api/subtitles/online/search" && request.method === "POST") {
        const payload = await parseJsonBody(request);
        let cid = "";
        if (
          typeof payload?.rootId === "string" &&
          payload.rootId.trim() &&
          typeof payload?.relativePath === "string" &&
          payload.relativePath.trim()
        ) {
          try {
            const realVideoPath = await resolveMediaPathInsideRealRootFromConfig(
              await loadAppConfig(),
              payload.rootId,
              payload.relativePath,
              videoExtensions,
            );
            cid = await computeXunleiCid(realVideoPath);
          } catch {
            // 算不出本地文件 CID 时静默降级为纯关键词检索，不阻断搜索。
            cid = "";
          }
        }
        const result = await searchOnlineSubtitles({
          query: payload?.query,
          videoDurationSeconds:
            typeof payload?.videoDurationSeconds === "number" && Number.isFinite(payload.videoDurationSeconds)
              ? payload.videoDurationSeconds
              : null,
          cid,
        });
        sendJson(response, 200, result);
        return;
      }

      if (url.pathname === "/api/subtitles/online/download" && request.method === "POST") {
        const payload = await parseJsonBody(request);
        const downloaded = await downloadOnlineSubtitleContent({
          downloadUrl: payload?.downloadUrl,
          format: payload?.format,
          convertToSimplified: Boolean(payload?.convertToSimplified),
        });
        const hasTargetVideo =
          typeof payload?.rootId === "string" &&
          payload.rootId.trim() &&
          typeof payload?.relativePath === "string" &&
          payload.relativePath.trim();

        if (!hasTargetVideo) {
          sendJson(response, 200, {
            status: "content",
            content: downloaded.content,
            format: downloaded.format,
            bytes: downloaded.bytes,
          });
          return;
        }

        const saved = await saveVideoSubtitle(await loadAppConfig(), {
          rootId: payload.rootId,
          relativePath: payload.relativePath,
          format: downloaded.format,
          content: downloaded.content,
          overwrite: Boolean(payload?.overwrite),
        });
        if (saved.status === "exists") {
          sendJson(response, 200, {
            status: "exists",
            existingFileName: saved.existingFileName,
            targetRelativePath: saved.targetRelativePath,
            format: downloaded.format,
            bytes: downloaded.bytes,
          });
          return;
        }

        sendJson(response, 200, {
          status: "saved",
          subtitle: saved.subtitle,
          bytes: downloaded.bytes,
        });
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
        const variant = payload?.variant === "playlist" || payload?.variant === "resume"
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

      const thumbnailQueryMatch = match("thumbnailQuery");
      if (thumbnailQueryMatch && request.method === "POST") {
        const payload = await parseJsonBody(request);
        const parsedItems = parseThumbnailQueryItems(payload);
        const config = await loadAppConfig();
        const tools = await getTools();
        const items = [];
        for (const item of parsedItems) {
          if (item.error) {
            items.push({ thumbnailId: item.thumbnailId, state: "failed", reason: item.error, retryable: false });
            continue;
          }
          const thumbnailId = sanitizeStorageId(item.thumbnailId);
          if (!thumbnailId) {
            items.push({ thumbnailId: item.thumbnailId, state: "failed", reason: "Invalid thumbnail id.", retryable: false });
            continue;
          }
          const thumbnailUrl = `/api/player-data/thumbnails/${encodeURIComponent(thumbnailId)}`;
          const thumbnailPath = path.join(thumbnailsRoot, `${thumbnailId}.blob`);
          if (await isUsableThumbnailFile(thumbnailPath)) {
            thumbnailJobFailures.delete(thumbnailId);
            items.push({ thumbnailId, state: "ready", url: thumbnailUrl });
            continue;
          }
          const fail = (reason, retryable = true, extra = {}) => ({
            thumbnailId,
            state: "failed",
            reason,
            retryable,
            ...extra,
          });
          // 已经在排队/渲染的项直接回答状态：轮询时不必再重复 stat 源文件。
          const activeStatus = videoThumbnailService.getStatus(thumbnailId);
          if (activeStatus) {
            items.push({ thumbnailId, state: activeStatus });
            continue;
          }
          const failure = thumbnailJobFailures.get(thumbnailId);
          if (failure && Date.now() < failure.retryAt) {
            items.push(fail(failure.message, failure.retryable));
            continue;
          }
          const root = findMediaRoot(config, item.rootId);
          if (!root) {
            items.push(fail("Unknown media root.", false));
            continue;
          }
          if (root.source === "browser" && !root.localPath) {
            items.push(fail("浏览器媒体库需要先配置本机路径，才能由服务端生成缩略图。", false, { needsBrowser: true }));
            continue;
          }
          if (!tools.ffmpeg) {
            items.push(fail("未检测到 ffmpeg，无法由服务端生成缩略图。", false));
            continue;
          }
          let sourcePath;
          try {
            sourcePath = resolveVideoPathFromConfig(config, root.id, item.relativePath);
          } catch (error) {
            items.push(fail(summarizeThumbnailJobError(error), false));
            continue;
          }
          try {
            await ensureFileExists(sourcePath);
          } catch (error) {
            const missing = error?.code === "ENOENT";
            items.push(fail(missing ? "源文件不存在或当前媒体库不可读。" : summarizeThumbnailJobError(error), !missing));
            continue;
          }
          thumbnailJobFailures.delete(thumbnailId);
          const job = videoThumbnailService.generate({
            force: item.variant === "resume",
            seekTime: item.seekTime,
            thumbnailId,
            sourcePath,
            variant: item.variant,
          });
          void job.then(
            async (generated) => {
              thumbnailJobFailures.delete(thumbnailId);
              try {
                store.recordCacheEntry("thumbnail", thumbnailId, generated.filePath, "image/jpeg", generated.size);
                if (item.variant === "resume") thumbnailMemoryCache.invalidate(thumbnailId);
                await thumbnailMemoryCache.getOrLoad({
                  thumbnailId,
                  filePath: generated.filePath,
                  contentType: "image/jpeg",
                });
              } catch {
                // 登记失败不影响文件已落盘；下一次查询按文件存在回答 ready。
              }
            },
            (error) => recordThumbnailJobFailure(thumbnailId, error),
          );
          items.push({
            thumbnailId,
            state: videoThumbnailService.getStatus(thumbnailId) ?? "queued",
          });
        }
        sendJson(response, 200, { items, queue: videoThumbnailService.getStats() });
        return;
      }

      const thumbnailRetryMatch = match("thumbnailRetry");
      if (thumbnailRetryMatch && request.method === "POST") {
        const payload = await parseJsonBody(request);
        const thumbnailIds = Array.isArray(payload?.thumbnailIds) ? payload.thumbnailIds.slice(0, 200) : [];
        thumbnailIds.forEach((thumbnailId) => {
          if (typeof thumbnailId === "string") thumbnailJobFailures.delete(thumbnailId);
        });
        sendJson(response, 200, { ok: true });
        return;
      }

      const thumbnailDiagnosticsMatch = match("thumbnailDiagnostics");
      if (thumbnailDiagnosticsMatch && request.method === "GET") {
        const tools = await getTools();
        // 覆盖率按当前片库扫描结果算，而不是按缓存目录里的历史文件数：
        // 后者会把换过 id 的旧文件也算成"已缓存"，数字会撒谎。
        const scanCache = store.loadMediaRootScanCache();
        const videos = Array.isArray(scanCache?.videos) ? scanCache.videos : [];
        let thumbnailFileNames = [];
        try {
          thumbnailFileNames = await readdir(thumbnailsRoot);
        } catch {
          // 缓存目录还没建：覆盖率全 0 即可
        }
        const existingIds = new Set(
          thumbnailFileNames
            .filter((name) => name.endsWith(".blob"))
            .map((name) => name.slice(0, -".blob".length)),
        );
        let standardCount = 0;
        let playlistCount = 0;
        let bothCount = 0;
        let neitherCount = 0;
        for (const video of videos) {
          if (!video?.id) continue;
          const hasStandard = existingIds.has(createThumbnailCacheId("global", video.id, "standard"));
          const hasPlaylist = existingIds.has(createThumbnailCacheId("global", video.id, "playlist"));
          if (hasStandard) standardCount += 1;
          if (hasPlaylist) playlistCount += 1;
          if (hasStandard && hasPlaylist) bothCount += 1;
          if (!hasStandard && !hasPlaylist) neitherCount += 1;
        }
        sendJson(response, 200, {
          cacheRoot: thumbnailsRoot,
          ffmpeg: Boolean(tools.ffmpeg),
          queue: videoThumbnailService.getStats(),
          memory: thumbnailMemoryCache.stats(),
          coverage: {
            videos: videos.length,
            standard: standardCount,
            playlist: playlistCount,
            both: bothCount,
            missingBoth: neitherCount,
          },
          failures: [...thumbnailJobFailures.entries()]
            .slice(-50)
            .map(([thumbnailId, failure]) => ({ thumbnailId, ...failure })),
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
          thumbnailJobFailures.delete(thumbnailId);
          sendJson(response, 200, { ok: true });
          return;
        }
      }

      /**
       * 演员头像的候选图清单：只回下标与本机代理地址，外部地址留在服务端
       * （见 amaneClient.listActorImageCandidateRequests）。
       */
      /**
       * Gfriends 官图候选：按演员名 + 别名在 Filetree 索引里找，返回本机取图地址。
       * 索引拉取失败就是空列表——图源是"锦上添花"，不能拖垮演员详情页。
       */
      if (url.pathname === "/api/player-data/actor-images/gfriends" && request.method === "GET") {
        const name = url.searchParams.get("name") ?? "";
        const aliases = url.searchParams.getAll("alias");
        const candidates = await gfriendsActorImageSource.listCandidates({ name, aliases });
        sendJson(response, 200, {
          candidates: candidates.map((candidate) => ({
            ...candidate,
            url: `/api/player-data/actor-images/gfriends/${candidate.id}`,
          })),
        });
        return;
      }

      const gfriendsActorImageMatch = match("gfriendsActorImage");
      if (gfriendsActorImageMatch && request.method === "GET") {
        const image = await gfriendsActorImageSource.loadImage(gfriendsActorImageMatch[1]);
        if (!image) {
          response.statusCode = 404;
          response.end();
          return;
        }
        sendBlob(response, 200, image.buffer, {
          contentType: image.contentType,
          cacheControl: "public, max-age=86400",
        });
        return;
      }

      const actorImageCandidatesMatch = match("actorImageCandidates");
      if (actorImageCandidatesMatch && request.method === "GET") {
        if (!amaneActorImageService) {
          response.statusCode = 404;
          response.end();
          return;
        }
        const actorId = Number(actorImageCandidatesMatch[1]);
        const indexes = await amaneActorImageService.listCandidates(actorId);
        sendJson(response, 200, {
          actorId,
          candidates: indexes.map((index) => ({
            index,
            url: `/api/player-data/actor-images/${actorId}/candidates/${index}`,
          })),
        });
        return;
      }

      const actorImageCandidateMatch = match("actorImageCandidate");
      if (actorImageCandidateMatch && request.method === "GET") {
        if (!amaneActorImageService) {
          response.statusCode = 404;
          response.end();
          return;
        }
        const actorId = Number(actorImageCandidateMatch[1]);
        const index = Number(actorImageCandidateMatch[2]);
        try {
          const image = await amaneActorImageService.loadCandidate(actorId, index);
          if (!image) {
            response.statusCode = 404;
            response.end();
            return;
          }
          sendBlob(response, 200, image.buffer, {
            contentType: image.contentType,
            cacheControl: "public, max-age=86400",
          });
        } catch (error) {
          console.warn(`[actor-image] 演员 ${actorId} 第 ${index} 张候选图读取失败：${error?.message ?? error}`);
          response.statusCode = 502;
          response.end();
        }
        return;
      }

      const actorImageMatch = match("actorImage");
      if (actorImageMatch && request.method === "GET") {
        if (!amaneActorImageService) {
          response.statusCode = 404;
          response.end();
          return;
        }
        const actorId = Number(actorImageMatch[1]);
        try {
          const image = await amaneActorImageService.load(actorId);
          if (!image) {
            response.statusCode = 404;
            response.end();
            return;
          }
          sendBlob(response, 200, image.buffer, {
            contentType: image.contentType,
            cacheControl: "public, max-age=86400",
          });
        } catch (error) {
          console.warn(`[actor-image] 演员 ${actorId} 头像读取失败：${error?.message ?? error}`);
          response.statusCode = 502;
          response.end();
        }
        return;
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
      if (response.writableEnded) return;
      // 统一错误码：客户端可预期错误返回 400/404，其余视为服务端故障返回 500，
      // 避免同类错误在 probe/缩略图等路径口径不一致。
      const status = error instanceof ApiError || error instanceof CastServiceError
        ? error.status
        : typeof error?.statusCode === "number" && error.statusCode >= 400 && error.statusCode < 600
          ? error.statusCode
          : classifyClientRequestError(error) ?? 500;
      sendJson(response, status, {
        error: error instanceof Error ? error.message : "Internal server error.",
        ...(error instanceof CastServiceError ? { code: error.code } : {}),
      });
    }
  };

  /**
   * dev 热重启会在同一进程里重建插件实例：先把上一个实例的后台活收掉（ffmpeg 子进程），
   * 否则两边都以为自己是主人——旧实例继续写盘，新实例却看不见它的任务。
   *
   * 收尾动作挂在 `globalThis` 上：跨模块实例只有这里看得见。
   */
  const runtimeOwnerKey = Symbol.for("local-web-player.apiRuntimeOwner");
  const disposeRuntime = async () => {
    await fanartTimelineService.close().catch(() => undefined);
    await liveHlsService.close().catch(() => undefined);
    await terminateActiveChildProcesses({ killTree: true }).catch(() => undefined);
  };

  /**
   * 换一份运行时之前要问的"现在有什么活正在干"：dev 热加载（`../scripts/devApiRuntimeReload.mjs`）用它
   * 决定"立刻换"还是"排队等任务结束"。
   *
   * 这里**只报事实，不做判定**：能不能打断、哪些活算阻塞是热加载那一侧的口径
   * （`../scripts/devApiRuntimePlan.mjs` 的 `describeApiRuntimeBlockers`，只有一份实现）。
   * 事实必须来自这一代运行时的活状态，不能由壳去猜——壳看不到这些队列。
   */
  async function describeDevRuntimeWork() {
    const castService = castServicePromise ? await castServicePromise.catch(() => null) : null;
    return {
      castSessions: castService?.listSessions?.()?.length ?? 0,
      liveHlsSessions: liveHlsService.getActiveSessionCount(),
      thumbnailJobs: videoThumbnailService.getStats(),
    };
  }

  const onServerStarted = (server) => {
    apiHttpServer = server?.httpServer ?? null;
    const previousDispose = globalThis[runtimeOwnerKey];
    globalThis[runtimeOwnerKey] = disposeRuntime;
    if (typeof previousDispose === "function" && previousDispose !== disposeRuntime) {
      void Promise.resolve().then(() => previousDispose()).catch(() => undefined);
    }
    server.middlewares.use(middleware);
    // 上一次进程被强杀时留下的 "running" 扫描记录要标成 interrupted：
    // 不标的话 /scan-status 会一直如实回报"扫描中"，界面永远停在那里。
    void getLocalDataStore()
      .then((store) => store.interruptUnfinishedMediaScanRuns())
      .catch((error) => console.error(`[media-scan] 标记中断扫描失败：${error?.message ?? error}`));
    registerChildProcessExitGuard();
    server.httpServer?.once("close", () => {
      void fanartTimelineService.close().catch(() => undefined);
      void liveHlsService.close().catch(() => undefined);
      void castServicePromise?.then((service) => service.close()).catch(() => undefined);
      // 服务要走人了：把还在跑的 ffmpeg 一起收掉，别留孤儿进程继续写盘。
      void terminateActiveChildProcesses({ killTree: true }).catch(() => undefined);
      if (globalThis[runtimeOwnerKey] === disposeRuntime) delete globalThis[runtimeOwnerKey];
    });
  };

  return {
    name: "local-web-player-data-api",
    /**
     * dev 热加载的"现在有什么活"契约。不是 vite 的 hook，是给
     * `scripts/devApiRuntimePlugin.mjs` 读的非 hook 字段（vite 只会取它认识的 hook 名）。
     */
    describeDevRuntimeWork,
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
