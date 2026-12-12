import type { FanartTimelineJob } from "./fanartTimelineClient";
import { formatTime } from "./playerFormatUtils";

/** 详情抽屉里默认铺几张剧照：3 列 × 2 行。 */
export const collapsedFanartCount = 6;

export type FanartGalleryLayout = {
  /** 抽屉里直接铺开的剧照。 */
  visibleUrls: string[];
  /** 收进全屏画廊的张数；0 表示不需要「查看全部」入口。 */
  hiddenCount: number;
};

/**
 * 抽屉里只铺前几张剧照，其余收进全屏画廊。
 *
 * 以前是横向一条 104px 小图加横向滚动条：缩略图看不清，滚动条本身也难看，
 * 所以改成 3 列网格 + 折叠——网格不产生横向滚动，超出部分给全屏画廊看全。
 */
export function resolveFanartGalleryLayout(
  urls: readonly string[],
  limit: number = collapsedFanartCount,
): FanartGalleryLayout {
  const collapsed = Math.max(1, Number.isFinite(limit) ? Math.trunc(limit) : collapsedFanartCount);
  if (urls.length <= collapsed) return { visibleUrls: [...urls], hiddenCount: 0 };
  return { visibleUrls: urls.slice(0, collapsed), hiddenCount: urls.length - collapsed };
}

export function formatFanartTimelineProgress(
  job: Pick<FanartTimelineJob, "phase" | "phaseLabel" | "done" | "total"> | null,
) {
  if (!job) return "定位中…";
  if (job.phase === "scanning") {
    if (job.total > 0) {
      const percent = Math.min(100, Math.max(0, Math.round((job.done / job.total) * 100)));
      return `${job.phaseLabel} ${percent}%（${formatTime(job.done)} / ${formatTime(job.total)}）`;
    }
    return `${job.phaseLabel}（已处理 ${job.done} 帧）`;
  }
  if (job.total > 0) {
    return `${job.phaseLabel} ${job.done}/${job.total}`;
  }
  return job.phaseLabel || "定位中…";
}

/** 跳播时保留 1.5 秒前摇，看到剧照画面切入前的瞬间，同时下限夹在 0 秒。 */
export function resolveFanartJumpTargetSeconds(timestampSeconds: number) {
  if (!Number.isFinite(timestampSeconds) || timestampSeconds <= 0) return 0;
  return Math.max(0, Math.round((timestampSeconds - 1.5) * 10) / 10);
}
