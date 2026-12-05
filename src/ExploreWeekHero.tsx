import { ChevronRight, Info, Play, PlayCircle, RotateCcw, Shuffle, Sparkles, X } from "lucide-react";

import { HomeCardThumbnail } from "./HomeVideoCards";
import { RatingChip, TagChips } from "./MetadataChips";
import { formatTime } from "./playerFormatUtils";
import type { HomeVideoCard, PlaybackProgress, VideoItem } from "./playerTypes";
import { extractFilenameAvid } from "./videoAvidCore.mjs";
import type { ExploreWeekMomentum, WatchActivityRange } from "./watchActivityInsights";

type WatchActivityRangeOption = {
  value: WatchActivityRange;
  label: string;
};

type ExploreWeekHeroProps = {
  momentum: ExploreWeekMomentum;
  range: WatchActivityRange;
  rangeOptions: WatchActivityRangeOption[];
  continueVideo: VideoItem | null;
  continueProgress: PlaybackProgress | null;
  continueCount: number;
  rewatchVideo: VideoItem | null;
  rewatchCount: number;
  unwatchedCount: number;
  videoCount: number;
  drawnCard?: HomeVideoCard | null;
  formatDuration: (seconds: number) => string;
  onOpenVideo: (video: VideoItem) => void;
  onRewatchVideo: (video: VideoItem) => void;
  onShowContinueList: () => void;
  onShowRewatchList: () => void;
  onDrawUnwatched: () => void;
  onClearDrawnVideo?: () => void;
  onThumbnailError?: (videoId: string) => void;
  onRangeChange: (range: WatchActivityRange) => void;
};

function displayVideoName(name: string) {
  const extensionIndex = name.lastIndexOf(".");
  return extensionIndex > 0 ? name.slice(0, extensionIndex) : name;
}

function formatDelta(deltaRatio: number | null) {
  if (deltaRatio === null) return null;
  const percent = Math.round(deltaRatio * 100);
  if (percent === 0) return "持平";
  return `${percent > 0 ? "+" : ""}${percent}%`;
}

function formatProgressPercent(progress: PlaybackProgress | null, videoDuration?: number) {
  if (!progress || !Number.isFinite(progress.currentTime)) return null;
  const duration = progress.duration > 0 ? progress.duration : (videoDuration ?? 0);
  if (!(duration > 0)) return null;
  return Math.min(100, Math.max(1, Math.round((progress.currentTime / duration) * 100)));
}

/**
 * 探索概览首屏：最近 7 天摘要 + 三个可执行动作 + 时间线范围。
 *
 * 首屏不再把"最近入库"放在最前面，而是先回答"最近我看了什么、现在能做什么"。
 */
