import {
  thumbnailGenerationConcurrency,
  thumbnailLookupConcurrency,
  thumbnailQueryBatchSize,
  thumbnailQueryPollDelay,
} from "./playerConstants";
import { playlistThumbnailStore } from "./playlistThumbnailStore";
import { thumbnailDemand } from "./thumbnailDemand";
import {
  type ThumbnailQueueFailure,
  type ThumbnailQueueProgress,
} from "./thumbnailQueuePlan";
import type { VideoItem, VideoMetadata } from "./playerTypes";
import {
  createThumbnailSlotId,
  findCachedThumbnailUrl,
  queryThumbnailStates,
  resetServerThumbnailFailures,
  type ThumbnailVariant,
} from "./playerStorage";
import {
  generateBrowserVideoThumbnail,
  generateVideoThumbnail,
  selectVideoArtworkThumbnail,
  summarizeThumbnailErrorMessage,
} from "./videoThumbnail";
import {
  isTerminalThumbnailError,
  isThumbnailJobDue,
  nextThumbnailRetryAt,
  resolveThumbnailRetryDelay,
  thumbnailMaxAttempts,
} from "./thumbnailSchedulerPlan";

/**
 * 缩略图调度器（模块级单例）。
 *
 * 与旧 `useThumbnailQueueController` 的区别：
 * - 需求来自 `thumbnailDemand`（组件渲染即登记），不再来自 App 的手写清单；
 * - 不随视图 effect 卸载而 abort：翻页/滚动/主视频加载只改变需求集合，不取消已经排队的工作；
 * - 失败有退避重试，不再"一次失败 = 永久空白"；
 * - 进度与失败清单仍走 `thumbnailQueuePlan`，后台任务卡片那套出口不变。
 */

type FailureState = {
  attempts: number;
  retryAt: number;
  message: string;
  name: string;
  exhausted: boolean;
  /** 环境类错误（文件没了/没绑本机路径）为 false，不再自动复活。 */
  retryable: boolean;
};

const thumbnailRepairAttempts = 1;

let libraryId: string | null = null;
let variant: ThumbnailVariant = "standard";
let metadataHandler: ((videoId: string, metadata: VideoMetadata) => void) | null = null;
let epoch = 0;
let running = false;
let rerunRequested = false;
let kickTimer: number | null = null;
let retryTimer: number | null = null;
let progress: ThumbnailQueueProgress | null = null;
let progressSignature = "";
const progressListeners = new Set<() => void>();
const inFlight = new Map<string, AbortController>();
const failures = new Map<string, FailureState>();
const imageErrorCounts = new Map<string, number>();
/** 每张 ready 图是按哪个 variant 生成的；切视图时据此只重取尺寸不对的那批。 */
const readyVariantByVideoId = new Map<string, ThumbnailVariant>();
// 旧版服务端没有 /thumbnails/query：命中 404 后 60s 内退回逐张缓存/生成，
// 让客户端在服务端热加载完成前也能出图。
let legacyThumbnailModeUntil = 0;

function isAbortError(error: unknown) {
  return error instanceof Error && error.name === "AbortError";
}

function forEachWithConcurrency<T>(items: T[], limit: number, worker: (item: T) => Promise<void>) {
  let nextIndex = 0;
  const runners = Array.from({ length: Math.min(Math.max(1, limit), items.length) }, async () => {
    while (nextIndex < items.length) {
      const index = nextIndex;
      nextIndex += 1;
      await worker(items[index]);
    }
  });
  return Promise.all(runners);
}

function notifyProgress() {
  progressListeners.forEach((listener) => listener());
}

