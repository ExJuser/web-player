import { ChevronDown, Pencil, RefreshCw, Trash2 } from "lucide-react";

import type { LocalMediaRoot } from "./mediaRootScanCache";
import type { PlayerMediaRootStatus } from "./playerTypes";
import { formatMediaRootStatus, getMediaRootEditAction } from "./playerUiState";

type HomeMediaLibraryCardProps = {
  homeMediaModeLabel: string;
  isFloatingPanel: boolean;
  isOpen: boolean;
  isScanning: boolean;
  mediaRootCount: number;
  mediaRoots: LocalMediaRoot[];
  mediaRootStatuses: PlayerMediaRootStatus[];
  onEdit: (root: LocalMediaRoot) => void;
  onRefresh: () => void;
  onRemove: (root: LocalMediaRoot) => void;
  onToggle: () => void;
};

export function HomeMediaLibraryCard({
  homeMediaModeLabel,
  isFloatingPanel,
  isOpen,
  isScanning,
  mediaRootCount,
  mediaRoots,
  mediaRootStatuses,
  onEdit,
  onRefresh,
  onRemove,
  onToggle,
}: HomeMediaLibraryCardProps) {
  let readyRootCount = 0;
  const statusByRootId = new Map<string, PlayerMediaRootStatus>();
  mediaRootStatuses.forEach((status) => {
    statusByRootId.set(status.id, status);
    if (status.status === "ready") readyRootCount += 1;
  });

  return (
    <section
      className={`home-section media-library-card${isFloatingPanel ? " media-library-card-floating" : ""}`}
      aria-busy={isScanning}
    >
      <button
        className="media-library-toggle"
        type="button"
        aria-expanded={isOpen}
        aria-controls="home-media-library-panel"
        onClick={onToggle}
      >
        <span>{`${homeMediaModeLabel}媒体库`}</span>
        <span>{`${readyRootCount} / ${mediaRoots.length} 可用`}</span>
        <ChevronDown className="media-library-toggle-chevron" size={16} aria-hidden="true" />
      </button>
      <button
        className="secondary-button media-library-refresh-button"
        type="button"
        onClick={onRefresh}
        disabled={isScanning || !mediaRootCount}
        title={!mediaRootCount ? "还没有可扫描的媒体库" : "重新扫描全部媒体库"}
      >
        <RefreshCw size={16} className={isScanning ? "spin-icon" : undefined} />
        {isScanning ? "扫描中" : "刷新全部媒体库"}
      </button>
      {isOpen ? (
        <div id="home-media-library-panel" className="media-library-panel">
          {mediaRoots.length ? (
            <div className={`media-library-list${mediaRoots.length > 2 ? " media-library-list-scrollable" : ""}`}>
              {mediaRoots.map((root) => {
                const action = getMediaRootEditAction(root);
                const status = statusByRootId.get(root.id);
                return (
                  <div className="media-library-row" key={root.id}>
                    <strong>{root.label}</strong>
                    <code>{formatMediaRootStatus(status)}</code>
                    <code>{root.source === "browser" ? `浏览器目录：${root.path}` : `本机路径：${root.path}`}</code>
                    {root.source === "browser" ? (
                      <code title={root.localPath ? `本机路径：${root.localPath}` : undefined}>
                        {root.localPath ? `本机路径：${root.localPath}` : "本机路径：未配置"}
                      </code>
                    ) : null}
                    <div className="media-library-row-actions">
                      <button
                        className="secondary-button media-library-edit-button"
                        type="button"
                        disabled={isScanning || action.disabled}
                        onClick={() => onEdit(root)}
                      >
                        <Pencil size={16} />
                        {action.label}
                      </button>
                      {/* 选错目录或目录被删/改名后，这一行以前没有任何出口：只能手改 config/app.json。 */}
                      <button
                        className="secondary-button media-library-remove-button"
                        type="button"
                        disabled={isScanning}
                        title={isScanning ? "媒体库正在扫描，请稍后再移除" : "从配置里移除这个媒体库（不会删除磁盘文件）"}
                        onClick={() => onRemove(root)}
                      >
                        <Trash2 size={16} />
                        移除
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="empty-list compact">当前模式没有匹配的媒体库。</div>
          )}
        </div>
      ) : null}
    </section>
  );
}
