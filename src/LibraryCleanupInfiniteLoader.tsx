import { LoaderCircle } from "lucide-react";

import { formatCleanupCount } from "./libraryCleanup";

type Props = {
  loaded: number;
  total: number;
  hasMore: boolean;
  isLoading: boolean;
  error: string | null;
  onLoadMore: () => void;
};

export function LibraryCleanupInfiniteLoader({ loaded, total, hasMore, isLoading, error, onLoadMore }: Props) {
  return (
    <div className="library-cleanup-infinite-loader" aria-live="polite">
      {error ? (
        <>
          <span title={error}>继续加载失败：{error}</span>
          <button className="text-button" type="button" onClick={onLoadMore}>重试</button>
        </>
      ) : isLoading ? (
        <><LoaderCircle className="spin-icon" size={14} />正在加载更多…</>
      ) : hasMore ? (
        <>已加载 {formatCleanupCount(loaded)}/{formatCleanupCount(total)} · 向下滚动继续加载</>
      ) : (
        <>已加载全部 {formatCleanupCount(total)} 项</>
      )}
    </div>
  );
}
