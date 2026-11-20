import {
  isTerminalMetadataScrapeTask,
  type MetadataScrapeTask,
  type MetadataScrapeTaskState,
} from "./metadataScrapeClient";
import type { VideoItem } from "./playerTypes";

/**
 * 批量刮削的口径：选片预览、批次进度、后台任务行都从这里取数。
 *
 * 计数必须能对上——"已完成"只算真的 done，`deferred`（已写 NFO、文件还没整理）
 * 和失败不能混进去；同一个影片同时存在旧完成记录与新排队记录时，只认最后一条，
 * 否则批次里选 10 部会数出 12 条任务。
 */

const rescrapeNfoStatuses = new Set(["parsed", "invalid", "tooLarge"]);

export function isMetadataScrapeRescrape(video: Pick<VideoItem, "nfoMetadata">) {
  return rescrapeNfoStatuses.has(video.nfoMetadata?.status ?? "none");
}

export type MetadataScrapeSelectionPlan = {
  total: number;
  /** 首次刮削（没有可解析的 NFO）。 */
  firstTime: number;
  /** 已有 NFO / 同名图片，整理阶段会覆盖。 */
  rescrape: number;
  /** 选区里正在播放的影片：只会先更新元数据，整理要等切走后再点。 */
  playing: number;
};

export function planMetadataScrapeSelection(
  videos: VideoItem[],
  currentVideoId: string | null,
): MetadataScrapeSelectionPlan {
  let rescrape = 0;
  let playing = 0;
  for (const video of videos) {
    if (isMetadataScrapeRescrape(video)) rescrape += 1;
    if (currentVideoId && video.id === currentVideoId) playing += 1;
  }
  return { total: videos.length, firstTime: videos.length - rescrape, rescrape, playing };
}

export function metadataScrapeTaskStateText(state: MetadataScrapeTaskState): string {
  switch (state) {
    case "queued": return "排队中";
    case "scraping": return "正在刮削";
    case "scraped": return "已刮削，准备整理";
    case "organizing": return "正在整理文件";
    case "migrating": return "正在迁移影片数据";
    case "deferred": return "已刮削，等待整理";
    case "cancelling": return "正在取消";
    case "done": return "已完成";
    case "failed": return "失败";
    case "cancelled": return "已取消";
    case "interrupted": return "已中断";
    default: return state;
  }
}

export type MetadataScrapeTaskCategory = "queued" | "running" | "deferred" | "done" | "failed";

export function describeMetadataScrapeTaskCategory(
  task: Pick<MetadataScrapeTask, "state"> | null,
): MetadataScrapeTaskCategory | "none" {
  if (!task) return "none";
  if (task.state === "queued") return "queued";
  if (task.state === "scraped" || task.state === "deferred") return "deferred";
  if (task.state === "done") return "done";
  if (isTerminalMetadataScrapeTask(task)) return "failed";
  return "running";
}

/**
 * 每部影片只认最后一条任务：队列接口按创建顺序返回，重试会追加新任务，
 * 用第一条会把"正在重试"读成"上次失败"。
 */
function latestTaskByVideoId(tasks: MetadataScrapeTask[]) {
  const latest = new Map<string, MetadataScrapeTask>();
  for (const task of tasks) {
    if (!task.videoId) continue;
    latest.set(task.videoId, task);
  }
  return latest;
}

function describeTaskDetail(task: MetadataScrapeTask) {
  if (task.state === "failed") return task.errorMessage || "刮削失败，可重试";
  if (task.state === "cancelled") return task.errorMessage || "已取消，可重新发起";
  if (task.state === "interrupted") return task.errorMessage || "上次运行被中断，可重试";
  if (task.state === "deferred" || task.state === "scraped") {
    return "元数据已更新；文件还没移动，需要点「立即整理」";
  }
  if (task.state === "done") {
    return task.newRelativePath ? `已整理到 ${task.newRelativePath}` : "元数据与文件整理都已完成";
  }
  return task.currentLabel || "";
}

export type MetadataScrapeTaskRow = {
  taskId: string | null;
  videoId: string;
  name: string;
  category: MetadataScrapeTaskCategory | "none";
  statusText: string;
  detail: string;
  percent: number | null;
  canCancel: boolean;
  canRetry: boolean;
  canResume: boolean;
};

