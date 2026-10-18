import { randomUUID } from "node:crypto";

/**
 * 按影片的元数据刮削任务队列（刮削 / 整理 / 迁移）。
 *
 * 与 `mediaProcessingTask` 分开：
 * - 刮削是网络任务，不能占 ffmpeg/lada 的 CPU/GPU 队列；
 * - 任务以影片为身份，状态要能停在 `scraped` / `deferred`，等用户切走影片后再整理；
 * - 文件被 Amane 移动后，任务还要继续完成 `migrating`，不能被当成“已结束”。
 *
 * 这里只管状态与持久化；真正执行刮削的是注入的 runner（P2 的 Amane provider）。
 */

export const metadataScrapeTaskStates = Object.freeze([
  "queued",
  "scraping",
  "scraped",
  "organizing",
  "migrating",
  "deferred",
  "cancelling",
  "done",
  "failed",
  "cancelled",
  "interrupted",
]);

const terminalStates = new Set(["done", "failed", "cancelled", "interrupted"]);
const activeStates = new Set(["queued", "scraping", "scraped", "organizing", "migrating", "deferred", "cancelling"]);
const maxRetainedRows = 200;

export function isTerminalMetadataScrapeTask(task) {
  return terminalStates.has(String(task?.state ?? ""));
}

export function isActiveMetadataScrapeTask(task) {
  return activeStates.has(String(task?.state ?? ""));
}

function cloneTask(task) {
  return task ? { ...task } : null;
}

export function createMetadataScrapeTaskQueue({
  persist = null,
  now = Date.now,
  createId = randomUUID,
  maxRows = maxRetainedRows,
} = {}) {
  let tasks = [];
  let lastPersistedAt = 0;

  const list = () => tasks.map(cloneTask);
  const get = (taskId) => cloneTask(tasks.find((task) => task.id === taskId) ?? null);

  const persistQueue = (force = false) => {
    if (!persist) return;
    const timestamp = now();
    if (!force && timestamp - lastPersistedAt < 1000) return;
    lastPersistedAt = timestamp;
    try {
      persist(list());
    } catch {
      // 落库失败不能把任务本身弄失败；调用方会在下一次状态变化时重试。
    }
  };

  const prune = () => {
    if (tasks.length <= maxRows) return;
    const removable = tasks.filter(isTerminalMetadataScrapeTask);
    while (tasks.length > maxRows && removable.length > 1) {
      const victim = removable.shift();
      tasks = tasks.filter((task) => task !== victim);
    }
  };

  const findActiveByVideo = (videoId, provider) => tasks.find(
    (task) => task.videoId === videoId
      && task.provider === provider
      && isActiveMetadataScrapeTask(task),
  ) ?? null;

  const enqueue = (input) => {
    const videoId = String(input?.videoId ?? "").trim();
    const provider = String(input?.provider ?? "").trim();
    if (!videoId || !provider) throw new Error("metadata task requires videoId and provider.");
    const existing = findActiveByVideo(videoId, provider);
    if (existing) return { task: cloneTask(existing), duplicate: true };

    const timestamp = now();
    const task = {
      id: createId(),
      provider,
      rootId: String(input?.rootId ?? ""),
      relativePath: String(input?.relativePath ?? ""),
      videoId,
      videoName: String(input?.videoName ?? ""),
      nfoStatus: String(input?.nfoStatus ?? "none"),
      isRescrape: Boolean(input?.isRescrape),
      state: "queued",
      phase: "scrape",
      done: 0,
      total: 0,
      currentLabel: "",
      externalMediaId: Number(input?.externalMediaId) || null,
      externalScrapeTaskId: null,
      externalOrganizeTaskId: null,
      newRelativePath: "",
      newVideoId: "",
      migrationState: "",
      errorCode: "",
      errorMessage: "",
      attempt: Number(input?.attempt) || 1,
      createdAt: timestamp,
      updatedAt: timestamp,
      startedAt: 0,
      finishedAt: 0,
      payload: input?.payload ?? null,
    };
    tasks.push(task);
    prune();
    persistQueue(true);
    return { task: cloneTask(task), duplicate: false };
  };

  const update = (taskId, patch = {}, { forcePersist = false } = {}) => {
    const index = tasks.findIndex((task) => task.id === taskId);
    if (index < 0) return null;
    const current = tasks[index];
    const nextState = patch.state === undefined ? current.state : String(patch.state);
    if (!metadataScrapeTaskStates.includes(nextState)) {
      throw new Error(`unknown metadata task state: ${nextState}`);
    }
    const next = {
      ...current,
      ...patch,
      state: nextState,
      updatedAt: now(),
    };
    if (terminalStates.has(nextState) && !next.finishedAt) next.finishedAt = next.updatedAt;
    if (nextState === "scraping" && !next.startedAt) next.startedAt = next.updatedAt;
    tasks[index] = next;
    persistQueue(forcePersist);
    return cloneTask(next);
  };

  const cancel = (taskId) => {
    const task = tasks.find((candidate) => candidate.id === taskId);
    if (!task) return null;
    if (terminalStates.has(task.state)) return cloneTask(task);
    const state = task.state === "queued" || task.state === "scraped" || task.state === "deferred"
      ? "cancelled"
      : "cancelling";
    return update(taskId, { state }, { forcePersist: true });
  };

  const retry = (taskId) => {
    const task = tasks.find((candidate) => candidate.id === taskId);
    if (!task) return null;
    return enqueue({
      provider: task.provider,
      rootId: task.rootId,
      relativePath: task.newRelativePath || task.relativePath,
      videoId: task.newVideoId || task.videoId,
      videoName: task.videoName,
      nfoStatus: task.nfoStatus,
      isRescrape: task.isRescrape,
      attempt: (Number(task.attempt) || 1) + 1,
      payload: task.payload,
    });
  };

  const restore = (snapshots) => {
    tasks = (Array.isArray(snapshots) ? snapshots : [])
      .filter((snapshot) => snapshot && typeof snapshot.id === "string" && snapshot.id)
      .map((snapshot) => ({
        ...snapshot,
        state: metadataScrapeTaskStates.includes(String(snapshot.state)) ? String(snapshot.state) : "interrupted",
        phase: String(snapshot.phase ?? "scrape"),
        attempt: Number(snapshot.attempt) || 1,
        createdAt: Number(snapshot.createdAt) || now(),
        updatedAt: Number(snapshot.updatedAt) || now(),
      }))
      .sort((left, right) => left.createdAt - right.createdAt);
    prune();
    return list();
  };

  /**
   * 进程重启后，正在执行的网络任务已经失去运行体：
   * `scraping/organizing/migrating/cancelling` 必须标成 interrupted，不能一直显示“在跑”；
   * `queued` 与 `deferred` 没有运行体依赖，保留下来等 pump / 用户操作。
   */
  const recoverInterrupted = () => {
    let changed = false;
    tasks = tasks.map((task) => {
      if (!["scraping", "organizing", "migrating", "cancelling"].includes(task.state)) return task;
      changed = true;
      return {
        ...task,
        state: "interrupted",
        errorCode: "service_restarted",
        errorMessage: "服务重启，上一次刮削任务已中断。",
        updatedAt: now(),
        finishedAt: now(),
      };
    });
    if (changed) persistQueue(true);
    return list();
  };

  const latest = () => {
    const active = tasks.filter(isActiveMetadataScrapeTask);
    return cloneTask(active.at(-1) ?? tasks.at(-1) ?? null);
  };

  return {
    enqueue,
    update,
    cancel,
    retry,
    restore,
    recoverInterrupted,
    list,
    get,
    latest,
    restoreFromStore: restore,
  };
}
