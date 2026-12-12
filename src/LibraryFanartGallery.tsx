import { ChevronLeft, ChevronRight, Crosshair, Images, LayoutGrid, Play, RotateCw, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import type { FanartTimelineEntry } from "./fanartTimelineClient";
import { resolveFanartGalleryLayout } from "./fanartGalleryCore";
import { ModalDialog } from "./ModalDialog";
import { formatTime } from "./playerFormatUtils";
import type { VideoItem } from "./playerTypes";
import {
  formatFanartTimelineProgress,
  resolveFanartJumpTargetSeconds,
  useFanartTimeline,
} from "./useFanartTimeline";
import { useVideoFanarts } from "./useVideoFanarts";

type LibraryFanartGalleryProps = {
  video: VideoItem;
  canLocateTimeline?: boolean;
  locateDisabledReason?: string;
  onPlayAtTime?: (video: VideoItem, timeSeconds: number) => void;
};

function formatTimelineBadgeLabel(entry: FanartTimelineEntry | undefined) {
  if (!entry || entry.status !== "matched" || entry.timestampSeconds === null) return "";
  const formatted = formatTime(entry.timestampSeconds);
  return entry.confidence === "approximate" ? `≈ ${formatted}` : formatted;
}

function formatTimelineTooltip(entry: FanartTimelineEntry) {
  if (entry.status !== "matched" || entry.timestampSeconds === null) {
    return "未在正片中匹配到高置信画面（可能为独立宣传剧照）";
  }
  const timeText = formatTime(entry.timestampSeconds);
  const label = entry.confidence === "approximate" ? "疑似同场景" : "精准命中";
  return `${label} · ${timeText}（点击跳至该片段前 1.5 秒播放）`;
}

/**
 * 影片详情里的剧照区。
 *
 * 剧照就是影片同目录 `extrafanart/` 里的图（Amane organize 按 Kodi 约定写的），
 * 一没刮到就整块不渲染——空区块比没有更碍眼。
 *
 * 抽屉里铺 3 列 16:9 网格、默认只铺 6 张，超出部分收进全屏画廊（横向条会引入
 * 横向滚动条且缩略图过小）。点任意一张直接看大图，大图层可左右循环，
 * Esc 逐层退出：大图 → 画廊 → 抽屉。
 *
 * 已定位到正片时间戳的剧照在网格角标与大图底部给出直接跳播入口，不破坏原有看图点击。
 */
export function LibraryFanartGallery({
  video,
  canLocateTimeline = false,
  locateDisabledReason = "",
  onPlayAtTime,
}: LibraryFanartGalleryProps) {
  const { status, urls, items } = useVideoFanarts(video);
  const timeline = useFanartTimeline({
    video,
    canLocateTimeline,
    locateDisabledReason,
  });
  const [isGalleryOpen, setIsGalleryOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState<number | null>(null);

  const closePhoto = useCallback(() => setActiveIndex(null), []);
  const closeGallery = useCallback(() => {
    setIsGalleryOpen(false);
    setActiveIndex(null);
  }, []);

  // 换影片时把覆盖层关掉，避免看到上一部影片的图。
  useEffect(() => {
    setIsGalleryOpen(false);
    setActiveIndex(null);
  }, [video.id]);

  const isPhotoOpen = activeIndex !== null && activeIndex < items.length;

  // 大图层的左右键循环切换；Esc 交给 ModalDialog 的弹窗栈逐层处理。
  useEffect(() => {
    if (!isPhotoOpen) return undefined;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      if (event.defaultPrevented) return;
      event.preventDefault();
      const step = event.key === "ArrowLeft" ? -1 : 1;
      setActiveIndex((current) => (current === null ? null : (current + step + items.length) % items.length));
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [isPhotoOpen, items.length]);

  if (!items.length) return null;

  const { visibleUrls, hiddenCount } = resolveFanartGalleryLayout(urls);
  const visibleItems = items.slice(0, visibleUrls.length);
  const activeItem = activeIndex === null ? null : (items[activeIndex] ?? null);
  const activeTimelineEntry = activeItem
    ? timeline.entriesByFileName.get(activeItem.name.toLowerCase())
    : undefined;
  const activeBadgeLabel = formatTimelineBadgeLabel(activeTimelineEntry);

  const showPrevious = () =>
    setActiveIndex((current) => (current === null ? null : (current + items.length - 1) % items.length));
  const showNext = () =>
    setActiveIndex((current) => (current === null ? null : (current + 1) % items.length));

  const handleJumpToEntry = (entry: FanartTimelineEntry | undefined) => {
    if (!entry || entry.status !== "matched" || entry.timestampSeconds === null || !onPlayAtTime) return;
    closeGallery();
    onPlayAtTime(video, resolveFanartJumpTargetSeconds(entry.timestampSeconds));
  };

  const renderTimelineHeaderControl = () => {
    if (timeline.status === "loading") {
      return <span className="library-fanart-timeline-status">检查定位…</span>;
    }
    if (timeline.status === "disabled") {
      return (
        <button
          className="library-fanart-timeline-action"
          type="button"
          disabled
          title={timeline.disabledReason || "当前环境不支持剧照时间轴定位"}
        >
          <Crosshair size={12} aria-hidden="true" />
          定位时间轴
        </button>
      );
    }
    if (timeline.status === "running") {
      return (
        <div className="library-fanart-timeline-running">
          <span className="library-fanart-timeline-status" title={formatFanartTimelineProgress(timeline.job)}>
            {formatFanartTimelineProgress(timeline.job)}
          </span>
          <button
            className="library-fanart-timeline-cancel"
            type="button"
            onClick={timeline.cancel}
          >
            取消
          </button>
        </div>
      );
    }
    if (timeline.status === "ready" && timeline.result) {
      const { matchedCount, total, landscapeCount } = timeline.result.summary;
      const summaryText = matchedCount > 0
        ? `已定位 ${matchedCount}/${total}`
        : landscapeCount === 0
          ? "0 命中（非 16:9 宣传图）"
          : "未命中正片帧";
      return (
        <div className="library-fanart-timeline-ready">
          <span className={`library-fanart-timeline-summary${matchedCount > 0 ? " is-matched" : ""}`}>
            {summaryText}
          </span>
          <button
            className="library-fanart-timeline-action"
            type="button"
            onClick={() => timeline.start(true)}
            title="重新扫描正片并校准剧照时间轴"
          >
            <RotateCw size={12} aria-hidden="true" />
            重定位
          </button>
        </div>
      );
    }
    return (
      <button
        className="library-fanart-timeline-action"
        type="button"
        onClick={() => timeline.start(false)}
        title="本地扫描正片关键帧，为可匹配的剧照标注时间轴位置"
      >
        <Crosshair size={12} aria-hidden="true" />
        {timeline.status === "error" ? "重试定位" : "定位时间轴"}
      </button>
    );
  };

  return (
    <>
      <section className="library-detail-section" aria-labelledby="library-detail-fanarts-title">
        <div className="library-detail-fanarts-header">
          <h3 id="library-detail-fanarts-title">
            <Images size={15} aria-hidden="true" />
            剧照
            <small>{items.length} 张</small>
          </h3>
          {renderTimelineHeaderControl()}
        </div>
        {timeline.status === "error" && timeline.error ? (
          <p className="library-fanart-timeline-error" role="status">
            {timeline.error}
          </p>
        ) : null}
        <div className={`library-detail-fanart-grid${status === "loading" ? " is-loading" : ""}`}>
          {visibleItems.map((item, index) => {
            const entry = timeline.entriesByFileName.get(item.name.toLowerCase());
            const badgeLabel = formatTimelineBadgeLabel(entry);
            return (
              <div className="library-fanart-tile" key={item.url}>
                <button
                  className="library-detail-fanart-item"
                  type="button"
                  onClick={() => setActiveIndex(index)}
                  aria-label={`查看第 ${index + 1} 张剧照`}
                >
                  <img src={item.url} alt="" loading="lazy" decoding="async" draggable={false} />
                </button>
                {badgeLabel && entry && onPlayAtTime ? (
                  <button
                    className={`library-fanart-time-pill${entry.confidence === "approximate" ? " is-approx" : ""}`}
                    type="button"
                    onClick={() => handleJumpToEntry(entry)}
                    title={formatTimelineTooltip(entry)}
                    aria-label={`跳至第 ${index + 1} 张剧照对应时间 ${badgeLabel} 播放`}
                  >
                    <Play size={10} fill="currentColor" aria-hidden="true" />
                    <span>{badgeLabel}</span>
                  </button>
                ) : null}
              </div>
            );
          })}
        </div>
        {hiddenCount > 0 ? (
          <button className="library-detail-fanart-more" type="button" onClick={() => setIsGalleryOpen(true)}>
            <LayoutGrid size={13} aria-hidden="true" />
            查看全部 {items.length} 张
          </button>
        ) : null}
      </section>

      <ModalDialog
        ariaLabel="剧照"
        backdropClassName="library-fanart-backdrop"
        className="library-fanart-surface is-gallery"
        closeOnBackdrop
        nested
        onClose={closeGallery}
        open={isGalleryOpen}
      >
        <div className="library-fanart-gallery">
          <header className="library-fanart-gallery-header">
            <h2>
              剧照
              <small>{items.length} 张</small>
            </h2>
            <div className="library-fanart-gallery-actions">
              {renderTimelineHeaderControl()}
              <button
                className="icon-button library-fanart-gallery-close"
                type="button"
                onClick={closeGallery}
                aria-label="关闭剧照"
                data-dialog-initial-focus="true"
              >
                <X size={18} aria-hidden="true" />
              </button>
            </div>
          </header>
          <div className="library-fanart-gallery-grid custom-scrollbar">
            {items.map((item, index) => {
              const entry = timeline.entriesByFileName.get(item.name.toLowerCase());
              const badgeLabel = formatTimelineBadgeLabel(entry);
              return (
                <div className="library-fanart-tile" key={item.url}>
                  <button
                    className="library-fanart-gallery-item"
                    type="button"
                    onClick={() => setActiveIndex(index)}
                    aria-label={`查看第 ${index + 1} 张剧照`}
                  >
                    <img src={item.url} alt="" loading="lazy" decoding="async" draggable={false} />
                    <span>{index + 1}</span>
                  </button>
                  {badgeLabel && entry && onPlayAtTime ? (
                    <button
                      className={`library-fanart-time-pill${entry.confidence === "approximate" ? " is-approx" : ""}`}
                      type="button"
                      onClick={() => handleJumpToEntry(entry)}
                      title={formatTimelineTooltip(entry)}
                      aria-label={`跳至第 ${index + 1} 张剧照对应时间 ${badgeLabel} 播放`}
                    >
                      <Play size={10} fill="currentColor" aria-hidden="true" />
                      <span>{badgeLabel}</span>
                    </button>
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>
      </ModalDialog>

      <ModalDialog
        ariaLabel="剧照大图"
        backdropClassName="library-fanart-backdrop"
        className="library-fanart-surface"
        closeOnBackdrop
        nested
        onClose={closePhoto}
        open={isPhotoOpen}
      >
        <button
          className="icon-button library-fanart-close"
          type="button"
          onClick={closePhoto}
          aria-label="关闭剧照"
          data-dialog-initial-focus="true"
        >
          <X size={18} aria-hidden="true" />
        </button>
        {items.length > 1 ? (
          <>
            <button className="icon-button library-fanart-nav is-previous" type="button" onClick={showPrevious} aria-label="上一张">
              <ChevronLeft size={22} aria-hidden="true" />
            </button>
            <button className="icon-button library-fanart-nav is-next" type="button" onClick={showNext} aria-label="下一张">
              <ChevronRight size={22} aria-hidden="true" />
            </button>
          </>
        ) : null}
        {activeItem ? <img className="library-fanart-image" src={activeItem.url} alt="" draggable={false} /> : null}
        <div className="library-fanart-lightbox-bar">
          <p className="library-fanart-counter">{isPhotoOpen ? `${activeIndex + 1} / ${items.length}` : ""}</p>
          {activeBadgeLabel && activeTimelineEntry && onPlayAtTime ? (
            <button
              className={`library-fanart-jump-button${activeTimelineEntry.confidence === "approximate" ? " is-approx" : ""}`}
              type="button"
              onClick={() => handleJumpToEntry(activeTimelineEntry)}
              title={formatTimelineTooltip(activeTimelineEntry)}
            >
              <Play size={13} fill="currentColor" aria-hidden="true" />
              <span>
                从 {activeBadgeLabel} 开始播放
                {activeTimelineEntry.confidence === "approximate" ? "（疑似同场景）" : ""}
              </span>
            </button>
          ) : activeTimelineEntry?.status === "unmatched" ? (
            <span className="library-fanart-unmatched-badge">正片未匹配</span>
          ) : null}
        </div>
      </ModalDialog>
    </>
  );
}
