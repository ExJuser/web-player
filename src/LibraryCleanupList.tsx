import { FileQuestion, Folder } from "lucide-react";

import { LibraryCleanupInfiniteLoader } from "./LibraryCleanupInfiniteLoader";
import {
  canRevealCleanupItem,
  cleanupCategoryLabel,
  cleanupRevealDisabledReason,
  formatCleanupBytes,
  formatCleanupTimestamp,
  joinCleanupAbsolutePath,
  type CleanupItem,
} from "./libraryCleanup";
import type { CleanupRootSummary } from "./libraryCleanup";
import { useCleanupVirtualRows } from "./useCleanupVirtualRows";

type LibraryCleanupListProps = {
  items: CleanupItem[];
  byRoot: CleanupRootSummary[];
  /** 清单还在路上：空列表这时显示"正在加载"，不能报"当前筛选条件下没有库外文件"。 */
  isLoading: boolean;
  isLoadingMore: boolean;
  loadMoreError: string | null;
  hasMore: boolean;
  resetKey: string;
  total: number;
  previewKey: string | null;
  /** 行的勾选状态由选择判定器统一决定：显式选择、条件覆盖、追加进来的条目都算选中。 */
  isItemSelected: (item: CleanupItem) => boolean;
  onLoadMore: () => void;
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

/** 整行可点之后必须说清预览与左侧选择带的职责。 */
function rowActionHint(item: CleanupItem): string {
  const previewHint = item.previewable ? "单击预览，双击放大预览" : "单击查看详情";
  return item.selectable ? `${previewHint}；点左侧勾选` : `${previewHint}；该条目不可勾选`;
}

export function LibraryCleanupList({
  items,
  byRoot,
  isLoading,
  isLoadingMore,
  loadMoreError,
  hasMore,
  resetKey,
  total,
  previewKey,
  isItemSelected,
  onLoadMore,
  onToggleItem,
  onPreview,
  onZoomPreview,
  onCopyPath,
  onRevealInFolder,
}: LibraryCleanupListProps) {
  const rootLabels = new Map(byRoot.map((root) => [root.rootId, root.label]));
  const rootServerPaths = new Map(byRoot.map((root) => [root.rootId, root.serverPath ?? ""]));
  const virtual = useCleanupVirtualRows({
    count: items.length,
    resetKey,
    hasMore,
    isLoadingMore,
    loadMoreError,
    onLoadMore,
  });

  if (!total) {
    return (
      <div className="library-cleanup-list">
        <div className="empty-list compact">
          {isLoading ? "正在加载清单…" : "当前筛选条件下没有待清理项。"}
        </div>
      </div>
    );
  }

  return (
    <div className="library-cleanup-list">
      <div ref={virtual.scrollRef} className="library-cleanup-rows is-list" role="table" aria-label="媒体库待清理项" onScroll={virtual.onScroll}>
        <div className="library-cleanup-virtual-spacer" style={{ height: virtual.paddingTop }} role="presentation" />
        {items.slice(virtual.start, virtual.end).map((item) => {
          const key = itemKey(item);
          const selected = isItemSelected(item);
          // 悬浮提示给的是磁盘完整路径：用户拿到它就能在文件管理器里定位这个文件。
          const absolutePath = joinCleanupAbsolutePath(rootServerPaths.get(item.rootId), item.relativePath);
          const hint = rowActionHint(item);
          return (
            <div
              key={key}
              className={`library-cleanup-row${selected ? " is-selected" : ""}${previewKey === key ? " is-previewing" : ""}`}
              role="row"
              title={`${absolutePath || item.relativePath}\n${hint}`}
              // 主内容区只负责预览；左侧整行高的选择带与右侧动作区各管各的。
              onClick={(event) => {
                if (isRowControlTarget(event.target)) return;
                // 双击的第二次 click 不重复刷新右侧预览。
                if (event.detail === 1) onPreview(item);
              }}
              // 双击直接打开现有的放大预览。
              onDoubleClick={(event) => {
                if (!item.previewable || isRowControlTarget(event.target)) return;
                onZoomPreview(item);
              }}
            >
              <label className="library-cleanup-row-check" title={item.blockedReason ?? `选择 ${item.name}`}>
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
                <span className="library-cleanup-row-name" title={item.relativePath}>
                  {item.entryKind === "directory" ? <Folder size={14} aria-hidden="true" /> : null}
                  {item.name}
                </span>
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
              <span className="library-cleanup-row-size">{item.entryKind === "directory" ? "空文件夹" : formatCleanupBytes(item.size)}</span>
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
        <div className="library-cleanup-virtual-spacer" style={{ height: virtual.paddingBottom }} role="presentation" />
        <LibraryCleanupInfiniteLoader
          loaded={items.length}
          total={total}
          hasMore={hasMore}
          isLoading={isLoadingMore}
          error={loadMoreError}
          onLoadMore={onLoadMore}
        />
      </div>
    </div>
  );
}
