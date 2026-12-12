import { CalendarDays, CheckCircle2, FileText, Film, FolderOpen, Heart, Pencil, Play, RefreshCw, RotateCcw, Sparkles, Star, Tags, Trash2, UserRound, X } from "lucide-react";
import { useEffect, useState } from "react";

import { normalizeActorKey } from "./actorNfoCore.mjs";
import { getLibraryScrapeState, getLibraryWatchState, normalizeSeriesKey } from "./libraryBrowse";
import { LibraryFanartGallery } from "./LibraryFanartGallery";
import { LibraryReviewsSection } from "./LibraryReviewsSection";
import { baseNameWithoutExtension } from "./mediaPathUtils";
import { TagChips } from "./MetadataChips";
import type { MetadataTaskBadge } from "./metadataScrapeClient";
import { ModalDialog } from "./ModalDialog";
import { formatFileSize, formatModifiedTime, formatResolution, formatTime } from "./playerFormatUtils";
import { formatCodecSummary, formatNfoReleaseDate, formatPlayabilityStatus } from "./playerUiState";
import type { HomeVideoCard, VideoItem } from "./playerTypes";
import { useVideoThumbnail } from "./useVideoThumbnail";
import { extractFilenameAvid } from "./videoAvidCore.mjs";
import { formatDirectorNames, normalizeLabelKey, normalizeStudioKey } from "./videoStudioDirector";

type LibraryDetailDrawerProps = {
  card: HomeVideoCard | null;
  isFavorite: boolean;
  metadataTaskBadge?: MetadataTaskBadge;
  actorIdByName: ReadonlyMap<string, string>;
  canScrape: boolean;
  scrapeDisabledReason?: string;
  canReveal: boolean;
  canLocateFanartTimeline?: boolean;
  fanartTimelineDisabledReason?: string;
  onClose: () => void;
  onPlay: (video: VideoItem, options?: { fromBeginning?: boolean; startTimeSeconds?: number }) => void;
  onToggleFavorite: (video: VideoItem) => void;
  onEditComment: (video: VideoItem) => void;
  onEditTags: (video: VideoItem) => void;
  onEditActors: (video: VideoItem) => void;
  onScrape: (video: VideoItem) => void;
  onReveal: (video: VideoItem) => void;
  onRename: (video: VideoItem) => void;
  onDelete: (video: VideoItem) => void;
  onMarkCompleted: (video: VideoItem, completed: boolean) => void;
  onResetProgress: (video: VideoItem) => void;
  onOpenActor: (actorId: string) => void;
  onOpenSeries?: (series: { key: string; label: string }) => void;
};

