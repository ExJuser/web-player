import type { CSSProperties } from "react";

import { usePhotoCoverThumb } from "./photoCoverThumbs";

/**
 * 继续读带：只出现在书架根层，空的时候整条不渲染（不留空壳）。
 *
 * 一张卡 = 一本书，点整卡直接落到上次那一页（和首页「最近在读」同一行为）。
 */

export type PhotoResumeCardModel = {
  id: string;
  title: string;
  chapterLabel: string;
  progressLabel: string;
  progressPercent: number;
  coverImageUrl: string | null;
  onOpen: () => void;
};

type PhotoResumeBandProps = {
  items: PhotoResumeCardModel[];
  onShowAllReading: () => void;
};

function PhotoResumeCard({ item }: { item: PhotoResumeCardModel }) {
  const cover = usePhotoCoverThumb(item.coverImageUrl);
  const coverSrc = cover.thumbUrl ?? (cover.isPending ? null : item.coverImageUrl);
  return (
    <button className="photo-resume-card" type="button" onClick={item.onOpen}>
      <span className="photo-resume-cover">
        {coverSrc ? <img alt="" decoding="async" loading="lazy" src={coverSrc} /> : null}
      </span>
      <span className="photo-resume-copy">
        <span className="photo-resume-title" title={item.title}>
          {item.title}
        </span>
        {item.chapterLabel ? <span className="photo-resume-chapter">{item.chapterLabel}</span> : null}
        <span className="photo-resume-progress">{item.progressLabel}</span>
        <span
          className="photo-resume-meter"
          style={{ "--photo-resume-percent": `${item.progressPercent}%` } as CSSProperties}
        >
          <span />
        </span>
      </span>
    </button>
  );
}

export function PhotoResumeBand({ items, onShowAllReading }: PhotoResumeBandProps) {
  if (items.length === 0) {
    return null;
  }

  return (
    <section className="photo-resume-band" aria-labelledby="photo-resume-heading">
      <div className="photo-resume-head">
        <h2 id="photo-resume-heading">继续读</h2>
        <span className="photo-resume-hint">{items.length} 本在读</span>
        <button className="photo-resume-all" type="button" onClick={onShowAllReading}>
          全部在读 →
        </button>
      </div>
      <div className="photo-resume-rail">
        {items.map((item) => (
          <PhotoResumeCard item={item} key={item.id} />
        ))}
      </div>
    </section>
  );
}
