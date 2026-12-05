import { ChevronDown, ChevronUp, Images } from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties } from "react";

import type { PhotoAlbumImage } from "./playerTypes";

type PhotoViewerFilmstripProps = {
  currentIndex: number;
  secondaryIndex?: number | null;
  progressLabel?: string;
  currentPhotoName: string;
  imageCount: number;
  thumbnails: PhotoAlbumImage[];
  getImageUrl: (image: PhotoAlbumImage) => string;
  onSelectImage: (image: PhotoAlbumImage) => void;
  onSelectIndex?: (index: number) => void;
};

export function PhotoViewerFilmstrip({
  currentIndex,
  secondaryIndex = null,
  progressLabel,
  currentPhotoName,
  imageCount,
  thumbnails,
  getImageUrl,
  onSelectImage,
  onSelectIndex,
}: PhotoViewerFilmstripProps) {
  const [isThumbnailsOpen, setIsThumbnailsOpen] = useState(false);
  const shellRef = useRef<HTMLDivElement | null>(null);
  const activeThumbRef = useRef<HTMLButtonElement | null>(null);

  const maxIndex = Math.max(imageCount - 1, 0);
  const safeCurrentIndex = Math.min(Math.max(currentIndex, 0), maxIndex);
  const effectiveIndex = secondaryIndex !== null && secondaryIndex > safeCurrentIndex
    ? Math.min(secondaryIndex, maxIndex)
    : safeCurrentIndex;
  const progressPercent = maxIndex > 0
    ? Math.min(100, Math.max(0, (effectiveIndex / maxIndex) * 100))
    : imageCount > 0 ? 100 : 0;

  useEffect(() => {
    if (!isThumbnailsOpen) return;
    activeThumbRef.current?.scrollIntoView({ block: "nearest", inline: "center" });

    const handlePointerDown = (event: PointerEvent) => {
      if (!shellRef.current?.contains(event.target as Node)) setIsThumbnailsOpen(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      setIsThumbnailsOpen(false);
    };

    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [isThumbnailsOpen]);

  const handleScrub = (nextIndex: number) => {
    if (onSelectIndex) {
      onSelectIndex(nextIndex);
      return;
    }
    const target = thumbnails.find((image) => image.index === nextIndex);
    if (target) onSelectImage(target);
  };

  return (
    <div className="photo-filmstrip-shell" ref={shellRef}>
      {isThumbnailsOpen ? (
        <div className="photo-thumbnails-popover" role="region" aria-label="页面缩略图预览">
          <div className="photo-thumbnails" aria-label="图片缩略图">
            {thumbnails.map((image) => {
              const thumbnailUrl = getImageUrl(image);
              const isActive = image.index === currentIndex || (secondaryIndex !== null && image.index === secondaryIndex);
              return (
                <button
                  ref={image.index === currentIndex ? activeThumbRef : undefined}
                  className={isActive ? "active" : ""}
                  key={image.id}
                  type="button"
                  onClick={() => onSelectImage(image)}
                  title={`第 ${image.index + 1} 页 · ${image.name}`}
                >
                  {thumbnailUrl ? <img src={thumbnailUrl} alt="" decoding="async" loading="lazy" draggable={false} /> : null}
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      <footer className="photo-filmstrip">
        <div className="photo-page-indicator">
          <strong>{progressLabel ?? `${Math.min(currentIndex + 1, imageCount)} / ${imageCount}`}</strong>
          <span title={currentPhotoName}>{currentPhotoName}</span>
        </div>

        <div className="photo-progress-scrubber">
          <input
            aria-label="阅读页码进度"
            className="photo-progress-range"
            disabled={imageCount <= 1}
            max={maxIndex}
            min={0}
            step={1}
            style={{ "--photo-progress-fill": `${progressPercent}%` } as CSSProperties}
            title={`第 ${safeCurrentIndex + 1} / ${imageCount} 页（拖动快速跳页）`}
            type="range"
            value={safeCurrentIndex}
            onChange={(event) => handleScrub(Number(event.currentTarget.value))}
          />
        </div>

        <button
          aria-expanded={isThumbnailsOpen}
          className={`photo-thumbnails-toggle${isThumbnailsOpen ? " is-open" : ""}`}
          disabled={!thumbnails.length}
          title={isThumbnailsOpen ? "收起缩略图条" : "展开缩略图条"}
          type="button"
          onClick={() => setIsThumbnailsOpen((isOpen) => !isOpen)}
        >
          <Images size={14} aria-hidden="true" />
          <span>缩略图</span>
          {isThumbnailsOpen ? <ChevronDown size={13} aria-hidden="true" /> : <ChevronUp size={13} aria-hidden="true" />}
        </button>
      </footer>
    </div>
  );
}
