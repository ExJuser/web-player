import { useMemo, type CSSProperties } from "react";

import type { HomeVideoCard } from "./playerTypes";
import type { TagExplorerSelection } from "./tagExplorer";
import { useVideoThumbnail } from "./useVideoThumbnail";
import {
  buildWatchActivityHeatmap,
  type WatchActivityDayInsight,
  type WatchActivityMetric,
  type WatchActivityMonthGroup,
  type WatchActivityTagInsight,
} from "./watchActivityInsights";

function ActivityDaySlideThumbnail({ card, isActive, onThumbnailError }: {
  card: HomeVideoCard;
  isActive: boolean;
  onThumbnailError: (videoId: string) => void;
}) {
  const { url } = useVideoThumbnail(card.video.id);
  return (
    <span
      className={`watch-activity-day-slide ${isActive ? "active" : ""} ${url ? "has-image" : ""}`}
      key={card.video.id}
    >
      {url ? (
        <img
          src={url}
          alt=""
          draggable={false}
          onError={() => onThumbnailError(card.video.id)}
        />
      ) : null}
    </span>
  );
}

type WatchActivityDayProps = {
  day: WatchActivityDayInsight;
  metric: WatchActivityMetric;
  maxMetricValue: number;
  selectedDate?: string;
  carouselCards: HomeVideoCard[];
  carouselTick: number;
  getMetricValue: (day: WatchActivityDayInsight, metric: WatchActivityMetric) => number;
  formatDate: (date: string) => string;
  formatMetric: (value: number, metric: WatchActivityMetric) => string;
  onSelectDate: (date: string) => void;
  onThumbnailError: (videoId: string) => void;
};

function WatchActivityDay({
  day,
  metric,
  maxMetricValue,
  selectedDate,
  carouselCards,
  carouselTick,
  getMetricValue,
  formatDate,
  formatMetric,
  onSelectDate,
  onThumbnailError,
}: WatchActivityDayProps) {
  const metricValue = getMetricValue(day, metric);
  const share = maxMetricValue > 0 ? metricValue / maxMetricValue : 0;
  const level = metricValue > 0 ? Math.max(0.18, share) : 0;
  const isSelected = selectedDate === day.date;
  const carouselCount = carouselCards.length;
  const carouselActiveIndex = carouselCount ? (carouselTick + Number(day.date.slice(-2))) % carouselCount : 0;

  return (
    <button
      className={`watch-activity-day ${carouselCount ? "has-carousel" : ""} ${isSelected ? "active" : ""}`}
      type="button"
      onClick={() => onSelectDate(day.date)}
      style={{ "--activity-level": level } as CSSProperties}
      title={`${formatDate(day.date)}：${formatMetric(metricValue, metric)}`}
      aria-label={`${formatDate(day.date)}，${formatMetric(metricValue, metric)}`}
    >
      {carouselCount ? (
        <span className="watch-activity-day-carousel" aria-hidden="true">
          {carouselCards.map((card, index) => (
            <ActivityDaySlideThumbnail card={card} isActive={index === carouselActiveIndex} onThumbnailError={onThumbnailError} />
          ))}
        </span>
      ) : null}
      <span className="watch-activity-day-number">{Number(day.date.slice(-2))}</span>
    </button>
  );
}

type WatchActivityMonthProps = {
  month: WatchActivityMonthGroup;
  weekdayLabels: string[];
  metric: WatchActivityMetric;
  maxMetricValue: number;
  selectedDate?: string;
  carouselCardsByDate: Map<string, HomeVideoCard[]>;
  carouselTick: number;
  getMetricValue: (day: WatchActivityDayInsight, metric: WatchActivityMetric) => number;
  formatDate: (date: string) => string;
  formatMetric: (value: number, metric: WatchActivityMetric) => string;
  onSelectDate: (date: string) => void;
  onThumbnailError: (videoId: string) => void;
};

export function WatchActivityMonth({
  month,
  weekdayLabels,
  metric,
  maxMetricValue,
  selectedDate,
  carouselCardsByDate,
  carouselTick,
  getMetricValue,
  formatDate,
  formatMetric,
  onSelectDate,
  onThumbnailError,
}: WatchActivityMonthProps) {
  return (
    <section className="watch-activity-month" aria-label={`${month.label}观看分布`}>
      <div className="watch-activity-month-header">
        <strong>{month.label}</strong>
        <span>{month.activeDays} 个活跃日</span>
      </div>
      <div className="watch-activity-weekdays" aria-hidden="true">
        {weekdayLabels.map((label) => (
          <span key={`${month.key}-${label}`}>{label}</span>
        ))}
      </div>
      <div className="watch-activity-month-days" role="list">
        {Array.from({ length: month.leadingEmptyDays }).map((_, index) => (
          <span className="watch-activity-day-placeholder" key={`${month.key}-empty-${index}`} aria-hidden="true" />
        ))}
        {month.days.map((day) => (
          <WatchActivityDay
            carouselCards={carouselCardsByDate.get(day.date) ?? []}
            carouselTick={carouselTick}
            day={day}
            formatDate={formatDate}
            formatMetric={formatMetric}
            getMetricValue={getMetricValue}
            key={day.date}
            maxMetricValue={maxMetricValue}
            metric={metric}
            onSelectDate={onSelectDate}
            onThumbnailError={onThumbnailError}
            selectedDate={selectedDate}
          />
        ))}
      </div>
    </section>
  );
}

