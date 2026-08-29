import { ChevronLeft, ChevronRight } from "lucide-react";

type VideoSearchPaginationProps = {
  page: number;
  pageCount: number;
  startLabel: number;
  endLabel: number;
  total: number;
  onRequestPage: (page: number) => void;
};

export function VideoSearchPagination({
  page,
  pageCount,
  startLabel,
  endLabel,
  total,
  onRequestPage,
}: VideoSearchPaginationProps) {
  if (!total) return null;

  return (
    <nav className="video-search-pagination" aria-label="影片搜索分页">
      {pageCount > 1 ? (
        <button type="button" onClick={() => onRequestPage(page - 1)} disabled={page <= 1} aria-label="上一页" title="上一页">
          <ChevronLeft size={15} />
        </button>
      ) : null}
      <span>{startLabel}-{endLabel} / {total}{pageCount > 1 ? <small> · 第 {page}/{pageCount} 页</small> : null}</span>
      {pageCount > 1 ? (
        <button type="button" onClick={() => onRequestPage(page + 1)} disabled={page >= pageCount} aria-label="下一页" title="下一页">
          <ChevronRight size={15} />
        </button>
      ) : null}
    </nav>
  );
}
