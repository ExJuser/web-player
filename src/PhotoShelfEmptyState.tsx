import { FolderPlus, Inbox, KeyRound, SearchX, SlidersHorizontal, RefreshCw } from "lucide-react";

/**
 * 书架的五种空态。
 *
 * 以前是一句话「还没有可显示的图集」+ 一个按钮，把「没加库 / 库没授权 / 筛得太窄 / 搜不到」
 * 混成同一句。这里一种情况一套文案 + 可执行动作，别让人自己猜下一步点哪里。
 */

export type PhotoShelfEmptyKind = "loading" | "no-roots" | "no-books" | "no-access" | "search" | "filter";

type PhotoShelfEmptyStateProps = {
  kind: PhotoShelfEmptyKind;
  query: string;
  needsAccessCount: number;
  onAddRoot: () => void;
  onOpenManage: () => void;
  onRefresh: () => void;
  onClearSearch: () => void;
  onClearFilters: () => void;
  onShowReading: () => void;
};

export function PhotoShelfEmptyState({
  kind,
  query,
  needsAccessCount,
  onAddRoot,
  onOpenManage,
  onRefresh,
  onClearSearch,
  onClearFilters,
  onShowReading,
}: PhotoShelfEmptyStateProps) {
  if (kind === "loading") {
    return (
      <section className="photo-shelf-empty is-loading" aria-busy="true" aria-live="polite">
        <div className="photo-shelf-skeleton" aria-hidden="true">
          {Array.from({ length: 6 }, (_, index) => (
            <span className="photo-shelf-skeleton-card" key={index} />
          ))}
        </div>
        <p className="photo-shelf-empty-title">正在扫描书架</p>
        <p className="photo-shelf-empty-body">先在缓存里找，扫到的书会陆续出现。</p>
      </section>
    );
  }

  if (kind === "no-roots") {
    return (
      <section className="photo-shelf-empty">
        <span className="photo-shelf-empty-icon" aria-hidden="true">
          <FolderPlus size={26} />
        </span>
        <p className="photo-shelf-empty-title">书架还是空的</p>
        <p className="photo-shelf-empty-body">选一个放着漫画、图集或 CBZ 的本地文件夹，书架会自己把同系列的话聚在一起。</p>
        <div className="photo-shelf-empty-actions">
          <button className="primary-button" type="button" onClick={onAddRoot}>
            选择文件夹
          </button>
          <button className="secondary-button" type="button" onClick={onOpenManage}>
            打开管理
          </button>
        </div>
      </section>
    );
  }

  if (kind === "no-access") {
    return (
      <section className="photo-shelf-empty">
        <span className="photo-shelf-empty-icon" aria-hidden="true">
          <KeyRound size={26} />
        </span>
        <p className="photo-shelf-empty-title">{needsAccessCount} 个媒体库需要重新授权</p>
        <p className="photo-shelf-empty-body">浏览器收回了这些文件夹的读取权限，授权一次就能继续扫。</p>
        <div className="photo-shelf-empty-actions">
          <button className="primary-button" type="button" onClick={onOpenManage}>
            重新授权
          </button>
          <button className="secondary-button" type="button" onClick={onRefresh}>
            先刷新试试
          </button>
        </div>
      </section>
    );
  }

  if (kind === "no-books") {
    return (
      <section className="photo-shelf-empty">
        <span className="photo-shelf-empty-icon" aria-hidden="true">
          <Inbox size={26} />
        </span>
        <p className="photo-shelf-empty-title">这个库没找到书</p>
        <p className="photo-shelf-empty-body">文件夹里没有受支持的图片（jpg / png / webp / gif / avif / bmp），也没有 zip / cbz 压缩包。</p>
        <div className="photo-shelf-empty-actions">
          <button className="primary-button" type="button" onClick={onRefresh}>
            <RefreshCw size={15} aria-hidden="true" />
            重新扫描
          </button>
          <button className="secondary-button" type="button" onClick={onAddRoot}>
            换个文件夹
          </button>
        </div>
      </section>
    );
  }

  if (kind === "search") {
    return (
      <section className="photo-shelf-empty">
        <span className="photo-shelf-empty-icon" aria-hidden="true">
          <SearchX size={26} />
        </span>
        <p className="photo-shelf-empty-title">没有匹配「{query}」的书</p>
        <p className="photo-shelf-empty-body">搜索会看书名、话名、路径和标签；换个关键词或先看全部。</p>
        <div className="photo-shelf-empty-actions">
          <button className="primary-button" type="button" onClick={onClearSearch}>
            清除搜索
          </button>
          <button className="secondary-button" type="button" onClick={onClearFilters}>
            查看全部
          </button>
        </div>
      </section>
    );
  }

  return (
    <section className="photo-shelf-empty">
      <span className="photo-shelf-empty-icon" aria-hidden="true">
        <SlidersHorizontal size={26} />
      </span>
      <p className="photo-shelf-empty-title">当前筛选下没有书</p>
      <p className="photo-shelf-empty-body">筛选条件叠在一起了；放宽一条，或者直接去看还在读的书。</p>
      <div className="photo-shelf-empty-actions">
        <button className="primary-button" type="button" onClick={onClearFilters}>
          清除筛选
        </button>
        <button className="secondary-button" type="button" onClick={onShowReading}>
          看在读
        </button>
      </div>
    </section>
  );
}