export function ExploreWeekHero({
  momentum,
  range,
  rangeOptions,
  continueVideo,
  continueProgress,
  continueCount,
  rewatchVideo,
  rewatchCount,
  unwatchedCount,
  videoCount,
  drawnCard = null,
  formatDuration,
  onOpenVideo,
  onRewatchVideo,
  onShowContinueList,
  onShowRewatchList,
  onDrawUnwatched,
  onClearDrawnVideo,
  onThumbnailError,
  onRangeChange,
}: ExploreWeekHeroProps) {
  const current = momentum.current;
  const previous = momentum.previous;
  const hasCurrentActivity = current.watchedSeconds > 0 || current.activeDays > 0;
  const deltaLabel = formatDelta(momentum.watchedSecondsDeltaRatio);
  const deltaTone = momentum.watchedSecondsDeltaRatio === null
    ? "is-flat"
    : momentum.watchedSecondsDeltaRatio > 0
      ? "is-up"
      : momentum.watchedSecondsDeltaRatio < 0
        ? "is-down"
        : "is-flat";
  const continuePercent = formatProgressPercent(continueProgress, continueVideo?.duration ?? 0);
  const hasFilms = videoCount > 0;

  return (
    <>
      <header className="explore-overview-hero explore-week-hero">
        <div>
          <span className="explore-overview-eyebrow">Private viewing archive</span>
          <h1>私人放映日志</h1>
          <p className="explore-week-sentence">
            {hasCurrentActivity ? (
              <>
                <span>近 7 天：</span>
                <strong>{formatDuration(current.watchedSeconds)}</strong>
                <span> · 看完 </span>
                <strong>{current.completedVideoCount}</strong>
                <span> 部 · 活跃 </span>
                <strong>{current.activeDays}</strong>
                <span> 天</span>
              </>
            ) : (
              "最近 7 天还没有观看记录，从下面的动作开始就能留下第一条。"
            )}
            {momentum.streakDays >= 2 ? <span className="explore-week-streak">连续 {momentum.streakDays} 天</span> : null}
          </p>
          <p className="explore-week-compare">
            {deltaLabel ? (
              <>
                较前 7 天 <strong className={deltaTone}>{deltaLabel}</strong>
                <span> · 前 7 天 {formatDuration(previous.watchedSeconds)}</span>
              </>
            ) : (
              "前 7 天没有可比较的观看时长；这一周的会被记在这里，下一周就能看到变化。"
            )}
          </p>
        </div>
        <div className="explore-overview-period" aria-label="时间线范围">
          <span>时间线范围</span>
          <div className="watch-activity-segment" role="group" aria-label="时间线范围">
            {rangeOptions.map((option) => (
              <button
                className={range === option.value ? "active" : ""}
                key={option.value}
                type="button"
                onClick={() => onRangeChange(option.value)}
                aria-pressed={range === option.value}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>
      </header>

      <div className="explore-week-actions" role="group" aria-label="接下来可以做什么">
        <div className={`explore-action-card is-continue${!continueCount || !continueVideo ? " is-disabled" : ""}${continueCount > 1 ? " has-more" : ""}`}>
          <button
            className="explore-action-main"
            type="button"
            disabled={!continueCount || !continueVideo}
            title={continueVideo ? `继续《${displayVideoName(continueVideo.name)}》` : undefined}
            onClick={() => { if (continueVideo) onOpenVideo(continueVideo); }}
          >
            <span className="explore-action-icon" aria-hidden="true"><PlayCircle size={18} /></span>
            <span className="explore-action-copy">
              <small>继续观看</small>
              <strong>
                {continueVideo
                  ? `继续《${displayVideoName(continueVideo.name)}》`
                  : hasFilms ? "没有未看完的影片" : "片库还是空的"}
              </strong>
              <span>
                {continueVideo && continuePercent !== null
                  ? `上次看到 ${continuePercent}%${continueCount > 1 ? ` · 还有 ${continueCount - 1} 部没看完` : ""}`
                  : hasFilms ? "打开一部影片后会在这里接着看" : "先添加一个媒体库"}
              </span>
            </span>
            <ChevronRight className="explore-action-arrow" size={16} aria-hidden="true" />
          </button>
          {continueCount > 1 ? (
            <button
              className="explore-action-more"
              type="button"
              aria-label={`查看全部 ${continueCount} 部未看完`}
              onClick={onShowContinueList}
            >
              全部 {continueCount}
            </button>
          ) : null}
        </div>

        <div className={`explore-action-card is-rewatch${!rewatchCount || !rewatchVideo ? " is-disabled" : ""}${rewatchCount > 1 ? " has-more" : ""}`}>
          <button
            className="explore-action-main"
            type="button"
            disabled={!rewatchCount || !rewatchVideo}
            title={rewatchVideo ? `重温《${displayVideoName(rewatchVideo.name)}》` : undefined}
            onClick={() => { if (rewatchVideo) onRewatchVideo(rewatchVideo); }}
          >
            <span className="explore-action-icon" aria-hidden="true"><RotateCcw size={18} /></span>
            <span className="explore-action-copy">
              <small>重温</small>
              <strong>
                {rewatchVideo
                  ? `重温《${displayVideoName(rewatchVideo.name)}》`
                  : "还没有可重温的影片"}
              </strong>
              <span>
                {rewatchVideo
                  ? `看完超过 30 天${rewatchCount > 1 ? ` · 共 ${rewatchCount} 部` : ""}`
                  : "看完满 30 天后会出现在这里"}
              </span>
            </span>
            <ChevronRight className="explore-action-arrow" size={16} aria-hidden="true" />
          </button>
          {rewatchCount > 1 ? (
            <button
              className="explore-action-more"
              type="button"
              aria-label={`查看全部 ${rewatchCount} 部可重温`}
              onClick={onShowRewatchList}
            >
              全部 {rewatchCount}
            </button>
          ) : null}
        </div>

        <div className={`explore-action-card is-draw${!unwatchedCount ? " is-disabled" : ""}${drawnCard ? " is-drawn" : ""}`}>
          <button
            className="explore-action-main"
            type="button"
            disabled={!unwatchedCount}
            onClick={onDrawUnwatched}
          >
            <span className="explore-action-icon" aria-hidden="true"><Shuffle size={18} /></span>
            <span className="explore-action-copy">
              <small>随机探索</small>
              <strong>{unwatchedCount > 0 ? `${unwatchedCount} 部没有播放记录` : hasFilms ? "所有影片都有播放记录" : "还没有可抽的影片"}</strong>
              <span>{hasFilms ? (drawnCard ? "已为你抽中一部，点击可再抽" : "从片库里随机抽一部先看封面与资料") : "先添加一个媒体库"}</span>
            </span>
            <ChevronRight className="explore-action-arrow" size={16} aria-hidden="true" />
          </button>
        </div>
      </div>

      {drawnCard ? (
        <section className="explore-draw-preview" aria-label="随机抽中的未看影片">
          <button
            className="explore-draw-media"
            type="button"
            onClick={() => onOpenVideo(drawnCard.video)}
            aria-label={`播放《${displayVideoName(drawnCard.video.name)}》`}
          >
            <HomeCardThumbnail
              card={drawnCard}
              onThumbnailError={onThumbnailError ?? (() => undefined)}
            />
            <span className="explore-draw-play-badge" aria-hidden="true">
              <Play size={16} fill="currentColor" />
            </span>
          </button>
          <div className="explore-draw-copy">
            <div className="explore-draw-meta-row">
              <span className="explore-draw-eyebrow">
                <Sparkles size={13} aria-hidden="true" />
                今日盲盒推荐
              </span>
              {extractFilenameAvid(drawnCard.video.name) ? (
                <span className="explore-draw-pill">{extractFilenameAvid(drawnCard.video.name)}</span>
              ) : null}
              {drawnCard.video.duration ? (
                <span className="explore-draw-pill">{formatTime(drawnCard.video.duration)}</span>
              ) : null}
              {drawnCard.mediaRootLabel ? (
                <span className="explore-draw-pill">{drawnCard.mediaRootLabel}</span>
              ) : null}
            </div>
            <h3>{displayVideoName(drawnCard.video.name)}</h3>
            {drawnCard.actorTags?.length || drawnCard.tags?.length || drawnCard.systemTags?.length || typeof drawnCard.rating === "number" ? (
              <div className="explore-draw-tags">
                <TagChips
                  actorTags={drawnCard.actorTags}
                  compact
                  limit={5}
                  systemTags={drawnCard.systemTags}
                  tags={drawnCard.tags ?? []}
                />
                <RatingChip rating={drawnCard.rating} comment={drawnCard.ratingComment} />
              </div>
            ) : null}
          </div>
          <div className="explore-draw-actions">
            <button
              className="primary-button"
              type="button"
              onClick={() => onOpenVideo(drawnCard.video)}
            >
              <Play size={16} fill="currentColor" aria-hidden="true" />
              立即播放
            </button>
            <button
              className="secondary-button"
              type="button"
              disabled={unwatchedCount <= 1}
              onClick={onDrawUnwatched}
            >
              <Shuffle size={15} aria-hidden="true" />
              换一张
            </button>
            {onClearDrawnVideo ? (
              <button
                className="icon-button explore-draw-close"
                type="button"
                aria-label="收起抽签预览"
                title="收起"
                onClick={onClearDrawnVideo}
              >
                <X size={16} aria-hidden="true" />
              </button>
            ) : null}
          </div>
        </section>
      ) : null}
    </>
  );
}

/**
 * 统计口径说明：数字必须能解释，否则用户一旦发现对不上就不会再信这一页。
 * 用 `<details>` 就地展开，不弹窗、不遮挡时间线。
 */
export function ExploreMetricNotes() {
  return (
    <details className="explore-metric-notes">
      <summary><Info size={14} aria-hidden="true" />这些数字怎么算</summary>
      <ul>
        <li>观看时长按本机与投屏实际播放的内容时长累计，不是墙钟时间；后台播放按实际推进计入，拖动进度不计，倍速播放按内容时长计，同一段重看会再次累计。</li>
        <li>播放次数按开始播放的会话计，同一部影片连续播放只算一次；只播几秒就关掉也会算一次。</li>
        <li>完成按播放到结尾或手动标记“已看完”计次；重复完成会重复计次，“看完 N 部”按影片去重。</li>
        <li>活跃日指当天有任意观看记录；首屏固定比较最近 7 天与此前 7 天。</li>
        <li>时间线范围只影响时间线、本期标签和近期新增数量；下方“累计观看排行”是全库累计档案，不随范围变化。</li>
        <li>标签与演员排行按观看时长归属；一部影片的多个标签会各自计入，合计可能大于总时长。</li>
      </ul>
    </details>
  );
}
