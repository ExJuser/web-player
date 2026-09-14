import { useEffect, useRef } from "react";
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
  const sentinelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const sentinel = sentinelRef.current;
    const scrollRoot = sentinel?.parentElement;
    if (!sentinel || !scrollRoot || !hasMore || isLoading || error) return undefined;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) onLoadMore();
    }, { root: scrollRoot, rootMargin: "0px 0px 240px", threshold: 0 });
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [error, hasMore, isLoading, onLoadMore]);

  return (
    <div ref={sentinelRef} className="library-cleanup-infinite-loader" aria-live="polite">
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
