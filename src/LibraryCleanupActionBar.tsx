import { Pause, Play, Trash2, X } from "lucide-react";

import {
  formatCleanupBytes,
  formatCleanupCount,
  type CleanupTaskPhase,
  type CleanupTaskProgress,
} from "./libraryCleanup";

type LibraryCleanupActionBarProps = {
  selectedCount: number;
  selectedBytes: number;
  isSummaryLoading: boolean;
  summaryError?: string | null;
  phase: CleanupTaskPhase;
  canDelete: boolean;
  deleteDisabledReason: string | undefined;
  /** 「全选（当前列表）」不可用时的原因（这一页没有可选项，或都已经在已选里）。 */
  selectPageDisabledReason?: string;
  progress: CleanupTaskProgress | null;
  onOpenConfirm: () => void;
  onSelectPage: () => void;
  onSelectFiltered: () => void;
  onSelectSuggested: () => void;
  onClearSelection: () => void;
  onViewSelection: () => void;
  onPause: () => void;
  onResume: () => void;
  onCancel: () => void;
};

export function LibraryCleanupActionBar({
  selectedCount,
  selectedBytes,
  isSummaryLoading,
  summaryError = null,
  phase,
  canDelete,
  deleteDisabledReason,
  selectPageDisabledReason,
  progress,
  onOpenConfirm,
  onSelectPage,
  onSelectFiltered,
  onSelectSuggested,
  onClearSelection,
  onViewSelection,
  onPause,
  onResume,
  onCancel,
}: LibraryCleanupActionBarProps) {
  const isRunning = phase === "running" || phase === "paused";
  const percent = progress && progress.total > 0 ? Math.round((progress.done / progress.total) * 100) : null;
  const summaryErrorText = !isSummaryLoading && summaryError ? `已选统计失败：${summaryError}` : "";
  // 摘要第二行**永远存在、永远只有一行**，只是内容会换：统计失败 / 正在统计 / 「删除」为什么不可用 /
  // 默认说明。这样动作条高度恒定，也不用为了稳住高度留一条空白（那看着就是块莫名其妙的空区）。
  const secondLine = summaryErrorText
    || (isSummaryLoading ? "正在统计已选文件…" : "")
    || deleteDisabledReason
    || "删除是永久操作，不进回收站；确认弹窗会按类别列出将删除的内容。";
  const secondLineTitle = summaryErrorText || deleteDisabledReason || (isSummaryLoading ? undefined : secondLine);

  return (
    <div className="library-cleanup-action-bar">
      <div className="library-cleanup-action-summary">
        {isRunning && progress ? (
          <>
            <strong>已完成 {formatCleanupCount(progress.done)}/{formatCleanupCount(progress.total)}</strong>
            {/* 进度条与进度文字同处一行：它是装饰，不该为它多占一行高度。 */}
            <span className="library-cleanup-action-progress">
              <span title={progress.current ? `当前：${progress.current}` : undefined}>
                已释放 {formatCleanupBytes(progress.deletedBytes)}
                {progress.failedCount > 0 ? ` · 失败 ${formatCleanupCount(progress.failedCount)}` : ""}
                {progress.current ? ` · 当前：${progress.current}` : ""}
              </span>
              {percent !== null ? (
                <span className="library-cleanup-progress-track" role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
                  <span className="library-cleanup-progress-fill" style={{ width: `${percent}%` }} />
                </span>
              ) : null}
            </span>
          </>
        ) : (
          <>
            <strong>
              已选 {formatCleanupCount(selectedCount)} 个 · 预计释放 {formatCleanupBytes(selectedBytes)}
            </strong>
            <span
              className={summaryErrorText ? "library-cleanup-action-summary-error" : undefined}
              title={secondLineTitle}
            >
              {secondLine}
            </span>
          </>
        )}
      </div>
      <div className={`library-cleanup-action-controls${isRunning ? " is-running" : ""}`}>
        {isRunning ? (
          <div className="library-cleanup-action-group">
            <span className="library-cleanup-action-group-label">任务控制</span>
            <div className="library-cleanup-action-group-buttons">
              {phase === "running" ? (
                <button className="secondary-button" type="button" onClick={onPause}>
                  <Pause size={16} />
                  暂停
                </button>
              ) : (
                <button className="secondary-button" type="button" onClick={onResume}>
                  <Play size={16} />
                  继续
                </button>
              )}
              <button className="danger-button" type="button" onClick={onCancel}>
                <X size={16} />
                取消剩余
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="library-cleanup-action-group">
              <span className="library-cleanup-action-group-label">添加到已选</span>
              <div className="library-cleanup-action-group-buttons">
                {/* 当前页是追加语义：翻页后再次点击会继续累积，不清空此前选择。 */}
                <button
                  className="secondary-button"
                  type="button"
                  disabled={Boolean(selectPageDisabledReason)}
                  title={selectPageDisabledReason ?? "把当前列表这一页的文件加入已选（追加，不清空已有选择）"}
                  onClick={onSelectPage}
                >
                  当前页
                </button>
                <button className="secondary-button" type="button" title="选择当前筛选结果" onClick={onSelectFiltered}>
                  当前筛选
                </button>
                <button className="secondary-button" type="button" title="选择全部低风险项" onClick={onSelectSuggested}>
                  低风险项
                </button>
              </div>
            </div>
            <div className="library-cleanup-action-group">
              <span className="library-cleanup-action-group-label">管理已选</span>
              <div className="library-cleanup-action-group-buttons">
                <button className="secondary-button" type="button" disabled={selectedCount === 0 || isSummaryLoading} onClick={onViewSelection}>
                  查看
                </button>
                <button className="secondary-button" type="button" disabled={selectedCount === 0} onClick={onClearSelection}>
                  清空
                </button>
              </div>
            </div>
            <div className="library-cleanup-action-group is-danger">
              <span className="library-cleanup-action-group-label">危险操作</span>
              <div className="library-cleanup-action-group-buttons">
                <button
                  className="danger-button"
                  type="button"
                  disabled={!canDelete}
                  title={deleteDisabledReason ?? "永久删除选中的库外文件"}
                  onClick={onOpenConfirm}
                >
                  <Trash2 size={16} />
                  删除选中文件
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
