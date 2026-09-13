import {
  cleanupCategoryLabel,
  formatCleanupBytes,
  formatCleanupCount,
  type CleanupCategorySummary,
  type CleanupRootSummary,
} from "./libraryCleanup";
import { ControlSelect } from "./ControlSelect";

type LibraryCleanupCategoryNavProps = {
  byCategory: CleanupCategorySummary[];
  byRoot: CleanupRootSummary[];
  category: string;
  rootId: string;
  sort: string;
  sortOptions: Array<{ value: string; label: string }>;
  totalCount: number;
  totalBytes: number;
  suggestedCount: number;
  suggestedBytes: number;
  onCategoryChange: (category: string) => void;
  onRootChange: (rootId: string) => void;
  onSortChange: (sort: string) => void;
};

export function LibraryCleanupCategoryNav({
  byCategory,
  byRoot,
  category,
  rootId,
  sort,
  sortOptions,
  totalCount,
  totalBytes,
  suggestedCount,
  suggestedBytes,
  onCategoryChange,
  onRootChange,
  onSortChange,
}: LibraryCleanupCategoryNavProps) {
  return (
    <aside className="library-cleanup-nav" aria-label="库外文件分类">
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
          <small>只包含明确素材目录里的素材文件，不含预告/主题视频与通用临时后缀</small>
        </div>
      </div>

      {byRoot.length > 1 ? (
        <div className="library-cleanup-nav-group">
          <span className="library-cleanup-nav-title">媒体库</span>
          <button
            className={`library-cleanup-nav-item${rootId === "" ? " is-active" : ""}`}
            type="button"
            onClick={() => onRootChange("")}
          >
            <span className="library-cleanup-nav-label">全部媒体库</span>
          </button>
          {byRoot.map((bucket) => (
            <button
              key={bucket.rootId}
              className={`library-cleanup-nav-item${rootId === bucket.rootId ? " is-active" : ""}`}
              type="button"
              disabled={!bucket.hasLocalPath}
              title={bucket.hasLocalPath ? undefined : "这个媒体库没有配置本机路径，服务端读不到它的文件"}
              onClick={() => onRootChange(bucket.rootId)}
            >
              <span className="library-cleanup-nav-label">{bucket.label}</span>
              <span className="library-cleanup-nav-meta">
                {formatCleanupCount(bucket.count)} · {formatCleanupBytes(bucket.bytes)}
              </span>
            </button>
          ))}
        </div>
      ) : null}

      <div className="library-cleanup-nav-group">
        <span className="library-cleanup-nav-title">排序</span>
        <ControlSelect
          label="排序"
          ariaLabel="库外文件排序方式"
          value={sort}
          options={sortOptions}
          onChange={onSortChange}
          className="library-cleanup-sort-control"
        />
      </div>

      <div className="library-cleanup-nav-note library-cleanup-nav-note-muted">
        本页只处理媒体库目录里「库看不见」的文件；库内影片请走播放器的「删除影片」，应用自己生成的缩略图/分片请在「本地缓存」里清理。
      </div>
    </aside>
  );
}

export { cleanupCategoryLabel };