function updateProgress() {
  const videos = thumbnailDemand.list();
  let done = 0;
  for (const video of videos) {
    const status = playlistThumbnailStore.get(video.id)?.status;
    if (status === "ready" || status === "failed") done += 1;
  }
  const failed: ThumbnailQueueFailure[] = [];
  for (const [videoId, failure] of failures) {
    if (!failure.exhausted) continue;
    failed.push({ videoId, name: failure.name, message: failure.message });
  }
  const next: ThumbnailQueueProgress | null = failed.length
    ? { isRunning: running, total: videos.length, done: Math.min(done, videos.length), failed }
    : null;
  const signature = next
    ? `${next.isRunning}|${next.total}|${next.done}|${next.failed.map((item) => `${item.videoId}:${item.message}`).join("\u0001")}`
    : "";
  if (signature === progressSignature) return;
  progressSignature = signature;
  progress = next;
  notifyProgress();
}

function clearTimer(handle: number | null) {
  if (handle !== null) window.clearTimeout(handle);
}

function scheduleKick(delay = 60) {
  if (running) {
    rerunRequested = true;
    return;
  }
  if (kickTimer !== null) return;
  kickTimer = window.setTimeout(() => {
    kickTimer = null;
    void pump();
  }, delay);
}

function scheduleNextRetry() {
  clearTimer(retryTimer);
  retryTimer = null;
  const nextAt = nextThumbnailRetryAt(failures.values(), Date.now());
  if (nextAt === null) return;
  retryTimer = window.setTimeout(() => {
    retryTimer = null;
    scheduleKick(0);
  }, Math.max(250, nextAt - Date.now()));
}

function beginJob(videoId: string) {
  if (inFlight.has(videoId)) return null;
  const controller = new AbortController();
  inFlight.set(videoId, controller);
  return controller;
}

function endJob(videoId: string, controller: AbortController) {
  if (inFlight.get(videoId) === controller) inFlight.delete(videoId);
}

function applyReady(video: VideoItem, loaded: { thumbnailUrl: string; metadata?: VideoMetadata }) {
  failures.delete(video.id);
  readyVariantByVideoId.set(video.id, variant);
  playlistThumbnailStore.setMany([{ videoId: video.id, status: "ready", url: loaded.thumbnailUrl }]);
  try {
    if (loaded.metadata) metadataHandler?.(video.id, loaded.metadata);
  } catch {
    // 元数据回写只是附带收益，不能因为上层渲染异常把一张已经生成的缩略图记成失败
  }
  updateProgress();
}

function recordFailure(video: VideoItem, error: unknown, options: { retryable?: boolean } = {}) {
  if (isAbortError(error)) return;
  const message = summarizeThumbnailErrorMessage(error) || "未给出原因";
  const previous = failures.get(video.id);
  const attempts = (previous?.attempts ?? 0) + 1;
  const terminal = options.retryable === false || isTerminalThumbnailError(message);
  if (terminal || attempts >= thumbnailMaxAttempts) {
    failures.set(video.id, {
      attempts,
      retryAt: Number.POSITIVE_INFINITY,
      message,
      name: video.name,
      exhausted: true,
      retryable: !terminal,
    });
    playlistThumbnailStore.setFailed(video.id, message, !terminal);
  } else {
    const delay = resolveThumbnailRetryDelay(attempts);
    failures.set(video.id, {
      attempts,
      retryAt: Date.now() + delay,
      message,
      name: video.name,
      exhausted: false,
      retryable: true,
    });
    // 退避期间回到中性占位：保留旧 URL 会让用户以为还是那张坏图
    playlistThumbnailStore.setMany([{ videoId: video.id, status: "idle" }]);
    scheduleNextRetry();
  }
  updateProgress();
}

