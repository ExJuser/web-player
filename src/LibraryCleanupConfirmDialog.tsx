import { useRef } from "react";
import { TriangleAlert } from "lucide-react";

import { ModalDialog } from "./ModalDialog";
import {
  cleanupCategoryLabel,
  formatCleanupBytes,
  formatCleanupCount,
  type CleanupPreparation,
} from "./libraryCleanup";

type LibraryCleanupConfirmDialogProps = {
  open: boolean;
  preparation: CleanupPreparation | null;
  error: string | null;
  isPreparing: boolean;
  isDeleting: boolean;
  onCancel: () => void;
  onConfirm: () => void;
};

/**
 * 永久删除的二次确认。
 *
 * 内容全部来自 `/cleanup/prepare` 的 confirmationId 快照，不由客户端对当前页估算：
 * 跨页全选时"当前页 50 条"和"实际要删的 3,000 条"完全是两回事。
 * 焦点默认落在「取消」上——破坏性确认不默认回车确认。
 */
export function LibraryCleanupConfirmDialog({
  open,
  preparation,
  error,
  isPreparing,
  isDeleting,
  onCancel,
  onConfirm,
}: LibraryCleanupConfirmDialogProps) {
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  const summary = preparation?.summary;

  return (
    <ModalDialog
      open={open}
      onClose={onCancel}
      ariaLabel="确认永久删除媒体库待清理项"
      className="library-cleanup-confirm-dialog"
      busy={isDeleting}
      closeOnBackdrop={!isDeleting}
      closeOnEscape={!isDeleting}
      initialFocusRef={cancelRef}
    >
      <h2 className="library-cleanup-confirm-title">永久删除这些待清理项？</h2>
      <p className="library-cleanup-confirm-danger">
        <TriangleAlert size={16} aria-hidden="true" />
        永久删除，不进回收站，无法撤销。
      </p>

      {isPreparing ? (
        <p className="library-cleanup-confirm-loading">正在准备确认清单…</p>
      ) : error ? (
        <p className="library-cleanup-confirm-error">{error}</p>
      ) : summary ? (
        <>
          <p className="library-cleanup-confirm-total">
            将删除 <strong>{formatCleanupCount(summary.count)}</strong> 个文件或文件夹，释放约{" "}
            <strong>{formatCleanupBytes(summary.bytes)}</strong>
          </p>
          {preparation?.scopeSelection ? (
            <p className="library-cleanup-confirm-note">仅删除符合当前筛选的条目；非空文件夹及其中其他内容会保留。</p>
          ) : null}
          {(preparation?.mergedDuplicateCount ?? 0) > 0 ? (
            <p className="library-cleanup-confirm-note">已合并 {formatCleanupCount(preparation?.mergedDuplicateCount ?? 0)} 个指向同一磁盘文件的重复库记录。</p>
          ) : null}
          <ul className="library-cleanup-confirm-categories">
            {summary.byCategory.map((bucket) => (
              <li key={bucket.id}>
                <span>{cleanupCategoryLabel(bucket.id)}</span>
                <span>{formatCleanupCount(bucket.count)} 个 · {formatCleanupBytes(bucket.bytes)}</span>
              </li>
            ))}
          </ul>
          {summary.riskyCategories.length ? (
            <p className="library-cleanup-confirm-warning">
              选中集合包含 {summary.riskyCategories.map((id) => cleanupCategoryLabel(id)).join("、")}：
              这些是外挂字幕/库外视频/BD 特典，删了不可恢复，请再确认一次。
            </p>
          ) : null}
          {summary.samples.length ? (
            <div className="library-cleanup-confirm-samples">
              <span>抽样（前 {summary.samples.length} 个）：</span>
              <ul>
                {summary.samples.map((sample) => (
                  <li key={`${sample.rootId}|${sample.relativePath}`} title={sample.relativePath}>
                    {sample.relativePath}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {summary.blockedCount > 0 ? (
            <p className="library-cleanup-confirm-note">
              另有 {formatCleanupCount(summary.blockedCount)} 个选中的文件不可删除（属于正在下载的任务或清单已过期），已自动排除。
            </p>
          ) : null}
        </>
      ) : null}

      <div className="library-cleanup-confirm-actions">
        <button
          className="secondary-button"
          type="button"
          ref={cancelRef}
          disabled={isDeleting}
          onClick={onCancel}
        >
          取消
        </button>
        <button
          className="danger-button"
          type="button"
          disabled={isDeleting || isPreparing || !summary || summary.count === 0}
          onClick={onConfirm}
        >
          {isDeleting ? "正在删除…" : "永久删除"}
        </button>
      </div>
    </ModalDialog>
  );
}
