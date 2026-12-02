import { ChevronDown, FolderPlus, HardDrive, KeyRound, RefreshCw, Trash2 } from "lucide-react";

import type { PhotoAlbumLibraryRoot, PlayerMediaRootStatus } from "./playerTypes";
import { formatPhotoRootStatus } from "./playerUiState";

type PhotoRootStatusCardProps = {
  isLoading: boolean;
  roots: PhotoAlbumLibraryRoot[];
  statuses: PlayerMediaRootStatus[];
  isOpen: boolean;
  onAdd: () => void;
  onRefresh: () => void;
  onRemove: (root: PhotoAlbumLibraryRoot) => void;
  onReauthorize: (root: PhotoAlbumLibraryRoot) => void;
  onToggle: () => void;
  /** embedded：放进书架管理抽屉时只留内容，不再重复标题与折叠开关。 */
  variant?: "panel" | "embedded";
};

export function PhotoRootStatusCard({
  isLoading,
  roots,
  statuses,
  isOpen,
  onAdd,
  onRefresh,
  onRemove,
  onReauthorize,
  onToggle,
  variant = "panel",
}: PhotoRootStatusCardProps) {
  const readyCount = statuses.reduce((count, status) => count + (status.status === "ready" ? 1 : 0), 0);
  const statusByRootId = new Map(statuses.map((status) => [status.id, status]));
  const rootById = new Map(roots.map((root) => [root.id, root]));
  const libraryIds = Array.from(new Set([...statuses.map((status) => status.id), ...roots.map((root) => root.id)]));
  const libraryCount = libraryIds.length;

  const actions = (
    <div className="photo-root-actions">
      <button className="secondary-button" type="button" onClick={onAdd} disabled={isLoading}>
        <FolderPlus size={16} />
        新增媒体库
      </button>
      <button className="secondary-button" type="button" onClick={onRefresh} disabled={isLoading || !libraryCount}>
        <RefreshCw className={isLoading ? "spin-icon" : undefined} size={16} />
        {isLoading ? "扫描中" : "刷新全部"}
      </button>
    </div>
  );

  const libraryList = libraryCount ? (
    <div className={`media-library-list custom-scrollbar${libraryCount > 2 ? " media-library-list-scrollable" : ""}`}>
      {libraryIds.map((rootId) => {
        const root = rootById.get(rootId);
        const status = statusByRootId.get(rootId);
        const statusName = status?.status === "ready"
          ? "已连接"
          : status?.status === "needsAccess"
            ? "待授权"
            : status?.status === "error"
              ? "扫描失败"
              : "尚未扫描";
        return (
          <div className={`media-library-row photo-root-library-row is-${status?.status ?? "pending"}`} key={rootId}>
            <span className="photo-root-row-icon" aria-hidden="true"><HardDrive size={17} /></span>
            <div className="photo-root-row-copy">
              <div className="photo-root-row-heading">
                <strong>{root?.label ?? status?.label ?? "看图媒体库"}</strong>
                <span className="photo-root-row-status">{statusName}</span>
              </div>
              <div className="photo-root-row-meta">
                <span>{root?.basename ?? "本机目录"}</span>
                <span>{status ? formatPhotoRootStatus(status) : "等待首次扫描"}</span>
              </div>
              {status?.error ? <span className="photo-root-row-error">{status.error}</span> : null}
            </div>
            {root ? (
              <div className="photo-root-row-actions">
                <button className="secondary-button" type="button" onClick={() => onReauthorize(root)} disabled={isLoading}>
                  <KeyRound size={15} />
                  重新授权
                </button>
                <button className="secondary-button" type="button" onClick={() => onRemove(root)} disabled={isLoading}>
                  <Trash2 size={15} />
                  移除
                </button>
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  ) : (
    <div className="empty-list compact">尚未添加书架媒体库。挑一个本地文件夹，书架会把它扫成系列与话。</div>
  );

  if (variant === "embedded") {
    return (
      <section className="photo-root-status photo-utility-panel is-open is-embedded">
        <div className="photo-utility-popover" id="photo-root-panel">
          <div className="photo-utility-popover-header">{actions}</div>
          {libraryList}
        </div>
      </section>
    );
  }

  return (
    <section className={`photo-root-status photo-utility-panel${isOpen ? " is-open" : ""}`}>
      <button className="photo-utility-toggle" type="button" aria-expanded={isOpen} aria-controls="photo-root-panel" onClick={onToggle}>
        <span className="photo-utility-toggle-icon"><HardDrive size={16} /></span>
        <span className="photo-utility-toggle-copy"><strong>媒体库</strong><small>{isLoading ? "正在扫描" : `${readyCount} / ${libraryCount} 可用`}</small></span>
        <span className={`photo-utility-health${readyCount === libraryCount && libraryCount ? " is-ready" : ""}`}>{libraryCount ? (readyCount === libraryCount ? "全部在线" : `${libraryCount - readyCount} 项待处理`) : "未连接"}</span>
        <ChevronDown className="photo-utility-chevron" size={16} />
      </button>
      {isOpen ? (
        <div className="photo-utility-popover" id="photo-root-panel">
          <div className="photo-utility-popover-header">
            <div className="photo-root-popover-copy"><strong>书架媒体库</strong><span>管理目录授权与扫描状态</span></div>
            {actions}
          </div>
          {libraryList}
        </div>
      ) : null}
    </section>
  );
}
