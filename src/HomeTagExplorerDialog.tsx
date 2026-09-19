import { Film, Minus, Play, Plus, RefreshCw, Search, Shuffle, Star, Tags, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import { ModalDialog } from "./ModalDialog";
import type { HomeVideoCard } from "./playerTypes";
import { matchesTagExplorerSelection, type TagExplorerSelection } from "./tagExplorer";
import { normalizeTagKey } from "./tagUtils";
import { useVideoThumbnail } from "./useVideoThumbnail";

function TagExplorerThumbnail({ videoId, progressPercent, onThumbnailError }: {
  videoId: string;
  progressPercent: number;
  onThumbnailError: (videoId: string) => void;
}) {
  const { url } = useVideoThumbnail(videoId);
  return (
    <span className={`home-tag-explorer-thumbnail ${url ? "has-image" : ""}`} aria-hidden="true">
      {url ? (
        <img src={url} alt="" loading="lazy" decoding="async" draggable={false} onError={() => onThumbnailError(videoId)} />
      ) : <Film size={24} />}
      {progressPercent > 0 ? <span className="home-tag-explorer-progress" style={{ width: `${progressPercent}%` }} /> : null}
    </span>
  );
}

type HomeTagExplorerDialogProps = {
  isOpen: boolean;
  videos: HomeVideoCard[];
  onClose: () => void;
  onOpenPlaylist: (selection: TagExplorerSelection, startVideoId?: string) => void;
  onRequestThumbnails: (videoIds: string[]) => void;
  onThumbnailError: (videoId: string) => void;
};

function getStableShuffleScore(value: string, batch: number) {
  let hash = 2166136261 ^ batch;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function HomeTagExplorerDialog({
  isOpen,
  videos,
  onClose,
  onOpenPlaylist,
  onRequestThumbnails,
  onThumbnailError,
}: HomeTagExplorerDialogProps) {
  const dialogRef = useRef<HTMLElement | null>(null);
  const recommendationsRef = useRef<HTMLElement | null>(null);
  const recommendationGridRef = useRef<HTMLDivElement | null>(null);
  const [includedKeys, setIncludedKeys] = useState<string[]>([]);
  const [excludedKeys, setExcludedKeys] = useState<string[]>([]);
  const [previewBatch, setPreviewBatch] = useState(0);
  const [tagQuery, setTagQuery] = useState("");
  const [previewLimit, setPreviewLimit] = useState(6);

  const tagLabelsByKey = useMemo(() => {
    const labels = new Map<string, string>();
    videos.forEach((card) => {
      (card.tags ?? []).forEach((tag) => {
        const key = normalizeTagKey(tag);
        if (key && !labels.has(key)) labels.set(key, tag.trim());
      });
    });
    return labels;
  }, [videos]);

  useEffect(() => {
    if (!isOpen) return;
    setIncludedKeys([]);
    setExcludedKeys([]);
    setPreviewBatch(0);
    setTagQuery("");
  }, [isOpen]);

  useEffect(() => {
    const section = recommendationsRef.current;
    const grid = recommendationGridRef.current;
    if (!isOpen || !section || !grid || typeof ResizeObserver === "undefined") return;
    const updatePreviewLimit = () => {
      const sectionBounds = section.getBoundingClientRect();
      const gridBounds = grid.getBoundingClientRect();
      const gridStyles = window.getComputedStyle(grid);
      const sectionStyles = window.getComputedStyle(section);
      const gap = Number.parseFloat(gridStyles.rowGap) || 10;
      const columns = Math.max(1, Math.floor((gridBounds.width + gap) / (180 + gap)));
      const card = grid.querySelector<HTMLElement>(".home-tag-explorer-video");
      const cardHeight = card?.getBoundingClientRect().height ?? ((gridBounds.width - gap * (columns - 1)) / columns * 9 / 16 + 58);
      const availableHeight = sectionBounds.height - (gridBounds.top - sectionBounds.top) - (Number.parseFloat(sectionStyles.paddingBottom) || 0);
      const rows = Math.max(1, Math.floor((availableHeight + gap) / (cardHeight + gap)));
      setPreviewLimit(Math.min(24, columns * rows));
    };
    updatePreviewLimit();
    const observer = new ResizeObserver(updatePreviewLimit);
    observer.observe(section);
    observer.observe(grid);
    return () => observer.disconnect();
  }, [isOpen]);

  const selection = useMemo<TagExplorerSelection>(() => ({
    included: includedKeys.flatMap((key) => {
      const label = tagLabelsByKey.get(key);
      return label ? [{ key, label }] : [];
    }),
    excluded: excludedKeys.flatMap((key) => {
      const label = tagLabelsByKey.get(key);
      return label ? [{ key, label }] : [];
    }),
  }), [excludedKeys, includedKeys, tagLabelsByKey]);

  const matchingVideos = useMemo(
    () => videos.filter((card) => matchesTagExplorerSelection(card.tags ?? [], selection)),
    [selection, videos],
  );
  const completedCount = matchingVideos.reduce((count, card) => count + (card.progress?.completed ? 1 : 0), 0);
  const ratedVideos = matchingVideos.filter((card) => typeof card.rating === "number");
  const averageRating = ratedVideos.length
    ? ratedVideos.reduce((total, card) => total + (card.rating ?? 0), 0) / ratedVideos.length
    : null;

  const relatedTags = useMemo(() => {
    const selectedKeys = new Set([...includedKeys, ...excludedKeys]);
    const counts = new Map<string, number>();
    matchingVideos.forEach((card) => {
      const seen = new Set<string>();
      (card.tags ?? []).forEach((tag) => {
        const key = normalizeTagKey(tag);
        if (!key || seen.has(key) || selectedKeys.has(key)) return;
        seen.add(key);
        counts.set(key, (counts.get(key) ?? 0) + 1);
      });
    });
    return Array.from(counts, ([key, count]) => ({ key, count, label: tagLabelsByKey.get(key) ?? key }))
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, "zh-Hans-CN", { numeric: true }));
  }, [excludedKeys, includedKeys, matchingVideos, tagLabelsByKey]);
  const filteredRelatedTags = useMemo(() => {
    const queryKey = normalizeTagKey(tagQuery);
    return queryKey ? relatedTags.filter((tag) => normalizeTagKey(tag.label).includes(queryKey)) : relatedTags;
  }, [relatedTags, tagQuery]);

  const recommendedVideos = useMemo(() => {
    const prioritizedVideos = [...matchingVideos]
      .sort((a, b) => {
        const completedDifference = Number(Boolean(a.progress?.completed)) - Number(Boolean(b.progress?.completed));
        if (completedDifference) return completedDifference;
        const ratingDifference = (b.rating ?? -1) - (a.rating ?? -1);
        if (ratingDifference) return ratingDifference;
        return getStableShuffleScore(a.video.id, previewBatch) - getStableShuffleScore(b.video.id, previewBatch);
      });
    if (prioritizedVideos.length <= previewLimit) return prioritizedVideos;
    const startIndex = (previewBatch * previewLimit) % prioritizedVideos.length;
    return [...prioritizedVideos.slice(startIndex), ...prioritizedVideos.slice(0, startIndex)].slice(0, previewLimit);
  }, [matchingVideos, previewBatch, previewLimit]);
  const recommendedVideoIdsKey = recommendedVideos.map((card) => card.video.id).join("\n");

  useEffect(() => {
    if (!isOpen) return;
    onRequestThumbnails(recommendedVideoIdsKey ? recommendedVideoIdsKey.split("\n") : []);
  }, [isOpen, onRequestThumbnails, recommendedVideoIdsKey]);

  if (!isOpen) {
    return <ModalDialog open={false} labelledBy="home-tag-explorer-title" onClose={onClose}>{null}</ModalDialog>;
  }

  const resetPreview = () => setPreviewBatch((batch) => batch + 1);
  const addIncludedTag = (key: string) => {
    setExcludedKeys((current) => current.filter((item) => item !== key));
    setIncludedKeys((current) => current.includes(key) ? current : [...current, key]);
    setPreviewBatch(0);
  };
  const addExcludedTag = (key: string) => {
    setIncludedKeys((current) => current.filter((item) => item !== key));
    setExcludedKeys((current) => current.includes(key) ? current : [...current, key]);
    setPreviewBatch(0);
  };
  const removeTag = (key: string) => {
    setIncludedKeys((current) => current.filter((item) => item !== key));
    setExcludedKeys((current) => current.filter((item) => item !== key));
    setPreviewBatch(0);
  };
  const openPlaylist = (startVideoId?: string) => {
    if (!matchingVideos.length || (!selection.included.length && !selection.excluded.length)) return;
    onOpenPlaylist(selection, startVideoId);
    onClose();
  };
  const playRandomVideo = () => {
    if (!matchingVideos.length) return;
    const video = matchingVideos[Math.floor(Math.random() * matchingVideos.length)];
    if (!video) return;
    openPlaylist(video.video.id);
  };
  return (
    <ModalDialog
      open
      labelledBy="home-tag-explorer-title"
      onClose={onClose}
      dialogRef={dialogRef}
      backdropClassName="tag-dialog-backdrop home-tag-explorer-backdrop"
      className="home-tag-explorer-dialog"
    >
        <header className="home-tag-explorer-header">
          <span className="home-tag-explorer-icon" aria-hidden="true"><Tags size={22} /></span>
          <div>
            <h2 id="home-tag-explorer-title">标签搜索</h2>
            <span>{matchingVideos.length} 部匹配视频</span>
          </div>
          <button className="dialog-close" type="button" onClick={onClose} title="关闭" aria-label="关闭标签搜索" data-dialog-initial-focus>
            <X size={18} />
          </button>
        </header>

        <div className="home-tag-explorer-criteria" aria-label="当前标签条件">
          {!selection.included.length && !selection.excluded.length ? (
            <p className="home-tag-explorer-criteria-hint"><Plus size={14} aria-hidden="true" />包含标签，<Minus size={14} aria-hidden="true" />排除标签；组合条件会即时更新片单。</p>
          ) : null}
          {selection.included.map((tag) => (
            <div className="home-tag-explorer-criterion include" key={`include:${tag.key}`}>
              <button type="button" onClick={() => addExcludedTag(tag.key)} title={`将“${tag.label}”改为排除`} aria-label={`将${tag.label}改为排除`}>
                <Plus size={13} />
              </button>
              <span>{tag.label}</span>
              <button type="button" onClick={() => removeTag(tag.key)} title={`移除“${tag.label}”`} aria-label={`移除${tag.label}`}>
                <X size={12} />
              </button>
            </div>
          ))}
          {selection.excluded.map((tag) => (
            <div className="home-tag-explorer-criterion exclude" key={`exclude:${tag.key}`}>
              <button type="button" onClick={() => addIncludedTag(tag.key)} title={`将“${tag.label}”改为包含`} aria-label={`将${tag.label}改为包含`}>
                <Minus size={13} />
              </button>
              <span>{tag.label}</span>
              <button type="button" onClick={() => removeTag(tag.key)} title={`移除“${tag.label}”`} aria-label={`移除${tag.label}`}>
                <X size={12} />
              </button>
            </div>
          ))}
        </div>

        <div className="home-tag-explorer-stats" aria-label="匹配视频概况">
          <div><span>匹配视频</span><strong>{matchingVideos.length}</strong></div>
          <div><span>未看完</span><strong>{matchingVideos.length - completedCount}</strong></div>
          <div><span>已观看</span><strong>{completedCount}</strong></div>
          <div><span>平均评分</span><strong>{averageRating === null ? "-" : averageRating.toFixed(1)}</strong></div>
        </div>

        <div className="home-tag-explorer-body custom-scrollbar">
          <section className="home-tag-explorer-related" aria-labelledby="home-tag-related-title">
            <div className="home-tag-explorer-section-header">
              <h3 id="home-tag-related-title">可选标签</h3>
              <span>{filteredRelatedTags.length} / {relatedTags.length} 项</span>
            </div>
            <label className="home-tag-explorer-tag-search">
              <Search size={14} aria-hidden="true" />
              <input value={tagQuery} onChange={(event) => setTagQuery(event.target.value)} placeholder="搜索标签" aria-label="搜索可选标签" />
              {tagQuery ? <button type="button" onClick={() => setTagQuery("")} aria-label="清空标签搜索"><X size={13} /></button> : null}
            </label>
            <div className="home-tag-explorer-related-list custom-scrollbar">
              {filteredRelatedTags.map((tag) => (
                <div className="home-tag-explorer-related-row" key={tag.key}>
                  <button type="button" onClick={() => addIncludedTag(tag.key)} title={`同时包含“${tag.label}”`}>
                    <Plus size={14} />
                    <span>{tag.label}</span>
                    <small>{tag.count}</small>
                  </button>
                  <button type="button" onClick={() => addExcludedTag(tag.key)} title={`排除“${tag.label}”`} aria-label={`排除${tag.label}`}>
                    <Minus size={14} />
                  </button>
                </div>
              ))}
              {!filteredRelatedTags.length ? <div className="home-tag-explorer-empty">没有匹配的可选标签</div> : null}
            </div>
          </section>

          <section className="home-tag-explorer-recommendations" ref={recommendationsRef} aria-labelledby="home-tag-recommendations-title">
            <div className="home-tag-explorer-section-header">
              <h3 id="home-tag-recommendations-title">优先推荐 <span>{recommendedVideos.length} / {matchingVideos.length} 部</span></h3>
              <button type="button" onClick={resetPreview} disabled={matchingVideos.length <= previewLimit} title="换一批" aria-label="换一批推荐视频">
                <RefreshCw size={15} />
              </button>
            </div>
            <div className="home-tag-explorer-video-grid" ref={recommendationGridRef}>
              {recommendedVideos.map((card) => (
                <button
                  className="home-tag-explorer-video"
                  type="button"
                  key={card.video.id}
                  onClick={() => openPlaylist(card.video.id)}
                  title={`播放《${card.video.name}》`}
                >
                  <TagExplorerThumbnail videoId={card.video.id} progressPercent={card.progressPercent} onThumbnailError={onThumbnailError} />
                  <span className="home-tag-explorer-video-copy">
                    <strong>{card.video.name}</strong>
                    <small>
                      {card.progress?.completed ? "已观看" : "未看完"}
                      {typeof card.rating === "number" ? <><Star size={11} />{card.rating.toFixed(1)}</> : null}
                    </small>
                  </span>
                </button>
              ))}
              {!recommendedVideos.length ? <div className="home-tag-explorer-empty">当前条件没有匹配视频</div> : null}
            </div>
          </section>
        </div>

        <footer className="home-tag-explorer-actions">
          <button className="secondary-button" type="button" onClick={playRandomVideo} disabled={!matchingVideos.length}>
            <Shuffle size={16} />
            随机播放
          </button>
          <button className="primary-button" type="button" onClick={() => openPlaylist(recommendedVideos[0]?.video.id)} disabled={!matchingVideos.length}>
            <Play size={16} />
            进入组合片单
          </button>
        </footer>
    </ModalDialog>
  );
}
