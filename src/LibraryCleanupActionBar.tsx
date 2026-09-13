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
  progress: CleanupTaskProgress | null;
  onOpenConfirm: () => void;
  onSelectFiltered: () => void;
  onSelectSuggested: () => void;
  onClearSelection: () => void;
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
  progress,
  onOpenConfirm,
  onSelectFiltered,
  onSelectSuggested,
  onClearSelection,
  onPause,
  onResume,
  onCancel,
}: LibraryCleanupActionBarProps) {
  const isRunning = phase === "running" || phase === "paused";
  const percent = progress && progress.total > 0 ? Math.round((progress.done / progress.total) * 100) : null;

  return (
    <div className="library-cleanup-action-bar">
      <div className="library-cleanup-action-summary">
        {isRunning && progress ? (
          <>
            <strong>已完成 {formatCleanupCount(progress.done)}/{formatCleanupCount(progress.total)}</strong>
            <span>
              已释放 {formatCleanupBytes(progress.deletedBytes)}
              {progress.failedCount > 0 ? ` · 失败 ${formatCleanupCount(progress.failedCount)}` : ""}
              {progress.current ? ` · 当前：${progress.current}` : ""}
            </span>
            {percent !== null ? (
              <span className="library-cleanup-progress-track" role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
                <span className="library-cleanup-progress-fill" style={{ width: `${percent}%` }} />
              </span>
            ) : null}
          </>
        ) : (
          <>
            <strong>
              已选 {formatCleanupCount(selectedCount)} 个 · 预计释放 {formatCleanupBytes(selectedBytes)}
            </strong>
            <span>
              {isSummaryLoading
                ? "正在统计已选文件…"
                : "删除是永久操作，不进回收站；确认弹窗会按类别列出将删除的内容。"}
            </span>
            {!isSummaryLoading && summaryError ? (
              <span className="library-cleanup-action-summary-error">已选统计失败：{summaryError}</span>
            ) : null}
          </>
        )}
      </div>
      <div className="library-cleanup-action-buttons">
        {isRunning ? (
          <>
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
          </>
        ) : (
          <>
            <button className="secondary-button" type="button" disabled={selectedCount === 0} onClick={onClearSelection}>
              清空选择
            </button>
            <button className="secondary-button" type="button" onClick={onSelectSuggested}>
              选择低风险项
            </button>
            <button className="secondary-button" type="button" onClick={onSelectFiltered}>
              选择当前筛选结果
            </button>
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
          </>
        )}
      </div>
      {!isRunning && deleteDisabledReason ? (
        <p className="library-cleanup-action-reason">{deleteDisabledReason}</p>
      ) : null}
    </div>
  );
}