async function pump() {
  if (!libraryId || running) {
    rerunRequested = true;
    return;
  }
  const activeLibraryId = libraryId;
  running = true;
  rerunRequested = false;
  const runEpoch = epoch;
  let needsPoll = false;
  try {
    while (runEpoch === epoch) {
      const now = Date.now();
      const candidates = thumbnailDemand.list().filter((video) => {
        const failure = failures.get(video.id);
        return isThumbnailJobDue({
          status: playlistThumbnailStore.get(video.id)?.status,
          attempts: failure?.attempts ?? 0,
          retryAt: failure?.retryAt ?? 0,
          inFlight: inFlight.has(video.id),
        }, now);
      });
      if (!candidates.length) break;

      // 1) 同名海报/封面：客户端直接能拿到 URL，命中就不用再问服务端。
      const unresolved: VideoItem[] = [];
      await forEachWithConcurrency(candidates, thumbnailLookupConcurrency, async (video) => {
        if (runEpoch !== epoch) return;
        const controller = beginJob(video.id);
        if (!controller) return;
        try {
          const artworkUrl = await selectVideoArtworkThumbnail(video, undefined, controller.signal);
          if (runEpoch !== epoch) return;
          if (artworkUrl) applyReady(video, { thumbnailUrl: artworkUrl });
          else unresolved.push(video);
        } catch (error) {
          if (runEpoch === epoch) recordFailure(video, error);
        } finally {
          endJob(video.id, controller);
        }
      });
      if (runEpoch !== epoch) break;

      // 2) 有媒体库身份的影片：一次批量 query 让服务端统一查缓存/入队。
      const serverVideos = unresolved.filter((video) => Boolean(video.mediaRootId));
      const browserVideos = unresolved.filter((video) => !video.mediaRootId);

      /**
       * 旧服务端兜底：缓存 GET + 单张 generate（P0 链路）。
       * 已经换了新运行时就走批量 query；404 说明 /thumbnails/query 还不存在。
       */
      const loadLegacy = async (video: VideoItem) => {
        if (runEpoch !== epoch) return;
        const controller = beginJob(video.id);
        if (!controller) return;
        playlistThumbnailStore.setMany([{ videoId: video.id, status: "loading" }]);
        try {
          const cachedUrl = await findCachedThumbnailUrl(activeLibraryId, video.id, controller.signal, variant);
          if (runEpoch !== epoch) return;
          if (cachedUrl) {
            applyReady(video, { thumbnailUrl: cachedUrl });
            return;
          }
          const generated = await generateVideoThumbnail(activeLibraryId, video, controller.signal, variant);
          if (runEpoch !== epoch) return;
          applyReady(video, generated);
        } catch (error) {
          if (runEpoch === epoch) recordFailure(video, error);
        } finally {
          endJob(video.id, controller);
        }
      };

      if (Date.now() < legacyThumbnailModeUntil) {
        await forEachWithConcurrency(serverVideos, thumbnailGenerationConcurrency, loadLegacy);
      } else {
      for (let offset = 0; offset < serverVideos.length; offset += thumbnailQueryBatchSize) {
        if (runEpoch !== epoch) break;
        const chunk = serverVideos.slice(offset, offset + thumbnailQueryBatchSize);
        const controller = new AbortController();
        chunk.forEach((video) => inFlight.set(video.id, controller));
        chunk.forEach((video) => playlistThumbnailStore.setMany([{ videoId: video.id, status: "loading" }]));
        try {
          const results = await queryThumbnailStates(chunk.map((video) => ({
            thumbnailId: createThumbnailSlotId(activeLibraryId, video.id, variant),
            rootId: video.mediaRootId ?? "",
            relativePath: video.relativePath,
            variant,
          })), controller.signal);
          if (runEpoch !== epoch) break;
          legacyThumbnailModeUntil = 0;
          const resultById = new Map(results.map((result) => [result.thumbnailId, result]));
          chunk.forEach((video) => {
            const slotId = createThumbnailSlotId(activeLibraryId, video.id, variant);
            const result = resultById.get(slotId);
            if (!result) {
              recordFailure(video, new Error("服务端没有返回这张缩略图的状态。"));
              return;
            }
            if (result.state === "ready") {
              if (!result.url) {
                recordFailure(video, new Error("服务端没有返回缩略图地址。"));
                return;
              }
              applyReady(video, { thumbnailUrl: result.url });
              return;
            }
            if (result.state === "queued" || result.state === "rendering") {
              needsPoll = true;
              return;
            }
            if (result.needsBrowser) {
              browserVideos.push(video);
              return;
            }
            recordFailure(video, new Error(result.reason ?? "缩略图生成失败。"), {
              retryable: result.retryable !== false,
            });
          });
        } catch (error) {
          if (runEpoch !== epoch) {
            // 换库/重置导致的取消：不写失败
          } else if ((error as { status?: number })?.status === 404) {
            // 旧运行时没有批量接口：60 秒内退回 P0 链路，等热加载换代后再用 query。
            legacyThumbnailModeUntil = Date.now() + 60_000;
            chunk.forEach((video) => {
              if (inFlight.get(video.id) === controller) inFlight.delete(video.id);
            });
            await forEachWithConcurrency(chunk, thumbnailGenerationConcurrency, loadLegacy);
          } else {
            chunk.forEach((video) => recordFailure(video, error));
          }
        } finally {
          chunk.forEach((video) => {
            if (inFlight.get(video.id) === controller) inFlight.delete(video.id);
          });
        }
      }
      }

      // 3) 服务端读不到文件的媒体库（纯浏览器目录/未绑定本机路径）：客户端取帧后 PUT 回缓存。
      if (runEpoch !== epoch) break;
      await forEachWithConcurrency(browserVideos, thumbnailGenerationConcurrency, async (video) => {
        if (runEpoch !== epoch) return;
        const controller = beginJob(video.id);
        if (!controller) return;
        playlistThumbnailStore.setMany([{ videoId: video.id, status: "loading" }]);
        try {
          const loaded = await generateBrowserVideoThumbnail(activeLibraryId, video, controller.signal, variant);
          if (runEpoch !== epoch) return;
          applyReady(video, loaded);
        } catch (error) {
          if (runEpoch === epoch) recordFailure(video, error);
        } finally {
          endJob(video.id, controller);
        }
      });

      if (runEpoch !== epoch) break;
      if (!rerunRequested) break;
      rerunRequested = false;
    }
  } catch (error) {
    // 调度器是常驻单例：一次未预期的异常不能让它永久停摆，也不能变成 unhandled rejection。
    console.error("[thumbnail] 缩略图调度异常", error);
  } finally {
    running = false;
    updateProgress();
    scheduleNextRetry();
    if (rerunRequested) {
      rerunRequested = false;
      scheduleKick(0);
    } else if (needsPoll) {
      // 服务端还在排队/渲染：1 秒后再问一次，不在客户端重复发起生成。
      scheduleKick(thumbnailQueryPollDelay);
    }
  }
}

