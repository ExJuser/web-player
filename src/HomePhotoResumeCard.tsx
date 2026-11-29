import { Images } from "lucide-react";

import { formatRelativeTime } from "./playerFormatUtils";
import type { PhotoAlbum } from "./playerTypes";
import type { PhotoResumeItem } from "./photoShelf";

type HomePhotoResumeCardProps = {
  items: PhotoResumeItem[];
  /** 封面地址由调用方给：对象 URL 是否可用、用户选过哪张封面，只有 App 那边知道。 */
  getCoverUrl: (album: PhotoAlbum) => string;
  onOpenAlbum: (item: PhotoResumeItem) => void;
  onOpenAll: () => void;
};

/**
 * 首页「最近在读」：一本书一行，点整行直接回到上次那一页。
 *
 * 为什么整行可点而不是只给一个小按钮：这张卡唯一的作用就是「少点两下继续看」，
 * 把可点区域缩成 60px 的按钮等于浪费最容易命中的位置。
 * 已读完的也留在这里：写真集/漫画常要回看，清掉进度反而更难找回。
 */
export function HomePhotoResumeCard({ items, getCoverUrl, onOpenAlbum, onOpenAll }: HomePhotoResumeCardProps) {
  if (!items.length) return null;

  return (
    <section className="home-photo-resume" aria-label="最近在读">
      <header className="home-photo-resume-head">
        <div className="home-photo-resume-heading">
          <span className="home-section-eyebrow">最近在读</span>
          <h2>接着上次那一页</h2>
        </div>
        <button className="secondary-button" type="button" onClick={onOpenAll}>
          全部作品
        </button>
      </header>
      <div className="home-photo-resume-list">
        {items.map((item) => {
          const coverUrl = getCoverUrl(item.album);
          return (
            <button
              key={item.album.id}
              className="home-photo-resume-item"
              type="button"
              onClick={() => onOpenAlbum(item)}
              aria-label={`继续读 ${item.title}${item.chapterLabel ? ` · ${item.chapterLabel}` : ""}：${item.progressLabel}`}
            >
              <span className="home-photo-resume-cover" aria-hidden="true">
                {coverUrl ? <img src={coverUrl} alt="" loading="lazy" /> : <Images size={20} />}
              </span>
              <span className="home-photo-resume-copy">
                <span className="home-photo-resume-title">{item.title}</span>
                {item.chapterLabel ? <span className="home-photo-resume-chapter">{item.chapterLabel}</span> : null}
                <span className="home-photo-resume-progress">{item.progressLabel}</span>
                <span className="home-photo-resume-track" aria-hidden="true">
                  <span className="home-photo-resume-fill" style={{ width: `${item.progressPercent}%` }} />
                </span>
                <span className="home-photo-resume-time">{formatRelativeTime(item.updatedAt)}</span>
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
