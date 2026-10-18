import { AmaneClientError } from "./amaneClient.mjs";

/**
 * 把“按影片刮削”的任务队列接到 Amane：
 *
 *   queued -> scraping -> scraped -> organizing -> done
 *                         \-> deferred（当前正在播放，先不移动）
 *
 * 文件迁移不在服务端做：服务端只把 Amane organize 之后的新路径写回任务，
 * 客户端重扫后按 old/new 路径迁移进度、标签等（见 src/playerLibraryUtils.ts）。
 */

function toPosix(value) {
  return String(value ?? "").trim().replace(/\\/gu, "/").replace(/\/+$/u, "");
}

function relativePathFromRoot(rootPath, filePath) {
  const root = toPosix(rootPath);
  const file = toPosix(filePath);
  if (!root || !file) return "";
  if (file === root) return "";
  if (!file.toLowerCase().startsWith(`${root.toLowerCase()}/`)) return "";
  return file.slice(root.length + 1);
}

function errorMessageOf(error) {
  return error instanceof Error ? error.message : String(error);
}

function errorCodeOf(error) {
  if (error instanceof AmaneClientError) return error.code;
  return "metadata_scrape_failed";
}

export function createMetadataScrapeService({
  queue,
  client,
  getRoot = null,
  now = Date.now,
} = {}) {
  if (!queue || !client) throw new Error("metadata scrape service requires queue and client.");

  const activeControllers = new Map();
  let pumpRunning = false;

  const update = (taskId, patch, forcePersist = false) => queue.update(taskId, patch, { forcePersist });

  const runScrape = async (task, controller) => {
    update(task.id, {
      state: "scraping",
      phase: "scrape",
      done: 0,
      total: 2,
      currentLabel: "正在刮削",
      errorCode: "",
      errorMessage: "",
    });
    const scrapeTask = await client.scrape({
      mediaId: task.externalMediaId,
      number: task.payload?.number ?? null,
      useCache: task.isRescrape ? [] : ["metadata", "trans"],
    });
    if (scrapeTask?.id) update(task.id, { externalScrapeTaskId: scrapeTask.id });
    const finished = await client.waitForTask(scrapeTask.id, {
      signal: controller.signal,
      onProgress: (current) => {
        if (current?.status === "running") {
          update(task.id, { currentLabel: current?.title ? `正在刮削 ${current.title}` : "正在刮削" });
        }
      },
    });
    if (finished?.status !== "done") {
      const message = finished?.error || "Amane 刮削失败。";
      update(task.id, { state: "failed", phase: "scrape", errorCode: "scrape_failed", errorMessage: message }, true);
      return false;
    }
    update(task.id, {
      state: "scraped",
      phase: "organize",
      done: 1,
      total: 2,
      currentLabel: "元数据已更新",
      payload: { ...(queue.get(task.id)?.payload ?? task.payload ?? {}), scrapeCompleted: true },
    }, true);
    return true;
  };

  const runOrganize = async (task, controller) => {
    update(task.id, {
      state: "organizing",
      phase: "organize",
      done: 1,
      total: 2,
      currentLabel: "正在整理文件",
    });
    const organizeTask = await client.organize({
      libraryId: task.payload?.libraryId,
      mediaFileIds: [task.externalMediaId],
    });
    if (organizeTask?.id) update(task.id, { externalOrganizeTaskId: organizeTask.id });
    const finished = await client.waitForTask(organizeTask.id, {
      signal: controller.signal,
      onProgress: (current) => {
        if (current?.status === "running") update(task.id, { currentLabel: "正在整理文件" });
      },
    });
    if (finished?.status !== "done") {
      const message = finished?.error || "Amane 整理失败。";
      update(task.id, {
        state: "failed",
        phase: "organize",
        done: 1,
        total: 2,
        errorCode: "organize_failed",
        errorMessage: message,
      }, true);
      return false;
    }

    const media = await client.getMedia(task.externalMediaId);
    const newPath = String(media?.path ?? "");
    const libraryRoot = String(task.payload?.libraryPath ?? "");
    const newRelativePath = relativePathFromRoot(libraryRoot, newPath);
    if (!newRelativePath) {
      update(task.id, {
        state: "failed",
        phase: "organize",
        done: 1,
        total: 2,
        errorCode: "organize_outside_library",
        errorMessage: "整理后的文件不在原媒体库内，已停止迁移。",
      }, true);
      return false;
    }
    update(task.id, {
      state: "done",
      phase: "organize",
      done: 2,
      total: 2,
      currentLabel: "已完成",
      newRelativePath,
    }, true);
    return true;
  };

  const execute = async (task, controller) => {
    try {
      const shouldDefer = Boolean(task.payload?.deferOrganize) && !task.payload?.forceOrganize;
      if (!task.payload?.scrapeCompleted) {
        const scraped = await runScrape(task, controller);
        if (!scraped) return;
      }
      if (shouldDefer) {
        update(task.id, {
          state: "deferred",
          phase: "organize",
          done: 1,
          total: 2,
          currentLabel: "已刮削，等待整理",
        }, true);
        return;
      }
      await runOrganize(task, controller);
    } catch (error) {
      if (controller.signal.aborted) {
        update(task.id, { state: "cancelled", errorCode: "cancelled", errorMessage: "任务已取消。" }, true);
        return;
      }
      update(task.id, {
        state: "failed",
        errorCode: errorCodeOf(error),
        errorMessage: errorMessageOf(error),
      }, true);
    } finally {
      activeControllers.delete(task.id);
      schedulePump();
    }
  };

  const pump = () => {
    if (pumpRunning) return;
    pumpRunning = true;
    void (async () => {
      try {
        for (;;) {
          const next = queue.list().find((task) => task.state === "queued");
          if (!next) return;
          const controller = new AbortController();
          activeControllers.set(next.id, controller);
          await execute(next, controller);
        }
      } finally {
        pumpRunning = false;
      }
    })();
  };

  const schedulePump = () => {
    // 让 finally 先退出当前调用栈，避免 execute 内部同步递归。
    queueMicrotask(() => {
      if (!pumpRunning) pump();
    });
  };

  const start = async ({ root = null, rootId = "", relativePath, videoId, videoName = "", nfoStatus = "none", isRescrape = false, deferOrganize = false, number = null }) => {
    const resolvedRoot = root ?? (typeof getRoot === "function" ? getRoot(rootId) : null);
    if (!resolvedRoot) throw new Error("媒体库不存在。");
    const localRoot = toPosix(resolvedRoot.localPath || (resolvedRoot.source === "browser" ? "" : resolvedRoot.path));
    if (!localRoot) throw new Error("这个媒体库还没有配置本机路径。");
    const library = await client.findLibraryForRoot(localRoot);
    if (!library?.id) {
      throw new Error("这个媒体库还没在 Amane 里建立同路径的库。");
    }
    const absoluteVideoPath = `${localRoot}/${toPosix(relativePath)}`;
    const media = await client.findMediaByPath({ libraryId: library.id, absolutePath: absoluteVideoPath });
    if (!media?.id) {
      throw new Error("Amane 还没有索引这部影片；请确认它没有被库规则过滤。");
    }

    const { task, duplicate } = queue.enqueue({
      provider: "amane",
      rootId: resolvedRoot.id,
      relativePath,
      videoId,
      videoName,
      nfoStatus,
      isRescrape,
      externalMediaId: media.id,
      payload: {
        libraryId: library.id,
        libraryPath: localRoot,
        absoluteVideoPath,
        number,
        deferOrganize,
      },
    });
    if (!duplicate) {
      schedulePump();
    }
    return { task: queue.get(task.id), duplicate };
  };

  const resume = async (taskId) => {
    const task = queue.get(taskId);
    if (!task) throw new Error("元数据任务不存在。");
    if (task.state !== "deferred" && task.state !== "scraped") {
      throw new Error("只有“已刮削待整理”的任务可以继续整理。");
    }
    const next = update(taskId, {
      state: "queued",
      phase: "organize",
      currentLabel: "等待整理",
      payload: { ...(task.payload ?? {}), forceOrganize: true },
    }, true);
    schedulePump();
    return next;
  };

  const cancel = async (taskId) => {
    const task = queue.get(taskId);
    if (!task) return null;
    const cancelled = queue.cancel(taskId);
    activeControllers.get(taskId)?.abort();
    if (task.externalScrapeTaskId && task.state === "scraping") {
      void client.cancelTask(task.externalScrapeTaskId).catch(() => undefined);
    }
    if (task.externalOrganizeTaskId && task.state === "organizing") {
      void client.cancelTask(task.externalOrganizeTaskId).catch(() => undefined);
    }
    return cancelled;
  };

  const retry = (taskId) => {
    const result = queue.retry(taskId);
    if (result && !result.duplicate) schedulePump();
    return result;
  };

  const waitForIdle = async () => {
    while (pumpRunning || queue.list().some((task) => task.state === "queued")) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
  };

  const kick = () => schedulePump();

  return {
    start,
    resume,
    cancel,
    retry,
    kick,
    waitForIdle,
    get: (taskId) => queue.get(taskId),
    list: () => queue.list(),
    latest: () => queue.latest(),
    now,
  };
}
