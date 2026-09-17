import { useEffect, useRef } from "react";
import { FileQuestion, Folder, HardDrive } from "lucide-react";

import { LibraryCleanupInfiniteLoader } from "./LibraryCleanupInfiniteLoader";
import { cleanupCategoryLabel, formatCleanupBytes, formatCleanupCount, formatCleanupTimestamp, type CleanupBrowseNode, type CleanupDirectoryNode, type CleanupItem } from "./libraryCleanup";
import type { CleanupLocation } from "./libraryCleanupLocation";
import { useCleanupVirtualRows } from "./useCleanupVirtualRows";

type Props = {
  nodes: CleanupBrowseNode[];
  isLoading: boolean;
  isLoadingMore: boolean;
  loadMoreError: string | null;
  hasMore: boolean;
  resetKey: string;
  total: number;
  previewKey: string | null;
  isItemSelected: (item: CleanupItem) => boolean;
  isDirectorySelected: (node: CleanupDirectoryNode) => boolean;
  isDirectoryIndeterminate: (node: CleanupDirectoryNode) => boolean;
  onNavigate: (location: CleanupLocation) => void;
  onToggleDirectory: (node: CleanupDirectoryNode, selected: boolean) => void;
  onToggleItem: (item: CleanupItem, selected: boolean) => void;
  onPreview: (item: CleanupItem) => void;
  onZoomPreview: (item: CleanupItem) => void;
  onRevealInFolder: (item: CleanupItem) => void;
  onLoadMore: () => void;
};

function DirectoryCheckbox({ checked, indeterminate, disabled, label, onChange }: {
  checked: boolean;
  indeterminate: boolean;
  disabled: boolean;
  label: string;
  onChange: (selected: boolean) => void;
}) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    if (inputRef.current) inputRef.current.indeterminate = indeterminate;
  }, [indeterminate]);
  return <input ref={inputRef} type="checkbox" checked={checked && !indeterminate} disabled={disabled} aria-checked={indeterminate ? "mixed" : checked} onChange={(event) => onChange(event.target.checked)} aria-label={label} />;
}

function isFileRowControlTarget(target: EventTarget | null): boolean {
  return target instanceof Element && Boolean(target.closest(".library-cleanup-row-check, .library-cleanup-row-actions"));
}

