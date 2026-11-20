import { useMemo } from "react";
import { Sparkles, X } from "lucide-react";

import type { MetadataScrapeTask } from "./metadataScrapeClient";
import {
  buildMetadataScrapeBatchRows,
  buildMetadataScrapeQueueRows,
  collectMetadataScrapeCancelIds,
  collectMetadataScrapeRetryIds,
  planMetadataScrapeSelection,
  summarizeMetadataScrapeBatch,
  type MetadataScrapeTaskRow,
} from "./metadataScrapeBatchPlan";
import { ModalDialog } from "./ModalDialog";
import type { VideoItem } from "./playerTypes";

/**
 * 批量刮削弹窗：确认 → 逐部入队 → 批次进度。
 *
 * 两个阶段共用一份任务列表：
 * - 从待归档页进来带 `videos`，确认阶段能说清覆盖几部 NFO、几部会移动文件；
 * - 从后台任务行进来看全队列（`videos === null`），只列还没结束的活。
 * 进度分母永远等于选区/队列里的影片数，`deferred`（待整理）不算已完成。
 */
type MetadataScrapeBatchDialogProps = {
  isOpen: boolean;
  videos: VideoItem[] | null;
  tasks: MetadataScrapeTask[];
  /** 已经点过开始（或从队列入口进来）：直接展示进度而不是确认页。 */
  started: boolean;
  isStarting: boolean;
  startProgress: { done: number; total: number } | null;
  providerConfigured: boolean;
  currentVideoId: string | null;
  error: string;
  onClose: () => void;
  onStart: () => void;
  onCancelTask: (taskId: string) => void;
  onRetryTask: (taskId: string) => void;
  onResumeTask: (taskId: string) => void;
  onCancelRemaining: (taskIds: string[]) => void;
  onRetryFailed: (taskIds: string[]) => void;
};

const maxRenderedRows = 80;
const progressCategoryOrder: Record<MetadataScrapeTaskRow["category"], number> = {
  running: 0,
  queued: 1,
  deferred: 2,
  failed: 3,
  done: 4,
  none: 5,
};

function formatPercent(value: number) {
  return `${Math.max(0, Math.min(100, Math.round(value)))}%`;
}