function describeTaskRow(
  videoId: string,
  name: string,
  task: MetadataScrapeTask | null,
): MetadataScrapeTaskRow {
  const category = describeMetadataScrapeTaskCategory(task);
  if (!task) {
    return {
      taskId: null,
      videoId,
      name,
      category: "none",
      statusText: "未开始",
      detail: "",
      percent: null,
      canCancel: false,
      canRetry: false,
      canResume: false,
    };
  }
  const total = Math.max(0, Number(task.total) || 0);
  return {
    taskId: task.id,
    videoId,
    name,
    category,
    statusText: metadataScrapeTaskStateText(task.state),
    detail: describeTaskDetail(task),
    percent: total > 0 ? Math.max(0, Math.min(100, Math.round((Number(task.done) / total) * 100))) : null,
    canCancel: category === "queued" || category === "running",
    canRetry: task.state === "failed" || task.state === "cancelled" || task.state === "interrupted",
    canResume: task.state === "deferred" || task.state === "scraped",
  };
}

/** 按用户选片的顺序出行，行数永远等于选区大小（不把旧任务算成新行）。 */
export function buildMetadataScrapeBatchRows(
  videos: VideoItem[],
  tasks: MetadataScrapeTask[],
): MetadataScrapeTaskRow[] {
  const latest = latestTaskByVideoId(tasks);
  return videos.map((video) => describeTaskRow(video.id, video.name, latest.get(video.id) ?? null));
}

const queueCategoryOrder: Record<MetadataScrapeTaskCategory, number> = {
  running: 0,
  queued: 1,
  deferred: 2,
  failed: 3,
  done: 4,
};

/** 队列模式（后台任务行点进来）：只列还没结束的活，不含历史完成记录。 */
export function buildMetadataScrapeQueueRows(tasks: MetadataScrapeTask[]): MetadataScrapeTaskRow[] {
  const latest = latestTaskByVideoId(tasks);
  return [...latest.values()]
    .filter((task) => task.state !== "done")
    .map((task) => describeTaskRow(task.videoId, task.videoName || "影片", task))
    .sort((a, b) => {
      const categoryDelta = queueCategoryOrder[a.category as MetadataScrapeTaskCategory]
        - queueCategoryOrder[b.category as MetadataScrapeTaskCategory];
      return categoryDelta !== 0 ? categoryDelta : a.name.localeCompare(b.name, "zh-Hans-CN");
    });
}

export type MetadataScrapeBatchSummary = {
  total: number;
  done: number;
  failed: number;
  deferred: number;
  running: number;
  queued: number;
  untouched: number;
  /** 已有结论的数量（完成 + 失败）：进度条分子，不能把待整理算成已完成。 */
  processed: number;
  percent: number;
  isActive: boolean;
  currentLabel: string;
};

export function summarizeMetadataScrapeBatch(rows: MetadataScrapeTaskRow[]): MetadataScrapeBatchSummary {
  let done = 0;
  let failed = 0;
  let deferred = 0;
  let running = 0;
  let queued = 0;
  let untouched = 0;
  let currentLabel = "";
  for (const row of rows) {
    if (row.category === "done") done += 1;
    else if (row.category === "failed") failed += 1;
    else if (row.category === "deferred") deferred += 1;
    else if (row.category === "running") running += 1;
    else if (row.category === "queued") queued += 1;
    else untouched += 1;
    if (!currentLabel && row.category === "running") currentLabel = row.detail || row.name;
  }
  const total = rows.length;
  const processed = done + failed;
  return {
    total,
    done,
    failed,
    deferred,
    running,
    queued,
    untouched,
    processed,
    percent: total > 0 ? Math.round((processed / total) * 100) : 0,
    isActive: running > 0 || queued > 0,
    currentLabel,
  };
}

export type MetadataScrapeQueueSummary = {
  /** 运行中/排队中（含正在整理与取消中）。 */
  active: number;
  failed: number;
  deferred: number;
  total: number;
  isActive: boolean;
  currentLabel: string;
};

/** 后台任务行的口径：只统计"还要人管"的活，已完成的历史记录不进这张卡。 */
export function summarizeMetadataScrapeQueue(tasks: MetadataScrapeTask[]): MetadataScrapeQueueSummary {
  const rows = buildMetadataScrapeQueueRows(tasks);
  const summary = summarizeMetadataScrapeBatch(rows);
  return {
    active: summary.running + summary.queued,
    failed: summary.failed,
    deferred: summary.deferred,
    total: summary.running + summary.queued + summary.failed + summary.deferred,
    isActive: summary.isActive,
    currentLabel: summary.currentLabel,
  };
}

export function collectMetadataScrapeCancelIds(rows: MetadataScrapeTaskRow[]) {
  return rows
    .filter((row) => row.taskId && row.canCancel)
    .map((row) => row.taskId as string);
}

export function collectMetadataScrapeRetryIds(rows: MetadataScrapeTaskRow[]) {
  return rows
    .filter((row) => row.taskId && row.canRetry)
    .map((row) => row.taskId as string);
}
