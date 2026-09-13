import { Eye, FileQuestion, Images, Play } from "lucide-react";

import { PlaylistPagination } from "./PlaylistPagination";
import {
  cleanupCategoryLabel,
  formatCleanupBytes,
  formatCleanupCount,
  formatCleanupTimestamp,
  type CleanupItem,
} from "./libraryCleanup";
import type { CleanupRootSummary } from "./libraryCleanup";
import { getCleanupPreviewKind } from "./libraryCleanupCore.mjs";

type LibraryCleanupListProps = {
  items: CleanupItem[];
  byRoot: CleanupRootSummary[];
  pagination: { page: number; pageCount: number; start: number; end: number };
  pageSize: number;
  pageSizeOptions: Array<{ value: number; label: string }>;
  pageInput: string;
  total: number;
  selectedKeys: Set<string>;
  previewKey: string | null;
  isItemSelected: (item: CleanupItem) => boolean;
  onPageInputChange: (value: string) => void;
  onCommitPageInput: () => void;
  onPageSizeChange: (pageSize: number) => void;
  onRequestPage: (page: number) => void;
  onToggleItem: (item: CleanupItem, selected: boolean) => void;
  onPreview: (item: CleanupItem) => void;
  onCopyPath: (item: CleanupItem) => void;
};

function itemKey(item: { rootId: string; relativePath: string }) {
  return `${item.rootId}|${item.relativePath}`;
}

export function LibraryCleanupList({
  items,
  byRoot,
  pagination,
  pageSize,
  pageSizeOptions,
  pageInput,
  total,
  selectedKeys,
  previewKey,
  isItemSelected,
  onPageInputChange,
  onCommitPageInput,
  onPageSizeChange,
  onRequestPage,
  onToggleItem,
  onPreview,
  onCopyPath,
}: LibraryCleanupListProps) {
  const rootLabels = new Map(byRoot.map((root) => [root.rootId, root.label]));

  if (!total) {
    return (
      <div className="library-cleanup-list">
        <div className="empty-list compact">当前筛选条件下没有库外文件。</div>
      </div>
    );
  }

  return (
    <div className="library-cleanup-list">
      <div className="library-cleanup-rows" role="table" aria-label="库外文件清单">
        {items.map((item) => {
          const key = itemKey(item);
          const selected = isItemSelected(item) || selectedKeys.has(key);
          const previewKind = getCleanupPreviewKind({ name: item.name });
          return (
            <div
              key={key}
              className={`library-cleanup-row${selected ? " is-selected" : ""}${previewKey === key ? " is-previewing" : ""}`}
              role="row"
            >
              <label className="library-cleanup-row-check">
                <input
                  type="checkbox"
                  checked={selected}
                  disabled={!item.selectable}
                  title={item.blockedReason ?? undefined}
                  onChange={(event) => onToggleItem(item, event.target.checked)}
                  aria-label={`选择 ${item.relativePath}`}
                />
              </label>
              <div className="library-cleanup-row-main">
                <span className="library-cleanup-row-name" title={item.relativePath}>{item.name}</span>
                <span className="library-cleanup-row-path" title={item.relativePath}>
                  {rootLabels.get(item.rootId) ?? item.rootId} / {item.relativePath}
                </span>
                {item.blockedReason ? (
                  <span className="library-cleanup-row-blocked">
                    <FileQuestion size={12} aria-hidden="true" />
                    {item.blockedReason}
                  </span>
                ) : null}
              </div>
              <span className={`library-cleanup-badge library-cleanup-badge-${item.category}`}>
                {cleanupCategoryLabel(item.category)}
              </span>
              <span className="library-cleanup-row-size">{formatCleanupBytes(item.size)}</span>
              <span className="library-cleanup-row-mtime">{formatCleanupTimestamp(item.lastModified)}</span>
              <span className="library-cleanup-row-actions">
                {item.previewable ? (
                  <button
                    className="icon-button library-cleanup-preview-button"
                    type="button"
                    title="就地预览"
                    aria-label={`预览 ${item.name}`}
                    onClick={() => onPreview(item)}
                  >
                    {previewKey === key ? <Eye size={16} /> : previewKind === "image" ? <Images size={16} /> : <Play size={16} />}
                  </button>
                ) : null}
                <button
                  className="link-button library-cleanup-copy-button"
                  type="button"
                  onClick={() => onCopyPath(item)}
                >
                  复制路径
                </button>
              </span>
            </div>
          );
        })}
      </div>

      <PlaylistPagination
        endLabel={pagination.end}
        page={pagination.page}
        pageCount={pagination.pageCount}
        pageInput={pageInput}
        pageSize={pageSize}
        pageSizeOptions={pageSizeOptions}
        startLabel={pagination.start}
        total={total}
        onCommitPageInput={onCommitPageInput}
        onPageInputChange={onPageInputChange}
        onPageSizeChange={onPageSizeChange}
        onRequestPage={onRequestPage}
      />

      <div className="library-cleanup-list-footer">
        共 {formatCleanupCount(total)} 个库外文件
      </div>
    </div>
  );
}