export function MetadataScrapeBatchDialog({
  isOpen,
  videos,
  tasks,
  started,
  isStarting,
  startProgress,
  providerConfigured,
  currentVideoId,
  error,
  onClose,
  onStart,
  onCancelTask,
  onRetryTask,
  onResumeTask,
  onCancelRemaining,
  onRetryFailed,
}: MetadataScrapeBatchDialogProps) {
  const rows = useMemo(() => {
    if (videos === null) return buildMetadataScrapeQueueRows(tasks);
    return buildMetadataScrapeBatchRows(videos, tasks);
  }, [tasks, videos]);
  const summary = useMemo(() => summarizeMetadataScrapeBatch(rows), [rows]);
  const selection = useMemo(() => planMetadataScrapeSelection(videos ?? [], currentVideoId), [currentVideoId, videos]);
  const isConfirmStage = videos !== null && videos.length > 0 && !started;

  const orderedRows = useMemo(() => {
    if (isConfirmStage) return rows;
    return [...rows].sort((a, b) => progressCategoryOrder[a.category] - progressCategoryOrder[b.category]);
  }, [isConfirmStage, rows]);
  const visibleRows = orderedRows.slice(0, maxRenderedRows);
  const hiddenRowCount = Math.max(0, orderedRows.length - visibleRows.length);

  const cancelIds = useMemo(() => collectMetadataScrapeCancelIds(rows), [rows]);
  const retryIds = useMemo(() => collectMetadataScrapeRetryIds(rows), [rows]);
  const activeCount = summary.running + summary.queued;

  const overallText = videos === null
    ? [
        `${activeCount} 部处理中`,
        summary.deferred ? `${summary.deferred} 部待整理` : "",
        summary.failed ? `${summary.failed} 部失败` : "",
      ].filter(Boolean).join(" · ")
    : [
        `已完成 ${summary.done}/${summary.total}`,
        summary.failed ? `${summary.failed} 部失败` : "",
        summary.deferred ? `${summary.deferred} 部待整理` : "",
      ].filter(Boolean).join(" · ");

  return (
    <ModalDialog
      open={isOpen}
      labelledBy="metadata-scrape-batch-title"
      describedBy="metadata-scrape-batch-description"
      onClose={onClose}
      busy={isStarting}
      closeOnBackdrop={!isStarting}
      className="delete-dialog metadata-scrape-batch-dialog"
    >
      <button aria-label="关闭" className="dialog-close" type="button" onClick={onClose} disabled={isStarting}><X size={18} /></button>
      <div className="dialog-icon"><Sparkles size={28} /></div>
      <div className="dialog-copy">
        <h2 id="metadata-scrape-batch-title">
          {isConfirmStage ? "批量刮削元数据" : videos === null ? "元数据刮削队列" : "批量刮削进度"}
        </h2>
        <p id="metadata-scrape-batch-description">
          {isConfirmStage
            ? "使用 Amane 逐部抓取标题、演员、标签和发行信息，并写入同目录的 NFO 与海报/剧照；整理阶段会由 Amane 改名、移动文件。"
            : "任务由 Amane 逐部执行；移动过文件的影片会在下次扫描时自动接回进度、标签和评分。"}
        </p>
      </div>

      <div className="metadata-scrape-batch-body">
        {isConfirmStage ? (
          <>
            <div className="delete-file-preview">
              <strong>{selection.total} 部影片</strong>
              <span>{selection.firstTime} 部首次刮削 · {selection.rescrape} 部已有 NFO</span>
            </div>
            <div className="dialog-copy">
              {selection.rescrape ? (
                <p>其中 {selection.rescrape} 部已有 NFO 或同名图片，重新刮削可能覆盖这些文件；整理阶段会改名/移动文件，移动后由本应用迁移进度、标签和评分。</p>
              ) : (
                <p>整理阶段会改名/移动文件，移动后由本应用迁移进度、标签和评分。</p>
              )}
              {selection.playing ? (
                <p>正在播放的影片只会先更新元数据；切换影片后会自动整理文件，也可以在队列里手动点「立即整理」。</p>
              ) : null}
              {!providerConfigured ? (
                <p>还没有配置刮削服务。先启动 Amane，并在 <code>.env.local</code> 写入 <code>AMANE_BASE_URL</code> 与 <code>AMANE_TOKEN</code>。</p>
              ) : null}
              <ul className="metadata-scrape-batch-preview">
                {(videos ?? []).slice(0, 5).map((video) => <li key={video.id}>{video.name}</li>)}
                {selection.total > 5 ? <li>等 {selection.total} 部…</li> : null}
              </ul>
            </div>
          </>
        ) : (
          <>
            <div className="delete-file-preview">
              <strong>{videos === null ? "刮削队列" : `${summary.done}/${summary.total} 部已完成`}</strong>
              <span>{overallText}</span>
            </div>
            <div className="media-download-progress-track" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={summary.percent} aria-label="批量刮削进度">
              <div className="media-download-progress-fill" style={{ width: formatPercent(summary.percent) }} />
            </div>
            {summary.currentLabel ? (
              <div className="dialog-copy"><p>正在处理：{summary.currentLabel}</p></div>
            ) : null}
            {startProgress ? (
              <div className="dialog-copy"><p>正在加入队列 {startProgress.done}/{startProgress.total}…</p></div>
            ) : null}
            <ul className="metadata-scrape-batch-list custom-scrollbar">
              {visibleRows.map((row) => (
                <li className={`metadata-scrape-batch-row is-${row.category}`} key={row.videoId}>
                  <div className="metadata-scrape-batch-copy">
                    <strong title={row.name}>{row.name}</strong>
                    <span>{row.statusText}{row.detail ? ` · ${row.detail}` : ""}</span>
                  </div>
                  <div className="metadata-scrape-batch-actions">
                    {row.canResume && row.taskId ? (
                      <button className="secondary-button" type="button" onClick={() => onResumeTask(row.taskId!)}>立即整理</button>
                    ) : null}
                    {row.canCancel && row.taskId ? (
                      <button className="secondary-button" type="button" onClick={() => onCancelTask(row.taskId!)}>取消</button>
                    ) : null}
                    {row.canRetry && row.taskId ? (
                      <button className="secondary-button" type="button" onClick={() => onRetryTask(row.taskId!)}>重试</button>
                    ) : null}
                  </div>
                </li>
              ))}
              {hiddenRowCount ? <li className="metadata-scrape-batch-more">另有 {hiddenRowCount} 部未列出（进度与计数仍按全部影片统计）</li> : null}
            </ul>
          </>
        )}

        {error ? <div className="dialog-inline-error">{error}</div> : null}
        <div className="dialog-actions">
          <button className="secondary-button" type="button" onClick={onClose} disabled={isStarting}>
            {isConfirmStage ? "取消" : "后台运行"}
          </button>
          {isConfirmStage ? (
            <button className="primary-button" type="button" onClick={onStart} disabled={isStarting || !providerConfigured}>
              {isStarting ? `正在加入队列${startProgress ? ` ${startProgress.done}/${startProgress.total}` : ""}…` : `开始刮削（${selection.total} 部）`}
            </button>
          ) : (
            <>
              {retryIds.length ? (
                <button className="secondary-button" type="button" onClick={() => onRetryFailed(retryIds)}>重试失败（{retryIds.length}）</button>
              ) : null}
              {cancelIds.length ? (
                <button className="secondary-button" type="button" onClick={() => onCancelRemaining(cancelIds)}>取消剩余（{cancelIds.length}）</button>
              ) : null}
            </>
          )}
        </div>
      </div>
    </ModalDialog>
  );
}