export function LibraryCleanupBrowser(props: Props) {
  const virtual = useCleanupVirtualRows({
    count: props.nodes.length,
    resetKey: props.resetKey,
    hasMore: props.hasMore,
    isLoadingMore: props.isLoadingMore,
    loadMoreError: props.loadMoreError,
    onLoadMore: props.onLoadMore,
  });
  if (!props.total) return <div className="library-cleanup-list"><div className="empty-list compact">{props.isLoading ? "正在加载目录…" : "当前位置没有匹配的待清理项。"}</div></div>;
  return (
    <div className="library-cleanup-list">
      <div ref={virtual.scrollRef} className="library-cleanup-rows is-browser" role="list" aria-label="媒体库待清理目录内容" onScroll={virtual.onScroll}>
        <div className="library-cleanup-virtual-spacer" style={{ height: virtual.paddingTop }} role="presentation" />
        {props.nodes.slice(virtual.start, virtual.end).map((node) => {
          if (node.kind === "root") return (
            <button key={node.rootId} type="button" className="library-cleanup-browser-row library-cleanup-root-row" title={node.serverPath || node.name} onClick={() => props.onNavigate({ kind: "directory", rootId: node.rootId, directory: "" })}>
              <HardDrive size={20} />
              <span className="library-cleanup-row-main"><strong>{node.name}</strong><small>{node.status === "unavailable" ? "缺少本机路径" : `${node.serverPath} · ${node.status === "unscanned" ? "尚未扫描" : `${formatCleanupCount(node.subtreeSummary.matchedCount)} 个待清理项`}`}</small></span>
              <span>{formatCleanupBytes(node.subtreeSummary.matchedBytes)}</span>
            </button>
          );
          if (node.kind === "directory") {
            const selected = props.isDirectorySelected(node);
            const indeterminate = props.isDirectoryIndeterminate(node);
            return (
              <div key={`${node.rootId}|${node.directory}`} className={`library-cleanup-browser-row${selected ? " is-selected" : ""}`} role="listitem">
                <label className="library-cleanup-row-check" title="选择此文件夹内符合筛选的文件（含子文件夹）">
                  <DirectoryCheckbox checked={selected} indeterminate={indeterminate} disabled={node.subtreeSummary.selectableCount === 0 || node.subtreeSummary.completeness !== "complete"} onChange={(next) => props.onToggleDirectory(node, next)} label={`选择 ${node.name}（含子文件夹）`} />
                </label>
                <button type="button" className="library-cleanup-folder-link" onClick={() => props.onNavigate({ kind: "directory", rootId: node.rootId, directory: node.directory })}>
                  <Folder size={20} />
                  <span className="library-cleanup-row-main"><strong>{node.name}</strong><small>含子文件夹 · {formatCleanupCount(node.subtreeSummary.matchedCount)} 个 · 可选 {formatCleanupCount(node.subtreeSummary.selectableCount)} 个{node.subtreeSummary.blockedCount ? ` · 阻止 ${node.subtreeSummary.blockedCount} 个` : ""}{node.issueCount ? ` · ${node.issueCount} 处读取问题` : ""}</small></span>
                </button>
                <span>{formatCleanupBytes(node.subtreeSummary.matchedBytes)}</span>
                <span>{formatCleanupTimestamp(node.latestModified)}</span>
              </div>
            );
          }
          const selected = props.isItemSelected(node);
          const key = `${node.rootId}|${node.relativePath}`;
          const previewHint = node.previewable ? "单击预览，双击放大预览" : "单击查看详情";
          const hint = node.selectable ? `${previewHint}；点左侧勾选` : `${previewHint}；该条目不可勾选`;
          return (
            <div
              key={key}
              className={`library-cleanup-browser-row is-file${selected ? " is-selected" : ""}${props.previewKey === key ? " is-previewing" : ""}`}
              role="listitem"
              title={`${node.relativePath}\n${hint}`}
              onClick={(event) => {
                if (isFileRowControlTarget(event.target)) return;
                if (event.detail === 1) props.onPreview(node);
              }}
              onDoubleClick={(event) => {
                if (isFileRowControlTarget(event.target)) return;
                if (node.entryKind === "directory") {
                  props.onRevealInFolder(node);
                  return;
                }
                if (!node.previewable) return;
                props.onZoomPreview(node);
              }}
            >
              <label className="library-cleanup-row-check" title={node.blockedReason ?? `选择 ${node.name}`}><input type="checkbox" checked={selected} disabled={!node.selectable} title={node.blockedReason ?? undefined} onChange={(event) => props.onToggleItem(node, event.target.checked)} aria-label={`选择 ${node.relativePath}`} /></label>
              <div className="library-cleanup-folder-link">
                {node.entryKind === "directory" ? <Folder size={18} /> : node.blockedReason ? <FileQuestion size={18} /> : null}
                <span className="library-cleanup-row-main"><strong>{node.name}</strong><small>{node.relativePath}</small></span>
              </div>
              <span className={`library-cleanup-badge library-cleanup-badge-${node.category}`}>{cleanupCategoryLabel(node.category)}</span>
              <span>{node.entryKind === "directory" ? "空文件夹" : formatCleanupBytes(node.size)}</span>
              <span>{formatCleanupTimestamp(node.lastModified)}</span>
              {node.entryKind === "directory" ? (
                <span className="library-cleanup-row-actions">
                  <button
                    className="text-button library-cleanup-reveal-button"
                    type="button"
                    title={`在文件管理器中打开空文件夹：${node.relativePath}`}
                    onClick={() => props.onRevealInFolder(node)}
                  >
                    打开
                  </button>
                </span>
              ) : null}
            </div>
          );
        })}
        <div className="library-cleanup-virtual-spacer" style={{ height: virtual.paddingBottom }} role="presentation" />
        <LibraryCleanupInfiniteLoader
          loaded={props.nodes.length}
          total={props.total}
          hasMore={props.hasMore}
          isLoading={props.isLoadingMore}
          error={props.loadMoreError}
          onLoadMore={props.onLoadMore}
        />
      </div>
    </div>
  );
}