function resetSchedulerState() {
  epoch += 1;
  inFlight.forEach((controller) => controller.abort());
  inFlight.clear();
  failures.clear();
  imageErrorCounts.clear();
  readyVariantByVideoId.clear();
  clearTimer(kickTimer);
  kickTimer = null;
  clearTimer(retryTimer);
  retryTimer = null;
  playlistThumbnailStore.clear();
  progress = null;
  progressSignature = "";
  notifyProgress();
}

export function setThumbnailLibraryId(nextLibraryId: string | null) {
  if (libraryId === nextLibraryId) return;
  resetSchedulerState();
  libraryId = nextLibraryId;
  if (libraryId) scheduleKick(0);
}

export function setThumbnailVariant(nextVariant: ThumbnailVariant) {
  if (variant === nextVariant) return;
  variant = nextVariant;
  // 尺寸口径变了：上一轮按另一种尺寸生成/失败过的项都要重取。
  // 只清 failed 不够——播放列表先出过 320×180，切到演员/首页后 store 里仍是那张低清图，
  // 组件会一直复用它，看起来就像整张图“自带马赛克”。ready 记录带 variant 才能只重取不对的那批。
  thumbnailDemand.list().forEach((video) => {
    failures.delete(video.id);
    imageErrorCounts.delete(video.id);
    const loadedVariant = readyVariantByVideoId.get(video.id);
    readyVariantByVideoId.delete(video.id);
    if (loadedVariant === nextVariant) return;
    playlistThumbnailStore.setMany([{ videoId: video.id, status: "idle" }]);
  });
  updateProgress();
  scheduleKick(0);
}

