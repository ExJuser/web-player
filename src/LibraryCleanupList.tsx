import { FileQuestion } from "lucide-react";

import { PlaylistPagination } from "./PlaylistPagination";
import {
  canRevealCleanupItem,
  cleanupCategoryLabel,
  cleanupRevealDisabledReason,
  formatCleanupBytes,
  formatCleanupCount,
  formatCleanupTimestamp,
  joinCleanupAbsolutePath,
  type CleanupItem,
} from "./libraryCleanup";
import type { CleanupRootSummary } from "./libraryCleanup";

type LibraryCleanupListProps = {
  items: CleanupItem[];
  byRoot: CleanupRootSummary[];
  /** 清单还在路上：空列表这时显示"正在加载"，不能报"当前筛选条件下没有库外文件"。 */
  isLoading: boolean;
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
  onRevealInFolder: (item: CleanupItem) => void;
};

function itemKey(item: { rootId: string; relativePath: string }) {
  return `${item.rootId}|${item.relativePath}`;
}

export function LibraryCleanupList({
  items,
  byRoot,
  isLoading,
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
  onRevealInFolder,
}: LibraryCleanupListProps) {
  const rootLabels = new Map(byRoot.map((root) => [root.rootId, root.label]));
  const rootServerPaths = new Map(byRoot.map((root) => [root.rootId, root.serverPath ?? ""]));

  if (!total) {
    return (
      <div className="library-cleanup-list">
        <div className="empty-list compact">
          {isLoading ? "正在加载清单…" : "当前筛选条件下没有库外文件。"}
        </div>
      </div>
    );
  }

  return (
    <div className="library-cleanup-list">
      <div className="library-cleanup-rows" role="table" aria-label="库外文件清单">
        {items.map((item) => {
          const key = itemKey(item);
          const selected = isItemSelected(item) || selectedKeys.has(key);
          // 悬浮提示给的是磁盘完整路径：用户拿到它就能在文件管理器里定位这个文件。
          const absolutePath = joinCleanupAbsolutePath(rootServerPaths.get(item.rootId), item.relativePath);
          return (
            <div
              key={key}
              className={`library-cleanup-row${selected ? " is-selected" : ""}${previewKey === key ? " is-previewing" : ""}${item.previewable ? " is-previewable" : ""}`}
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
              {/* 整行本身就是预览入口：铺满整行的透明按钮（键盘也能回车预览），
                  不再单占一列图标按钮。勾选框与「复制路径」压在它上面，点击仍然各归各位。 */}
              {item.previewable ? (
                <button
                  className="library-cleanup-row-preview"
                  type="button"
                  title={`${absolutePath || item.relativePath}\n点击预览`}
                  aria-label={`预览 ${item.relativePath}`}
                  onClick={() => onPreview(item)}
                />
              ) : null}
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
                {/* 「打开所在文件夹」是行内主入口：复制路径的下一步本来就是"去文件管理器定位"，
                    所以直接把它做成一键。没有本机路径的媒体库按钮灰掉并说明原因，
                    旁边仍留「复制路径」兜底（远程/无本机路径时它才是唯一可用的动作）。 */}
                <button
                  className="text-button library-cleanup-reveal-button"
                  type="button"
                  disabled={!canRevealCleanupItem(byRoot, item)}
                  title={cleanupRevealDisabledReason(byRoot, item) ?? `在文件管理器中打开所在文件夹：${absolutePath || item.relativePath}`}
                  onClick={() => onRevealInFolder(item)}
                >
                  打开
                </button>
                <button
                  className="text-button library-cleanup-copy-button"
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
