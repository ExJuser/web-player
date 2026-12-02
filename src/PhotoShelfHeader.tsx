import { SlidersHorizontal } from "lucide-react";

/**
 * 书架页头：标题 + 全量计数 + 管理入口。
 *
 * 计数口径固定读**全量**书架（不受筛选影响）：这里的三个数字是「我到底有多少书」，
 * 筛选后的数量由筛选轨的 chip 自己显示。
 */

export type PhotoShelfHeaderCounts = {
  books: number;
  chapters: number;
  images: number;
};

type PhotoShelfHeaderProps = {
  counts: PhotoShelfHeaderCounts;
  message: string;
  onOpenManage: () => void;
};

const countFormatter = new Intl.NumberFormat("zh-CN");

export function PhotoShelfHeader({ counts, message, onOpenManage }: PhotoShelfHeaderProps) {
  return (
    <header className="photo-shelf-header">
      <div className="photo-shelf-header-copy">
        <span className="photo-shelf-kicker">LIBRARY</span>
        <h1 className="photo-shelf-title">书架</h1>
        <p className="photo-shelf-counts">
          <span>{countFormatter.format(counts.books)} 部</span>
          <span className="photo-shelf-count-divider" aria-hidden="true">·</span>
          <span>{countFormatter.format(counts.chapters)} 话</span>
          <span className="photo-shelf-count-divider" aria-hidden="true">·</span>
          <span>{countFormatter.format(counts.images)} 张</span>
        </p>
      </div>
      <div className="photo-shelf-header-actions">
        <p className="photo-shelf-message" role="status" aria-live="polite">
          {message}
        </p>
        <button
          className="secondary-button photo-shelf-manage-button"
          type="button"
          aria-haspopup="dialog"
          onClick={onOpenManage}
        >
          <SlidersHorizontal size={16} aria-hidden="true" />
          管理
        </button>
      </div>
    </header>
  );
}
