import {
  cleanupCategoryLabel,
  formatCleanupBytes,
  formatCleanupCount,
  type CleanupCategorySummary,
  type CleanupRootSummary,
} from "./libraryCleanup";

type LibraryCleanupCategoryNavProps = {
  byCategory: CleanupCategorySummary[];
  byRoot: CleanupRootSummary[];
  category: string;
  /** 选中的媒体库（多选）：空数组 = 全部媒体库。 */
  rootIds: readonly string[];
  totalCount: number;
  totalBytes: number;
  suggestedCount: number;
  suggestedBytes: number;
  onCategoryChange: (category: string) => void;
  onToggleRoot: (rootId: string) => void;
};

export function LibraryCleanupCategoryNav({
  byCategory,
  byRoot,
  category,
  rootIds,
  totalCount,
  totalBytes,
  suggestedCount,
  suggestedBytes,
  onCategoryChange,
  onToggleRoot,
}: LibraryCleanupCategoryNavProps) {
  return (
    <aside className="library-cleanup-nav" aria-label="媒体库清理分类">
      <div className="library-cleanup-nav-group">
        <span className="library-cleanup-nav-title">分类</span>
        <button
          className={`library-cleanup-nav-item${category === "" ? " is-active" : ""}`}
          type="button"
          onClick={() => onCategoryChange("")}
        >
          <span className="library-cleanup-nav-label">全部</span>
          <span className="library-cleanup-nav-meta">{formatCleanupCount(totalCount)} · {formatCleanupBytes(totalBytes)}</span>
        </button>
        {byCategory.map((bucket) => (
          <button
            key={bucket.id}
            className={`library-cleanup-nav-item${category === bucket.id ? " is-active" : ""}`}
            type="button"
            title={bucket.note}
            onClick={() => onCategoryChange(bucket.id)}
          >
            <span className="library-cleanup-nav-label">{bucket.label}</span>
            <span className="library-cleanup-nav-meta">
              {formatCleanupCount(bucket.count)} · {formatCleanupBytes(bucket.bytes)}
            </span>
          </button>
        ))}
      </div>

      <div className="library-cleanup-nav-group">
        <span className="library-cleanup-nav-title">建议</span>
        <div className="library-cleanup-nav-note">
          低风险项 {formatCleanupCount(suggestedCount)} 个 · {formatCleanupBytes(suggestedBytes)}
          <small>包含扫描确认的空文件夹与明确素材目录里的素材文件，不含预告/主题视频与通用临时后缀</small>
        </div>
      </div>

      {byRoot.length > 1 ? (
        <div className="library-cleanup-nav-group">
          <span className="library-cleanup-nav-title">媒体库（可多选）</span>
          <button
            className={`library-cleanup-nav-item${rootIds.length === 0 ? " is-active" : ""}`}
            type="button"
            aria-pressed={rootIds.length === 0}
            onClick={() => onToggleRoot("")}
          >
            <span className="library-cleanup-nav-label">全部媒体库</span>
          </button>
          {byRoot.map((bucket) => {
            const isSelected = rootIds.includes(bucket.rootId);
            return (
              <button
                key={bucket.rootId}
                className={`library-cleanup-nav-item library-cleanup-nav-root${isSelected ? " is-active" : ""}`}
                type="button"
                aria-pressed={isSelected}
                disabled={!bucket.hasLocalPath}
                title={bucket.hasLocalPath
                  ? `${bucket.serverPath || bucket.label}\n${isSelected ? "再点一次取消选择这个媒体库" : "点一下把这个媒体库加入筛选（可多选）"}`
                  : "这个媒体库没有配置本机路径，服务端读不到它的文件"}
                onClick={() => onToggleRoot(bucket.rootId)}
              >
                <span className="library-cleanup-nav-root-summary">
                  <span className="library-cleanup-nav-label">{bucket.label}</span>
                  <span className="library-cleanup-nav-meta">
                    {formatCleanupCount(bucket.count)} · {formatCleanupBytes(bucket.bytes)}
                  </span>
                </span>
                <span className="library-cleanup-nav-root-path">
                  {bucket.serverPath || "未配置本机路径"}
                </span>
              </button>
            );
          })}
        </div>
      ) : null}

      <div className="library-cleanup-nav-note library-cleanup-nav-note-muted">
        本页处理媒体库中的空文件夹和「库看不见」的文件；库内影片请走播放器的「删除影片」，应用自己生成的缩略图/分片请在「本地缓存」里清理。
      </div>
    </aside>
  );
}

export { cleanupCategoryLabel };
