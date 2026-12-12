import { ChevronLeft, ChevronRight } from "lucide-react";
import { useCallback, useLayoutEffect, useState } from "react";

import { paginateHomeShelfItems } from "./homeShelfPagination";

type UseHomeShelfPaginationOptions<T> = {
  items: readonly T[];
  getColumns: (containerWidth: number) => number;
  resetKey?: string | number;
};

/**
 * 管理首页单行陈列区的容器宽度侦测与单行切片分页，
 * 避免依赖横向滚动条浏览溢出卡片。
 */
export function useHomeShelfPagination<T>({
  items,
  getColumns,
  resetKey,
}: UseHomeShelfPaginationOptions<T>) {
  const [containerElement, setContainerElement] = useState<HTMLElement | null>(null);
  const [containerWidth, setContainerWidth] = useState(0);
  const [pageState, setPageState] = useState<{ resetKey: string | number | undefined; page: number }>({
    resetKey,
    page: 0,
  });

  const containerRef = useCallback((node: HTMLElement | null) => {
    setContainerElement(node);
  }, []);

  useLayoutEffect(() => {
    if (!containerElement) return;
    const updateWidth = () => {
      const nextWidth = Math.round(containerElement.getBoundingClientRect().width || containerElement.clientWidth);
      setContainerWidth((prev) => (prev === nextWidth ? prev : nextWidth));
    };
    updateWidth();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(updateWidth);
    observer.observe(containerElement);
    return () => observer.disconnect();
  }, [containerElement]);

  const columns = getColumns(containerWidth);
  const requestedPage = pageState.resetKey === resetKey ? pageState.page : 0;
  const pagination = paginateHomeShelfItems(items, columns, requestedPage);

  const goPrev = useCallback(() => {
    setPageState({
      resetKey,
      page: Math.max(0, pagination.page - 1),
    });
  }, [pagination.page, resetKey]);

  const goNext = useCallback(() => {
    setPageState({
      resetKey,
      page: Math.min(pagination.totalPages - 1, pagination.page + 1),
    });
  }, [pagination.page, pagination.totalPages, resetKey]);

  return {
    containerRef,
    columns,
    ...pagination,
    goPrev,
    goNext,
  };
}

type HomeShelfPagerProps = {
  page: number;
  totalPages: number;
  hasPrev: boolean;
  hasNext: boolean;
  label: string;
  onPrev: () => void;
  onNext: () => void;
};

/** 首页陈列区标题栏翻页器：用紧凑的上下页按钮替代横向滚动条。 */
export function HomeShelfPager({
  page,
  totalPages,
  hasPrev,
  hasNext,
  label,
  onPrev,
  onNext,
}: HomeShelfPagerProps) {
  if (totalPages <= 1) return null;

  return (
    <div className="home-shelf-pager" role="group" aria-label={label}>
      <button
        type="button"
        className="home-shelf-pager-button"
        onClick={onPrev}
        disabled={!hasPrev}
        aria-label="上一页"
        title="上一页"
      >
        <ChevronLeft size={14} aria-hidden="true" />
      </button>
      <span className="home-shelf-pager-indicator" aria-live="polite">
        {page + 1} / {totalPages}
      </span>
      <button
        type="button"
        className="home-shelf-pager-button"
        onClick={onNext}
        disabled={!hasNext}
        aria-label="下一页"
        title="下一页"
      >
        <ChevronRight size={14} aria-hidden="true" />
      </button>
    </div>
  );
}