type WatchActivityTagButtonProps = {
  insight: WatchActivityTagInsight;
  index: number;
  metric: WatchActivityMetric;
  formatMetric: (value: number, metric: WatchActivityMetric) => string;
  onOpenTagPlaylist: (selection: TagExplorerSelection) => void;
};

export function WatchActivityTagButton({ insight, index, metric, formatMetric, onOpenTagPlaylist }: WatchActivityTagButtonProps) {
  const metricValue =
    metric === "plays"
      ? insight.playCount
      : metric === "completed"
        ? insight.completedCount
        : metric === "emission"
          ? insight.emissionCount
          : insight.watchedSeconds;

  return (
    <button
      className="watch-activity-tag"
      type="button"
      title={`用标签“${insight.tag}”生成片单`}
      aria-label={`用标签“${insight.tag}”生成片单，${formatMetric(metricValue, metric)}`}
      onClick={() => onOpenTagPlaylist({ included: [{ key: insight.key, label: insight.tag }], excluded: [] })}
    >
      <span>{index + 1}</span>
      <strong>{insight.tag}</strong>
      <small>{formatMetric(metricValue, metric)}</small>
    </button>
  );
}

type WatchActivityYearHeatmapProps = {
  days: WatchActivityDayInsight[];
  metric: WatchActivityMetric;
  maxMetricValue: number;
  selectedDate?: string;
  getMetricValue: (day: WatchActivityDayInsight, metric: WatchActivityMetric) => number;
  formatDate: (date: string) => string;
  formatMetric: (value: number, metric: WatchActivityMetric) => string;
  onSelectDate: (date: string) => void;
};

/**
 * 365 天视图：52/53 列 × 7 行的年度热力图。
 *
 * 不渲染每天的缩略图轮播——一年 365 天最多会有 1,800 多张缩略图组件，
 * 既慢又吵。这里只保留日期格与指标强度，当天的影片仍在右侧详情里看。
 */
export function WatchActivityYearHeatmap({
  days,
  metric,
  maxMetricValue,
  selectedDate,
  getMetricValue,
  formatDate,
  formatMetric,
  onSelectDate,
}: WatchActivityYearHeatmapProps) {
  const heatmap = useMemo(() => buildWatchActivityHeatmap(days), [days]);
  const weekdayLabels = ["一", "", "三", "", "五", "", "日"];

  if (!heatmap.weeks.length) {
    return <div className="empty-list compact">最近一年还没有观看记录。</div>;
  }

  return (
    <div className="watch-activity-heatmap">
      <div className="watch-activity-heatmap-scroll">
        <div className="watch-activity-heatmap-inner">
          <div
            className="watch-activity-heatmap-months"
            style={{ gridTemplateColumns: `repeat(${heatmap.weeks.length}, minmax(0, 1fr))` }}
            aria-hidden="true"
          >
            {heatmap.monthLabels.map((label) => (
              <span key={label.key} style={{ gridColumnStart: label.weekIndex + 1 }}>{label.label}</span>
            ))}
          </div>
          <div className="watch-activity-heatmap-body">
            <div className="watch-activity-heatmap-weekdays" aria-hidden="true">
              {weekdayLabels.map((label, index) => (
                <span className="watch-activity-heatmap-weekday" key={`${index}-${label}`}>{label}</span>
              ))}
            </div>
            <div
              className="watch-activity-heatmap-weeks"
              role="group"
              aria-label="最近一年观看分布"
              style={{
                gridTemplateColumns: `repeat(${heatmap.weeks.length}, minmax(0, 1fr))`,
                aspectRatio: `${heatmap.weeks.length} / 7`,
              }}
            >
              {heatmap.weeks.map((week) => (
                <div className="watch-activity-heatmap-week" key={week.key}>
                  {week.days.map((day, index) => {
                    if (!day) {
                      return (
                        <span
                          className="watch-activity-heatmap-day is-empty"
                          key={`${week.key}-empty-${index}`}
                          aria-hidden="true"
                        />
                      );
                    }
                    const value = getMetricValue(day, metric);
                    const share = maxMetricValue > 0 ? value / maxMetricValue : 0;
                    const level = value > 0 ? Math.max(0.18, share) : 0;
                    const isSelected = selectedDate === day.date;
                    return (
                      <button
                        className={`watch-activity-heatmap-day${value > 0 ? "" : " is-idle"}${isSelected ? " is-selected" : ""}`}
                        type="button"
                        key={day.date}
                        style={{ "--activity-level": level } as CSSProperties}
                        title={`${formatDate(day.date)}：${formatMetric(value, metric)}`}
                        aria-label={`${formatDate(day.date)}，${formatMetric(value, metric)}`}
                        onClick={() => onSelectDate(day.date)}
                      />
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
      <div className="watch-activity-heatmap-legend" aria-hidden="true">
        <span>少</span>
        {[0.2, 0.45, 0.7, 1].map((level) => (
          <span
            className="watch-activity-heatmap-legend-cell"
            key={level}
            style={{ "--activity-level": level } as CSSProperties}
          />
        ))}
        <span>多</span>
      </div>
    </div>
  );
}
