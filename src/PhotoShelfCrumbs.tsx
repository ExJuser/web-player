import { ChevronRight, Play } from "lucide-react";

/**
 * 系列层顶部的两层结构：面包屑（书架 / 系列名）+ 系列摘要条。
 *
 * 章节层是阅读器，本轮不动阅读器，所以面包屑最深只到系列。
 */

type PhotoShelfCrumbsProps = {
  seriesTitle: string;
  chapterCount: number;
  readChapterCount: number;
  imageCount: number;
  continueLabel: string;
  onBackToShelf: () => void;
  onContinue: () => void;
};

const numberFormatter = new Intl.NumberFormat("zh-CN");

export function PhotoShelfCrumbs({
  seriesTitle,
  chapterCount,
  readChapterCount,
  imageCount,
  continueLabel,
  onBackToShelf,
  onContinue,
}: PhotoShelfCrumbsProps) {
  return (
    <div className="photo-series-layer">
      <nav className="photo-shelf-crumbs" aria-label="当前位置">
        <button className="photo-shelf-crumb" type="button" onClick={onBackToShelf}>
          书架
        </button>
        <ChevronRight className="photo-shelf-crumb-separator" size={14} aria-hidden="true" />
        <span className="photo-shelf-crumb-current" aria-current="page">
          {seriesTitle}
        </span>
      </nav>
      <div className="photo-series-summary">
        <div className="photo-series-summary-copy">
          <h2>{seriesTitle}</h2>
          <p>
            {chapterCount} 话 · 已读 {readChapterCount} 话 · {numberFormatter.format(imageCount)} 张
          </p>
        </div>
        <button className="primary-button" type="button" onClick={onContinue}>
          <Play size={15} aria-hidden="true" />
          {continueLabel}
        </button>
      </div>
    </div>
  );
}
