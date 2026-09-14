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
  previewKey: string | null;
  /** 行的勾选状态由选择判定器统一决定：显式选择、条件覆盖、追加进来的条目都算选中。 */
  isItemSelected: (item: CleanupItem) => boolean;
  onPageInputChange: (value: string) => void;
  onCommitPageInput: () => void;
  onPageSizeChange: (pageSize: number) => void;
  onRequestPage: (page: number) => void;
  onToggleItem: (item: CleanupItem, selected: boolean) => void;
  onPreview: (item: CleanupItem) => void;
  onZoomPreview: (item: CleanupItem) => void;
  onCopyPath: (item: CleanupItem) => void;
  onRevealInFolder: (item: CleanupItem) => void;
};

function itemKey(item: { rootId: string; relativePath: string }) {
  return `${item.rootId}|${item.relativePath}`;
}

/**
 * 点在「勾选框」或右侧动作区上时，整行不再插手：那两块各有各的处理，
 * 否则一次点击会被切两次（勾了又取消），按钮也会顺带改掉选择。
 */
function isRowControlTarget(target: EventTarget | null): boolean {
  return target instanceof Element && Boolean(target.closest(".library-cleanup-row-check, .library-cleanup-row-actions"));
}

/** 整行可点之后必须说清点了会怎样，尤其是"双击预览"这种不写在界面上的手势。 */
function rowActionHint(item: CleanupItem): string {
  if (!item.selectable) return "这个条目不可勾选";
  return item.previewable ? "单击勾选并预览，双击放大预览" : "单击勾选并查看详情";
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
  previewKey,
  isItemSelected,
  onPageInputChange,
  onCommitPageInput,
  onPageSizeChange,
  onRequestPage,
  onToggleItem,
  onPreview,
  onZoomPreview,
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
          const selected = isItemSelected(item);
          // 悬浮提示给的是磁盘完整路径：用户拿到它就能在文件管理器里定位这个文件。
          const absolutePath = joinCleanupAbsolutePath(rootServerPaths.get(item.rootId), item.relativePath);
          const hint = rowActionHint(item);
          return (
            <div
              key={key}
              className={`library-cleanup-row${selected ? " is-selected" : ""}${previewKey === key ? " is-previewing" : ""}${item.selectable ? " is-selectable" : ""}`}
              role="row"
              title={`${absolutePath || item.relativePath}\n${hint}`}
              // 整行本身就是勾选入口：不用瞄准 14px 的复选框；勾选框与右侧动作区各管各的。
              onClick={(event) => {
                if (isRowControlTarget(event.target)) return;
                // 双击的第二次 click 不再反向切换选择；第一次 click 已完成单击语义。
                if (item.selectable && event.detail === 1) onToggleItem(item, !selected);
                onPreview(item);
              }}
              // 双击直接打开现有的放大预览。
              onDoubleClick={(event) => {
                if (!item.previewable || isRowControlTarget(event.target)) return;
                onZoomPreview(item);
              }}
              // 键盘等价入口：焦点落在勾选框上时回车打开放大预览。
              onKeyDown={(event) => {
                if (event.key !== "Enter" || !item.previewable || !(event.target instanceof HTMLInputElement)) return;
                event.preventDefault();
                onZoomPreview(item);
              }}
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
                <span className="library-cleanup-row-path" title={`${absolutePath || item.relativePath}\n${hint}`}>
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
