import { ChevronLeft, ChevronRight, Images, X } from "lucide-react";
import { useEffect, useState } from "react";

import { ModalDialog } from "./ModalDialog";
import type { VideoItem } from "./playerTypes";
import { useVideoFanarts } from "./useVideoFanarts";

type LibraryFanartGalleryProps = {
  video: VideoItem;
};

/**
 * 影片详情里的剧照条。
 *
 * 剧照就是影片同目录 `extrafanart/` 里的图（Amane organize 按 Kodi 约定写的），
 * 一没刮到就整块不渲染——空区块比没有更碍眼。
 */
export function LibraryFanartGallery({ video }: LibraryFanartGalleryProps) {
  const { status, urls } = useVideoFanarts(video);
  const [activeIndex, setActiveIndex] = useState<number | null>(null);

  // 换影片时把覆盖层关掉，避免看到上一部影片的图。
  useEffect(() => {
    setActiveIndex(null);
  }, [video.id]);

  if (!urls.length) return null;

  const isOpen = activeIndex !== null && activeIndex < urls.length;
  const activeUrl = isOpen ? urls[activeIndex] : "";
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
        <div className={`library-detail-fanart-strip custom-scrollbar${status === "loading" ? " is-loading" : ""}`}>
          {urls.map((url, index) => (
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
      </section>

      <ModalDialog
        ariaLabel="剧照"
        backdropClassName="library-fanart-backdrop"
        className="library-fanart-surface"
        closeOnBackdrop
        nested
        onClose={() => setActiveIndex(null)}
        open={isOpen}
      >
        <button
          className="icon-button library-fanart-close"
          type="button"
          onClick={() => setActiveIndex(null)}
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
        <p className="library-fanart-counter">{isOpen ? `${activeIndex + 1} / ${urls.length}` : ""}</p>
      </ModalDialog>
    </>
  );
}
