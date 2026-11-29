import { ChevronLeft, ChevronRight, Images, LayoutGrid, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { resolveFanartGalleryLayout } from "./fanartGalleryCore";
import { ModalDialog } from "./ModalDialog";
import type { VideoItem } from "./playerTypes";
import { useVideoFanarts } from "./useVideoFanarts";

type LibraryFanartGalleryProps = {
  video: VideoItem;
};

/**
 * 影片详情里的剧照区。
 *
 * 剧照就是影片同目录 `extrafanart/` 里的图（Amane organize 按 Kodi 约定写的），
 * 一没刮到就整块不渲染——空区块比没有更碍眼。
 *
 * 抽屉里铺 3 列 16:9 网格、默认只铺 6 张，超出部分收进全屏画廊（横向条会引入
 * 横向滚动条且缩略图过小）。点任意一张直接看大图，大图层可左右循环，
 * Esc 逐层退出：大图 → 画廊 → 抽屉。
 */
export function LibraryFanartGallery({ video }: LibraryFanartGalleryProps) {
  const { status, urls } = useVideoFanarts(video);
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

  const isPhotoOpen = activeIndex !== null && activeIndex < urls.length;

  // 大图层的左右键循环切换；Esc 交给 ModalDialog 的弹窗栈逐层处理。
  useEffect(() => {
    if (!isPhotoOpen) return undefined;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      if (event.defaultPrevented) return;
      event.preventDefault();
      const step = event.key === "ArrowLeft" ? -1 : 1;
      setActiveIndex((current) => (current === null ? null : (current + step + urls.length) % urls.length));
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [isPhotoOpen, urls.length]);

  if (!urls.length) return null;

  const { visibleUrls, hiddenCount } = resolveFanartGalleryLayout(urls);
  const activeUrl = activeIndex === null ? "" : (urls[activeIndex] ?? "");
  const showPrevious = () => setActiveIndex((current) => (current === null ? null : (current + urls.length - 1) % urls.length));
  const showNext = () => setActiveIndex((current) => (current === null ? null : (current + 1) % urls.length));

  return (
    <>
      <section className="library-detail-section" aria-labelledby="library-detail-fanarts-title">
        <h3 id="library-detail-fanarts-title">
          <Images size={15} aria-hidden="true" />
          剧照
          <small>{urls.length} 张</small>
        </h3>
        <div className={`library-detail-fanart-grid${status === "loading" ? " is-loading" : ""}`}>
          {visibleUrls.map((url, index) => (
            <button
              className="library-detail-fanart-item"
              key={url}
              type="button"
              onClick={() => setActiveIndex(index)}
              aria-label={`查看第 ${index + 1} 张剧照`}
            >
              <img src={url} alt="" loading="lazy" decoding="async" draggable={false} />
            </button>
          ))}
        </div>
        {hiddenCount > 0 ? (
          <button className="library-detail-fanart-more" type="button" onClick={() => setIsGalleryOpen(true)}>
            <LayoutGrid size={13} aria-hidden="true" />
            查看全部 {urls.length} 张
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
              <small>{urls.length} 张</small>
            </h2>
            <button
              className="icon-button library-fanart-gallery-close"
              type="button"
              onClick={closeGallery}
              aria-label="关闭剧照"
              data-dialog-initial-focus="true"
            >
              <X size={18} aria-hidden="true" />
            </button>
          </header>
          <div className="library-fanart-gallery-grid custom-scrollbar">
            {urls.map((url, index) => (
              <button
                className="library-fanart-gallery-item"
                key={url}
                type="button"
                onClick={() => setActiveIndex(index)}
                aria-label={`查看第 ${index + 1} 张剧照`}
              >
                <img src={url} alt="" loading="lazy" decoding="async" draggable={false} />
                <span>{index + 1}</span>
              </button>
            ))}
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
        {urls.length > 1 ? (
          <>
            <button className="icon-button library-fanart-nav is-previous" type="button" onClick={showPrevious} aria-label="上一张">
              <ChevronLeft size={22} aria-hidden="true" />
            </button>
            <button className="icon-button library-fanart-nav is-next" type="button" onClick={showNext} aria-label="下一张">
              <ChevronRight size={22} aria-hidden="true" />
            </button>
          </>
        ) : null}
        {activeUrl ? <img className="library-fanart-image" src={activeUrl} alt="" draggable={false} /> : null}
        <p className="library-fanart-counter">{isPhotoOpen ? `${activeIndex + 1} / ${urls.length}` : ""}</p>
      </ModalDialog>
    </>
  );
}