function uniqueLabels(values: string[]) {
  const seen = new Set<string>();
  return values.filter((value) => {
    const key = value.normalize("NFKC").trim().toLocaleLowerCase();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function LibraryDetailContent({
  card,
  isFavorite,
  metadataTaskBadge,
  actorIdByName,
  canScrape,
  scrapeDisabledReason,
  canReveal,
  canLocateFanartTimeline = false,
  fanartTimelineDisabledReason = "",
  onClose,
  onPlay,
  onToggleFavorite,
  onEditComment,
  onEditTags,
  onEditActors,
  onScrape,
  onReveal,
  onRename,
  onDelete,
  onMarkCompleted,
  onResetProgress,
  onOpenActor,
  onOpenSeries,
}: Omit<LibraryDetailDrawerProps, "card"> & { card: HomeVideoCard }) {
  const { video } = card;
  const thumbnail = useVideoThumbnail(video);
  const [isPosterFailed, setIsPosterFailed] = useState(false);

  useEffect(() => {
    setIsPosterFailed(false);
  }, [video.id, video.posterUrl]);

  const posterUrl = isPosterFailed ? "" : video.posterUrl ?? "";
  const imageUrl = posterUrl || thumbnail.url || video.thumbnailUrl || "";
  const title = baseNameWithoutExtension(video.name);
  const avid = extractFilenameAvid(video.name);
  const actorNames = card.actorTags ?? [];
  const scrapeState = getLibraryScrapeState(video);
  const watchState = getLibraryWatchState(card.progress);
  const releaseDate = formatNfoReleaseDate(video.nfoMetadata?.releaseDate);
  // 厂牌、子品牌、企划系列、简介与票数均来自 NFO 刮削，没刮到就不渲染该行。
  const studio = video.nfoMetadata?.studio?.trim() ?? "";
  const rawLabel = video.nfoMetadata?.label?.trim() ?? "";
  const label = rawLabel && normalizeLabelKey(rawLabel) !== normalizeStudioKey(studio) ? rawLabel : "";
  const nfoSeries = video.nfoMetadata?.series?.trim() ?? "";
  const nfoPlot = video.nfoMetadata?.plot?.trim() ?? "";
  const nfoVotes = video.nfoMetadata?.votes;
  const directorNames = formatDirectorNames(video.nfoMetadata?.directors);
  const ratingDisplay = card.rating !== undefined
    ? `${card.rating.toFixed(1)} / 10${nfoVotes ? `（${nfoVotes.toLocaleString("zh-CN")} 人）` : ""}`
    : nfoVotes
      ? `${nfoVotes.toLocaleString("zh-CN")} 人评分`
      : "";
  const duration = video.duration || card.progress?.duration || 0;
  const playabilityLabel = formatPlayabilityStatus(video.playability);
  const codecSummary = formatCodecSummary(video.playability);
  const mediaRootLabel = card.mediaRootLabel || "";
  const nfoTags = uniqueLabels([
    ...(video.nfoMetadata?.tags ?? []),
    ...(video.nfoMetadata?.genres ?? []),
  ]);
  const scrapeLabel = metadataTaskBadge?.label
    ?? (scrapeState === "scraped" ? "已刮削" : scrapeState === "invalid" ? "NFO 异常" : "未刮削");
  const scrapeTone = metadataTaskBadge?.tone ?? scrapeState;
  const progressPercent = card.progress?.duration
    ? Math.min(100, Math.max(0, (card.progress.currentTime / card.progress.duration) * 100))
    : card.progressPercent;

  return (
    <>
      <header className="library-detail-header">
        <div className="library-detail-heading">
          <span className="library-detail-eyebrow">作品详情</span>
          <h2>{title}</h2>
          <p>{[avid, mediaRootLabel].filter(Boolean).join(" · ") || video.relativePath}</p>
        </div>
        <button className="icon-button library-detail-close" type="button" onClick={onClose} aria-label="关闭详情">
          <X size={18} aria-hidden="true" />
        </button>
      </header>

      <div className="library-detail-scroll custom-scrollbar">
        <div className={`library-detail-hero${imageUrl ? " has-ambient" : ""}`}>
          {imageUrl ? (
            <span className="library-detail-hero-ambient" aria-hidden="true">
              <img src={imageUrl} alt="" decoding="async" draggable={false} />
            </span>
          ) : null}
          <div className={`library-detail-poster${imageUrl ? " has-image" : ""}`}>
            {imageUrl ? (
              <img
                src={imageUrl}
                alt=""
                decoding="async"
                draggable={false}
                onError={() => {
                  if (posterUrl) setIsPosterFailed(true);
                }}
              />
            ) : (
              <span className="library-detail-poster-fallback">
                {avid ? <span className="library-card-fallback-code">{avid}</span> : null}
                <strong className="library-card-fallback-title">{title}</strong>
                <span className="library-card-fallback-foot">
                  <Film size={14} aria-hidden="true" />
                  <span>{mediaRootLabel || "暂无封面"}</span>
                </span>
              </span>
            )}
          </div>
          <div className="library-detail-summary">
            <div className="library-detail-badges">
              <span className={`library-detail-scrape is-${scrapeTone}`}>{scrapeLabel}</span>
              <span className={`library-detail-state is-${watchState}`}>
                {watchState === "completed" ? "已看完" : watchState === "inProgress" ? "正在看" : "未开始"}
              </span>
              {isFavorite ? <span className="library-detail-favorite is-active"><Heart size={12} fill="currentColor" aria-hidden="true" />已收藏</span> : null}
            </div>

            <div className="library-detail-progress">
              <div className="library-detail-progress-track" aria-hidden="true">
                <span style={{ width: `${Math.max(0, Math.min(100, progressPercent))}%` }} />
              </div>
              <small>
                {card.progress
                  ? `${formatTime(card.progress.currentTime)} / ${formatTime(card.progress.duration || duration)} · ${Math.round(progressPercent)}%`
                  : "还没有播放记录"}
              </small>
            </div>

            <dl className="library-detail-facts">
              {avid ? <div><dt>番号</dt><dd>{avid}</dd></div> : null}
              {nfoSeries ? (
                <div>
                  <dt>系列</dt>
                  <dd>
                    {onOpenSeries ? (
                      <button
                        className="library-detail-fact-link"
                        type="button"
                        onClick={() => onOpenSeries({ key: normalizeSeriesKey(nfoSeries), label: nfoSeries })}
                      >
                        {nfoSeries}
                      </button>
                    ) : nfoSeries}
                  </dd>
                </div>
              ) : null}
              {studio ? <div><dt>厂牌</dt><dd>{studio}</dd></div> : null}
              {label ? <div><dt>子品牌</dt><dd>{label}</dd></div> : null}
              {directorNames ? <div><dt>导演</dt><dd>{directorNames}</dd></div> : null}
              {ratingDisplay ? <div><dt>评分</dt><dd>{ratingDisplay}</dd></div> : null}
              <div><dt>时长</dt><dd>{duration ? formatTime(duration) : "未知"}</dd></div>
              <div><dt>分辨率</dt><dd>{formatResolution(video.width, video.height)}</dd></div>
              <div><dt>大小</dt><dd>{formatFileSize(video.size)}</dd></div>
              <div><dt>播放兼容</dt><dd>{playabilityLabel}</dd></div>
              <div><dt>编码</dt><dd>{codecSummary}</dd></div>
              {releaseDate ? <div><dt><CalendarDays size={12} aria-hidden="true" />发行日期</dt><dd>{releaseDate}</dd></div> : null}
              <div><dt>修改时间</dt><dd>{formatModifiedTime(video.lastModified)}</dd></div>
              {mediaRootLabel ? <div><dt>媒体库</dt><dd>{mediaRootLabel}</dd></div> : null}
              <div className="is-path"><dt>路径</dt><dd title={video.relativePath}>{video.relativePath}</dd></div>
            </dl>
          </div>
        </div>

        <section className="library-detail-section" aria-labelledby="library-detail-actors-title">
          <h3 id="library-detail-actors-title"><UserRound size={15} aria-hidden="true" />演员</h3>
          {actorNames.length ? (
            <div className="library-detail-actor-list">
              {actorNames.map((name) => {
                const actorId = actorIdByName.get(normalizeActorKey(name));
                return actorId ? (
                  <button className="library-detail-actor" key={name} type="button" onClick={() => onOpenActor(actorId)}>
                    {name}
                  </button>
                ) : (
                  <span className="library-detail-actor" key={name}>{name}</span>
                );
              })}
            </div>
          ) : <p className="library-detail-empty">没有识别到演员。</p>}
        </section>

        <section className="library-detail-section" aria-labelledby="library-detail-tags-title">
          <h3 id="library-detail-tags-title"><Tags size={15} aria-hidden="true" />标签</h3>
          {card.tags?.length || card.systemTags?.length ? (
            <TagChips
              actorTags={[]}
              adaptive
              systemTags={card.systemTags}
              tags={card.tags ?? []}
            />
          ) : <p className="library-detail-empty">还没有手动标签。</p>}
          {nfoTags.length ? (
            <div className="library-detail-nfo-tags">
              <span>NFO 标签</span>
              <TagChips actorTags={[]} tags={nfoTags} />
            </div>
          ) : null}
        </section>

        {nfoPlot ? (
          <section className="library-detail-section" aria-labelledby="library-detail-plot-title">
            <h3 id="library-detail-plot-title"><FileText size={15} aria-hidden="true" />简介</h3>
            <p className="library-detail-plot">{nfoPlot}</p>
          </section>
        ) : null}

        <LibraryReviewsSection avid={avid} />

        {card.ratingComment?.trim() ? (
          <section className="library-detail-section" aria-labelledby="library-detail-comment-title">
            <h3 id="library-detail-comment-title"><Star size={15} aria-hidden="true" />备注</h3>
            <blockquote className="library-detail-comment">{card.ratingComment}</blockquote>
          </section>
        ) : null}

        <LibraryFanartGallery
          video={video}
          canLocateTimeline={canLocateFanartTimeline}
          locateDisabledReason={fanartTimelineDisabledReason}
          onPlayAtTime={(targetVideo, timeSeconds) => onPlay(targetVideo, { startTimeSeconds: timeSeconds })}
        />
      </div>

      <footer className="library-detail-actions">
        <div className="library-detail-actions-primary">
          <button className="primary-button" type="button" onClick={() => onPlay(video)}>
            <Play size={16} fill="currentColor" aria-hidden="true" />
            {watchState === "inProgress" ? "继续播放" : "播放"}
          </button>
          {card.progress ? (
            <button className="secondary-button" type="button" onClick={() => onPlay(video, { fromBeginning: true })}>
              <RotateCcw size={15} aria-hidden="true" />
              从头播放
            </button>
          ) : null}
          <button
            className={`secondary-button${isFavorite ? " is-active" : ""}`}
            type="button"
            onClick={() => onToggleFavorite(video)}
          >
            <Heart size={15} fill={isFavorite ? "currentColor" : "none"} aria-hidden="true" />
            {isFavorite ? "取消收藏" : "收藏"}
          </button>
          <button className="secondary-button" type="button" onClick={() => onEditComment(video)}>
            <Star size={15} aria-hidden="true" />
            备注
          </button>
        </div>
        <div className="library-detail-actions-manage">
          <button className="secondary-button" type="button" onClick={() => onEditTags(video)}>
            <Tags size={15} aria-hidden="true" />标签
          </button>
          <button className="secondary-button" type="button" onClick={() => onEditActors(video)}>
            <UserRound size={15} aria-hidden="true" />演员
          </button>
          <button
            className="secondary-button"
            type="button"
            disabled={!canScrape}
            title={scrapeDisabledReason || (scrapeState === "scraped" ? "重新抓取并覆盖同目录 NFO/图片" : "为这部影片抓取 NFO、海报和剧照")}
            onClick={() => onScrape(video)}
          >
            <Sparkles size={15} aria-hidden="true" />
            {scrapeState === "scraped" ? "重新刮削" : "刮削"}
          </button>
          <button
            className="secondary-button"
            type="button"
            disabled={!canReveal}
            title={canReveal ? "打开所在文件夹" : "这个媒体库还没有配置本机路径"}
            onClick={() => onReveal(video)}
          >
            <FolderOpen size={15} aria-hidden="true" />所在文件夹
          </button>
          <button className="secondary-button" type="button" onClick={() => onRename(video)}>
            <Pencil size={15} aria-hidden="true" />重命名
          </button>
          <button className="secondary-button" type="button" onClick={() => onMarkCompleted(video, !card.progress?.completed)}>
            <CheckCircle2 size={15} aria-hidden="true" />
            {card.progress?.completed ? "标记为没看完" : "标记为看完"}
          </button>
          <button className="secondary-button" type="button" disabled={!card.progress} onClick={() => onResetProgress(video)}>
            <RefreshCw size={15} aria-hidden="true" />清除进度
          </button>
          <button className="secondary-button is-danger" type="button" onClick={() => onDelete(video)}>
            <Trash2 size={15} aria-hidden="true" />删除
          </button>
        </div>
      </footer>
    </>
  );
}

export function LibraryDetailDrawer({ card, ...props }: LibraryDetailDrawerProps) {
  return (
    <ModalDialog
      ariaLabel="影片详情"
      as="section"
      backdropClassName="library-detail-backdrop"
      className="library-detail-surface"
      onClose={props.onClose}
      open={Boolean(card)}
    >
      {card ? <LibraryDetailContent card={card} {...props} /> : null}
    </ModalDialog>
  );
}