export function setThumbnailMetadataHandler(handler: ((videoId: string, metadata: VideoMetadata) => void) | null) {
  metadataHandler = handler;
}

/** `<img>` 加载失败时调用：先自动修复一次，仍失败才落到终态。 */
export function reportThumbnailImageError(videoId: string) {
  const count = imageErrorCounts.get(videoId) ?? 0;
  imageErrorCounts.set(videoId, count + 1);
  if (count >= thumbnailRepairAttempts) {
    failures.set(videoId, {
      attempts: thumbnailMaxAttempts,
      retryAt: Number.POSITIVE_INFINITY,
      message: "缩略图文件无法读取（可能已被清理）",
      name: thumbnailDemand.get(videoId)?.name ?? "",
      exhausted: true,
      retryable: true,
    });
    playlistThumbnailStore.setFailed(videoId, "缩略图文件无法读取（可能已被清理）", true);
    updateProgress();
    return;
  }
  failures.delete(videoId);
  playlistThumbnailStore.setMany([{ videoId, status: "idle" }]);
  scheduleKick(0);
}

function resetServerFailuresFor(videoIds: Iterable<string>) {
  if (!libraryId) return;
  const slotIds = Array.from(videoIds, (videoId) => createThumbnailSlotId(libraryId as string, videoId, variant));
  if (!slotIds.length) return;
  void resetServerThumbnailFailures(slotIds).catch(() => undefined);
}

/** 单张重试：卡片上的"重试缩略图"用。 */
export function retryThumbnail(videoId: string) {
  failures.delete(videoId);
  imageErrorCounts.delete(videoId);
  resetServerFailuresFor([videoId]);
  playlistThumbnailStore.setMany([{ videoId, status: "idle" }]);
  updateProgress();
  scheduleKick(0);
}

/** 手动重试：把当前所有的失败项放回队列（退避计数清零）。 */
export function retryFailedThumbnails() {
  const failedVideoIds = new Set<string>([
    ...failures.keys(),
    ...thumbnailDemand.list()
      .filter((video) => playlistThumbnailStore.get(video.id)?.status === "failed")
      .map((video) => video.id),
  ]);
  failures.clear();
  imageErrorCounts.clear();
  resetServerFailuresFor(failedVideoIds);
  failedVideoIds.forEach((videoId) => {
    playlistThumbnailStore.setMany([{ videoId, status: "idle" }]);
  });
  updateProgress();
  scheduleKick(0);
}

export function getThumbnailQueueProgress() {
  return progress;
}

export function subscribeThumbnailQueueProgress(listener: () => void) {
  progressListeners.add(listener);
  return () => progressListeners.delete(listener);
}

// 需求表变化即唤醒调度器；它不感知任何视图状态。
thumbnailDemand.subscribe(() => scheduleKick());

// 回到前台时给"可重试但已耗尽"的失败一次机会：服务端可能刚重启/热加载完，
// 或者用户刚插回移动硬盘。30 秒内最多复活一次，避免来回切标签页时刷屏重试。
let lastVisibilityRetryAt = 0;
if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") return;
    const now = Date.now();
    if (now - lastVisibilityRetryAt < 30_000) return;
    let revived = 0;
    for (const [videoId, failure] of failures) {
      if (!failure.exhausted || !failure.retryable) continue;
      failures.delete(videoId);
      imageErrorCounts.delete(videoId);
      playlistThumbnailStore.setMany([{ videoId, status: "idle" }]);
      revived += 1;
    }
    if (!revived) return;
    lastVisibilityRetryAt = now;
    updateProgress();
    scheduleKick(0);
  });
}

// 清缓存后旧 URL 会 404；让当前登记过的影片重新走一遍 lookup。
export function invalidateThumbnailUrls() {
  imageErrorCounts.clear();
  thumbnailDemand.list().forEach((video) => {
    playlistThumbnailStore.setMany([{ videoId: video.id, status: "idle" }]);
  });
  scheduleKick(0);
}
