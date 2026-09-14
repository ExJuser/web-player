import { useCallback, useEffect, useMemo, useRef, useState, type UIEventHandler } from "react";

type VirtualMetrics = {
  scrollTop: number;
  viewportHeight: number;
  rowStride: number;
};

const defaultRowStride = 64;
const virtualOverscan = 8;

export function useCleanupVirtualRows({
  count,
  resetKey,
  hasMore,
  isLoadingMore,
  loadMoreError,
  onLoadMore,
}: {
  count: number;
  resetKey: string;
  hasMore: boolean;
  isLoadingMore: boolean;
  loadMoreError: string | null;
  onLoadMore: () => void;
}) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const frameRef = useRef<number | null>(null);
  const [metrics, setMetrics] = useState<VirtualMetrics>({
    scrollTop: 0,
    viewportHeight: 0,
    rowStride: defaultRowStride,
  });

  const readMetrics = useCallback(() => {
    const element = scrollRef.current;
    if (!element) return;
    const configuredStride = Number.parseFloat(getComputedStyle(element).getPropertyValue("--cleanup-row-stride"));
    const rowStride = Number.isFinite(configuredStride) && configuredStride > 0 ? configuredStride : defaultRowStride;
    const next = {
      // 窗口范围按整行变化即可；不让平滑滚动的每个像素都触发一次 React 渲染。
      scrollTop: Math.floor(element.scrollTop / rowStride) * rowStride,
      viewportHeight: element.clientHeight,
      rowStride,
    };
    setMetrics((previous) => previous.scrollTop === next.scrollTop
      && previous.viewportHeight === next.viewportHeight
      && previous.rowStride === next.rowStride ? previous : next);
  }, []);

  const scheduleMetricsRead = useCallback(() => {
    if (frameRef.current !== null) return;
    frameRef.current = window.requestAnimationFrame(() => {
      frameRef.current = null;
      readMetrics();
    });
  }, [readMetrics]);

  useEffect(() => {
    const element = scrollRef.current;
    if (!element) return undefined;
    readMetrics();
    const observer = new ResizeObserver(scheduleMetricsRead);
    observer.observe(element);
    return () => observer.disconnect();
  }, [readMetrics, scheduleMetricsRead]);

  useEffect(() => () => {
    if (frameRef.current !== null) window.cancelAnimationFrame(frameRef.current);
  }, []);

  useEffect(() => {
    const element = scrollRef.current;
    if (element) element.scrollTop = 0;
    setMetrics((previous) => previous.scrollTop === 0 ? previous : { ...previous, scrollTop: 0 });
  }, [resetKey]);

  const range = useMemo(() => {
    const visibleStart = Math.floor(metrics.scrollTop / metrics.rowStride);
    const visibleEnd = Math.ceil((metrics.scrollTop + metrics.viewportHeight) / metrics.rowStride);
    const start = Math.max(0, Math.min(count, visibleStart - virtualOverscan));
    const end = Math.max(start, Math.min(count, visibleEnd + virtualOverscan));
    return {
      start,
      end,
      paddingTop: start * metrics.rowStride,
      paddingBottom: Math.max(0, (count - end) * metrics.rowStride),
    };
  }, [count, metrics]);

  useEffect(() => {
    if (range.end < count - virtualOverscan || !hasMore || isLoadingMore || loadMoreError) return;
    onLoadMore();
  }, [count, hasMore, isLoadingMore, loadMoreError, onLoadMore, range.end]);

  const onScroll = useCallback<UIEventHandler<HTMLDivElement>>(() => {
    scheduleMetricsRead();
  }, [scheduleMetricsRead]);

  return { scrollRef, onScroll, ...range };
}
