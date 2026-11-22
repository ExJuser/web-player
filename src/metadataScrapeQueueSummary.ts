import { isTerminalMetadataScrapeTask, type MetadataScrapeTask } from "./metadataScrapeClient";

/**
 * 刮削队列摘要：后台任务卡片只关心"还要人管"的数量（运行/排队、待整理、失败），
 * 已完成的记录不进这张卡，否则刮过几十部后它会永远占着一行。
 *
 * 每部影片只认最后一条任务：队列接口按创建顺序返回，重试会追加新任务，
 * 用第一条会把"正在重试"读成"上次失败"。
 */

export type MetadataScrapeQueueSummary = {
  /** 运行中/排队中（含正在整理与取消中）。 */
  active: number;
  failed: number;
  deferred: number;
  total: number;
  isActive: boolean;
  currentLabel: string;
};

type QueueCategory = "running" | "queued" | "deferred" | "failed" | "done";

function queueCategoryOf(task: MetadataScrapeTask): QueueCategory {
  if (task.state === "queued") return "queued";
  if (task.state === "scraped" || task.state === "deferred") return "deferred";
  if (task.state === "done") return "done";
  if (isTerminalMetadataScrapeTask(task)) return "failed";
  return "running";
}

function latestTaskByVideoId(tasks: MetadataScrapeTask[]) {
  const latest = new Map<string, MetadataScrapeTask>();
  for (const task of tasks) {
    if (!task.videoId) continue;
    latest.set(task.videoId, task);
  }
  return latest;
}

export function summarizeMetadataScrapeQueue(tasks: MetadataScrapeTask[]): MetadataScrapeQueueSummary {
  let running = 0;
  let queued = 0;
  let deferred = 0;
  let failed = 0;
  let currentLabel = "";
  for (const task of latestTaskByVideoId(tasks).values()) {
    const category = queueCategoryOf(task);
    if (category === "running") {
      running += 1;
      if (!currentLabel) currentLabel = task.currentLabel || task.videoName || "";
    } else if (category === "queued") {
      queued += 1;
    } else if (category === "deferred") {
      deferred += 1;
    } else if (category === "failed") {
      failed += 1;
    }
  }
  return {
    active: running + queued,
    failed,
    deferred,
    total: running + queued + failed + deferred,
    isActive: running > 0 || queued > 0,
    currentLabel,
  };
}
