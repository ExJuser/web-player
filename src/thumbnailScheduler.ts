import {
  thumbnailGenerationConcurrency,
  thumbnailLookupConcurrency,
} from "./playerConstants";
import { playlistThumbnailStore } from "./playlistThumbnailStore";
import { thumbnailDemand } from "./thumbnailDemand";
import {
  type ThumbnailQueueFailure,
  type ThumbnailQueueProgress,
} from "./thumbnailQueuePlan";
import type { VideoItem, VideoMetadata } from "./playerTypes";
import type { ThumbnailVariant } from "./playerStorage";
import {
  generateVideoThumbnail,
  loadAvailableVideoThumbnail,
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
  playlistThumbnailStore.setMany([{ videoId: video.id, status: "ready", url: loaded.thumbnailUrl }]);
  try {
    if (loaded.metadata) metadataHandler?.(video.id, loaded.metadata);
  } catch {
    // 元数据回写只是附带收益，不能因为上层渲染异常把一张已经生成的缩略图记成失败
  }
  updateProgress();
}

function recordFailure(video: VideoItem, error: unknown) {
  if (isAbortError(error)) return;
  const message = summarizeThumbnailErrorMessage(error) || "未给出原因";
  const previous = failures.get(video.id);
  const attempts = (previous?.attempts ?? 0) + 1;
  const terminal = isTerminalThumbnailError(message);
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
  running = true;
  rerunRequested = false;
  const runEpoch = epoch;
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

      const needsGeneration: VideoItem[] = [];
      await forEachWithConcurrency(candidates, thumbnailLookupConcurrency, async (video) => {
        if (runEpoch !== epoch || !libraryId) return;
        const controller = beginJob(video.id);
        if (!controller) return;
        playlistThumbnailStore.setMany([{ videoId: video.id, status: "loading" }]);
        try {
          const loaded = await loadAvailableVideoThumbnail(libraryId, video, controller.signal, variant);
          if (runEpoch !== epoch) return;
          if (loaded) applyReady(video, loaded);
          else needsGeneration.push(video);
        } catch (error) {
          if (runEpoch === epoch) recordFailure(video, error);
        } finally {
          endJob(video.id, controller);
        }
      });

      if (runEpoch !== epoch) break;
      await forEachWithConcurrency(needsGeneration, thumbnailGenerationConcurrency, async (video) => {
        if (runEpoch !== epoch || !libraryId) return;
        const controller = beginJob(video.id);
        if (!controller) return;
        try {
          const loaded = await generateVideoThumbnail(libraryId, video, controller.signal, variant);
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
    }
  }
}

function resetSchedulerState() {
  epoch += 1;
  inFlight.forEach((controller) => controller.abort());
  inFlight.clear();
  failures.clear();
  imageErrorCounts.clear();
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
  // 尺寸口径变了：上一轮按另一种尺寸失败过的项值得再试一次
  // （例如服务端旧代码只坏在播放列表尺寸，换到首页标准尺寸本可成功）。
  thumbnailDemand.list().forEach((video) => {
    if (playlistThumbnailStore.get(video.id)?.status !== "failed") return;
    failures.delete(video.id);
    imageErrorCounts.delete(video.id);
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

/** 单张重试：卡片上的"重试缩略图"用。 */
export function retryThumbnail(videoId: string) {
  failures.delete(videoId);
  imageErrorCounts.delete(videoId);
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
