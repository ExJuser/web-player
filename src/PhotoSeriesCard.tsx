import { BookOpen, Clock3, Images, Layers, Play } from "lucide-react";

import type { PhotoSeriesShelfItem } from "./photoShelf";

type PhotoSeriesCardProps = {
  series: PhotoSeriesShelfItem;
  coverImageUrl: string;
  updatedLabel: string;
  onOpenSeries: (series: PhotoSeriesShelfItem) => void;
  onContinueReading: (series: PhotoSeriesShelfItem) => void;
};

/**
 * 系列卡：一张卡代表「一部作品」，点开才是章节列表。
 *
 * 复用 `.photo-album-card` 的整套样式与栅格宽度，只额外加系列专属的四个类，
 * 这样系列卡与单本卡混排时不会一高一低地错位。
 */
export function PhotoSeriesCard({
  series,
  coverImageUrl,
  updatedLabel,
  onOpenSeries,
  onContinueReading,
}: PhotoSeriesCardProps) {
  const chapterCount = series.chapters.length;
  const firstChapter = series.chapters[0] ?? null;
  const continueChapter = series.lastReadChapter ?? firstChapter;
  return (
    <article className="photo-album-card photo-series-card">
      <button
        className="photo-album-cover"
        type="button"
        onClick={() => onOpenSeries(series)}
        title={`${series.seriesTitle} · ${chapterCount} 话`}
      >
        {coverImageUrl ? <img src={coverImageUrl} alt="" loading="lazy" draggable={false} /> : null}
        <span className="photo-album-count"><Layers size={13} />{chapterCount} 话</span>
      </button>
      <div className="photo-album-copy">
        <div className="photo-album-title-row">
          <button type="button" onClick={() => onOpenSeries(series)} title={series.seriesTitle}>
            {series.seriesTitle}
          </button>
        </div>
        <p className="photo-series-meta" aria-label="系列信息">
          <span><BookOpen size={14} />{series.readChapterCount}/{chapterCount} 话已读</span>
          <span><Images size={14} />{series.imageCount} 张</span>
        </p>
        <p className="photo-album-path" title={series.updatedAt ? `最近更新 ${updatedLabel}` : undefined}>
          <Clock3 size={14} />
          <span>{series.lastReadLabel || `最近更新 ${updatedLabel}`}</span>
        </p>
        <div className="photo-album-footer">
          <div className="home-progress" aria-label={`系列进度：已读 ${series.readChapterCount}/${chapterCount} 话`}>
            <span style={{ width: `${chapterCount ? (series.readChapterCount / chapterCount) * 100 : 0}%` }} />
          </div>
          <div className="photo-album-actions">
            <button className="primary-button" type="button" onClick={() => onContinueReading(series)}>
              <Play size={16} />{series.lastReadChapter ? "继续读" : "开始读"}
            </button>
            <button className="secondary-button" type="button" onClick={() => onOpenSeries(series)}>
              <Layers size={16} />章节
            </button>
          </div>
          {continueChapter ? (
            <span className="photo-series-next-hint">下一话：{continueChapter.chapterTitle || continueChapter.title}</span>
          ) : null}
        </div>
      </div>
    </article>
  );
}
