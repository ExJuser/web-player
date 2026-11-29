import { ArrowLeft, ArrowUpRight, Check, Clapperboard, Clock3, EyeOff, Film, History, ImageMinus, ImagePlus, Pencil, Play, PlayCircle, Rocket, Search, Shuffle, Sparkles, Upload, UserRound, X } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { resolveActorGender, type ActorGender } from "../shared/actorProfileMetadata.mjs";
import { buildActorCareer, type ActorCareerSummary } from "./actorCareer";
import { sortActorCollaborators, summarizeActorCollaborations, summarizeActorDirectorCollaborations, type ActorCollaborationIndex, type ActorCollaborationSort } from "./actorCollaboration";
import { filterAndSortActors, selectActorCoverVideo, sortActorVideos, type ActorSort, type ActorVideoSort } from "./actorDiscovery";
import { buildActorProfileFacts, isActorBrowsable, type ActorInsight, type ActorProfileFact } from "./actorUtils";
import type { ActorProfileSyncState } from "./amaneActorDirectory";
import { amaneActorSourceNames, useAmaneActorProfile } from "./amaneActorProfile";
import { BatchActorAssignDialog } from "./BatchActorAssignDialog";
import { ControlSelect } from "./ControlSelect";
import { DeleteConfirmDialog } from "./DeleteConfirmDialog";
import { RatingChip, TagChips } from "./MetadataChips";
import { createAmaneActorCoverUrl, readActorCover } from "./playerStorage";
import type { ActorProfile, ActorProfileStore, VideoCommentStore, VideoItem, VideoScoreStore, VideoStats, VideoStatsStore, VideoTagStore } from "./playerTypes";
import { createVideoStatsKey } from "./playerUiState";
import { refreshThumbnailVariant } from "./thumbnailScheduler";
import { useVideoThumbnail } from "./useVideoThumbnail";

const actorListBatchSize = 24;
const actorDiscoveryStoragePrefix = "local-web-player-actor-discovery";
const actorVideoPageSize = 12;
const collaborationInitialCount = 8;
const collaborationBatchSize = 24;
const unresolvedBatchSize = 24;
const maxRecentActorCount = 96;
const maxRecentCoverCount = 3;

type ActorCollaborationGenderFilter = "all" | ActorGender;

type ActorDiscoveryState = {
  scope: string;
  dateKey: string;
  batch: number;
  recentActorIds: string[];
  recentCoverVideoIds: Record<string, string[]>;
};

function getActorDiscoveryDateKey(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function getActorDiscoveryScope(libraryId: string | null) {
  return libraryId ?? "all";
}

function readActorDiscoveryState(scope: string, dateKey: string): ActorDiscoveryState {
  const fallback = { scope, dateKey, batch: 0, recentActorIds: [], recentCoverVideoIds: {} };
  if (typeof window === "undefined") return fallback;
  try {
    const parsed = JSON.parse(window.sessionStorage.getItem(`${actorDiscoveryStoragePrefix}:${scope}`) ?? "null") as Partial<ActorDiscoveryState> | null;
    if (!parsed || parsed.scope !== scope || parsed.dateKey !== dateKey) return fallback;
    return {
      scope,
      dateKey,
      batch: Number.isInteger(parsed.batch) && Number(parsed.batch) >= 0 ? Number(parsed.batch) : 0,
      recentActorIds: Array.isArray(parsed.recentActorIds) ? parsed.recentActorIds.filter((id): id is string => typeof id === "string").slice(0, maxRecentActorCount) : [],
      recentCoverVideoIds: parsed.recentCoverVideoIds && typeof parsed.recentCoverVideoIds === "object"
        ? Object.fromEntries(Object.entries(parsed.recentCoverVideoIds).map(([actorId, videoIds]) => [
          actorId,
          Array.isArray(videoIds) ? videoIds.filter((id): id is string => typeof id === "string").slice(0, maxRecentCoverCount) : [],
        ]))
        : {},
    };
  } catch {
    return fallback;
  }
}

function hasNamedVideoArtwork(video: VideoItem) {
  return Boolean(video.posterFile || video.posterUrl || video.fanartFile || video.fanartUrl || video.thumbFile || video.thumbUrl);
}

type ActorDashboardSectionProps = {
  actors: ActorInsight[];
  /** 影片级演员表的两两合作索引；由 `buildActorInsights` 与演员归属同一遍扫描产出。 */
  collaborationByActor: ActorCollaborationIndex;
  /** 影片 id → 导演显示名；合作导演与"按导演看全部作品"都靠它。 */
  directorsByVideoId: Readonly<Record<string, string[] | undefined>>;
  /** 影片 id → 厂牌原值；生涯区块的「厂牌偏好」靠它。 */
  studiosByVideoId: Readonly<Record<string, string | undefined>>;
  /** 跳出演员页：到片库只看这位导演的作品（写进 URL，可刷新可分享）。 */
  onOpenDirectorInLibrary: (director: { key: string; name: string }) => void;
  unresolvedVideos: VideoItem[];
  selectedActorId: string | null;
  onSelectActor: (actorId: string | null) => void;
  onOpenVideo: (video: VideoItem) => void;
  onEditVideoActors: (video: VideoItem) => void;
  onScrapeVideoMetadata?: (video: VideoItem) => void;
  onThumbnailError: (videoId: string) => void;
  libraryId: string | null;
  actorCoverVersions: Record<string, number>;
  actorCoverPendingAction: string | null;
  videoComments: VideoCommentStore;
  videoScores: VideoScoreStore;
  videoStats: VideoStatsStore;
  videoTags: VideoTagStore;
  systemVideoTags: VideoTagStore;
  /** 当前收藏集合：档案首屏的「收藏」统计按演员名下影片计算。 */
  favoriteVideoIds: ReadonlySet<string>;
  formatDuration: (seconds: number) => string;
  formatRelativeTime: (timestamp: number) => string;
  onSetActorCover: (actorId: string, video: VideoItem) => void;
  onUploadActorCover: (actorId: string, file: File) => void;
  onRemoveActorCover: (actorId: string) => void;
  /** 全部演员资料：批量指定弹窗需要搜索不在当前页的演员。 */
  actorProfiles: ActorProfileStore;
  /** Amane 演员资料（性别/身高/三围）的同步状态；只用于说明与重试，不阻塞浏览。 */
  actorProfileSync?: ActorProfileSyncState;
  onRefreshActorProfiles?: () => void;
  /** 把多部影片一次归到同一位演员；返回真正写入的影片数（0 表示没有可写的演员或保存失败）。 */
  onAssignActorsToVideos: (videoIds: string[], actorIds: string[], newActorName?: string) => Promise<number>;
  /**
   * 从播放器点演员名进来时的「返回播放」出口；从探索概览直接进来时为空。
   * 不放在 URL 里由 App 负责，这里只负责渲染入口。
   */
  returnToPlayer?: (() => void) | null;
};

/** 演员卡片/档案首屏的三态口径：未看、看完、在看。 */
function describeActorWatchState(watched: "unwatched" | "inProgress" | "completed") {
  if (watched === "unwatched") return "未看";
  if (watched === "completed") return "已看完";
  return "在看";
}

function describeCollaborationGender(gender: ActorGender) {
  if (gender === "female") return "女演员";
  if (gender === "male") return "男演员";
  return "性别未收录";
}

/** 演员档案与待归档页共用的影片元信息行；待归档页没有播放记录，就不占那一行。 */
function ActorVideoMetadata({
  tags,
  systemTags,
  rating,
  comment,
  stats,
  lastWatchedAt,
  formatDuration,
  formatRelativeTime,
}: {
  tags: string[];
  systemTags?: string[];
  rating?: number;
  comment?: string;
  stats?: VideoStats;
  lastWatchedAt?: number | null;
  formatDuration: (seconds: number) => string;
  formatRelativeTime: (timestamp: number) => string;
}) {
  const hasRating = typeof rating === "number" || Boolean(comment?.trim());
  return (
    <span className="actor-video-metadata">
      <span className="actor-video-rating-tags">
        {hasRating ? <RatingChip rating={rating} comment={comment} /> : <span className="rating-chip actor-video-empty-chip">暂无评分</span>}
        {tags.length ? <TagChips tags={tags} systemTags={systemTags} limit={8} compact /> : <span className="tag-chip-row compact"><span className="tag-chip actor-video-empty-chip">暂无标签</span></span>}
      </span>
      <span className="actor-video-playback-stats">
        <small title={`播放次数：${stats?.playCount ?? 0}`}><Play size={13} /> {stats?.playCount ?? 0} 次播放</small>
        <small title={`累计播放时长：${formatDuration(stats?.totalPlayedSeconds ?? 0)}`}><Clock3 size={13} /> {formatDuration(stats?.totalPlayedSeconds ?? 0)}</small>
        <small title={`发射次数：${stats?.emissionCount ?? 0}`}><Rocket size={13} /> {stats?.emissionCount ?? 0} 次</small>
        {lastWatchedAt !== undefined ? (
          <small title={`上次播放：${lastWatchedAt ? formatRelativeTime(lastWatchedAt) : "暂无"}`}><History size={13} /> {lastWatchedAt ? `上次 ${formatRelativeTime(lastWatchedAt)}` : "暂无播放"}</small>
        ) : null}
      </span>
    </span>
  );
}

function ActorVideoCover({ video, onThumbnailError, badge }: { video: VideoItem; onThumbnailError: (videoId: string) => void; badge?: ReactNode }) {
  const { url } = useVideoThumbnail(video);
  return (
    <span className={`actor-cover ${url ? "has-image" : ""} ${url && !hasNamedVideoArtwork(video) ? "generated-thumbnail" : ""}`}>
      {url ? (
        <img src={url} alt="" decoding="async" loading="lazy" draggable={false} onError={() => onThumbnailError(video.id)} />
      ) : <Film size={28} />}
      {badge}
    </span>
  );
}

function StoredActorCover({ actor, fallbackVideo, libraryId, onAvailabilityChange, onThumbnailError, version }: { actor: Pick<ActorProfile, "id" | "name" | "amaneActorId" | "amaneHasImage" | "updatedAt">; fallbackVideo: VideoItem; libraryId: string | null; onAvailabilityChange: (actorId: string, isAvailable: boolean) => void; onThumbnailError: (videoId: string) => void; version: number }) {
  const actorId = actor.id;
  const [coverUrl, setCoverUrl] = useState<string | null>(null);
  const [hasResolvedCover, setHasResolvedCover] = useState(false);
  const [amaneImageFailed, setAmaneImageFailed] = useState(false);
  const amaneCoverUrl = actor.amaneHasImage ? createAmaneActorCoverUrl(actor.amaneActorId ?? 0, actor.updatedAt) : null;
  const useAmaneCover = Boolean(amaneCoverUrl && !amaneImageFailed);
  const { url: fallbackThumbnailUrl } = useVideoThumbnail(useAmaneCover ? null : fallbackVideo);

  useEffect(() => {
    let isCancelled = false;
    let nextUrl: string | null = null;
    setCoverUrl(null);
    setHasResolvedCover(false);
    void readActorCover(libraryId, actorId).then((cover) => {
      if (isCancelled) return;
      onAvailabilityChange(actorId, Boolean(cover));
      setHasResolvedCover(true);
      if (!cover) return;
      nextUrl = URL.createObjectURL(cover);
      setCoverUrl(nextUrl);
    }).catch(() => {
      if (!isCancelled) {
        onAvailabilityChange(actorId, false);
        setHasResolvedCover(true);
      }
    });
    return () => {
      isCancelled = true;
      if (nextUrl) URL.revokeObjectURL(nextUrl);
    };
  }, [actorId, libraryId, onAvailabilityChange, version]);

  // 演员资料刷新或换成另一个演员时，允许重新尝试之前失败过的 Amane 头像。
  useEffect(() => {
    setAmaneImageFailed(false);
  }, [actorId, actor.amaneActorId, actor.amaneHasImage, actor.updatedAt]);

  const source: "stored" | "amane" | "artwork" | "generated" | null = coverUrl
    ? "stored"
    : useAmaneCover
      ? "amane"
      : fallbackThumbnailUrl
        ? hasNamedVideoArtwork(fallbackVideo) ? "artwork" : "generated"
        : null;
  const visibleCoverUrl = source === "stored"
    ? coverUrl
    : source === "amane"
      ? amaneCoverUrl
      : fallbackThumbnailUrl;
  const sourceLabel = source === "stored" ? "独立封面" : source === "amane" ? "Amane 封面" : "自动封面";

  return <span className={`actor-cover ${visibleCoverUrl ? "has-image" : ""} ${source ? `source-${source}` : ""} ${source === "generated" ? "generated-thumbnail" : ""}`}>
    {visibleCoverUrl ? <img src={visibleCoverUrl} alt="" decoding="async" loading="lazy" draggable={false} onError={() => {
      if (source === "stored") {
        setCoverUrl(null);
        onAvailabilityChange(actorId, false);
      } else if (source === "amane") {
        // Amane 头像加载失败时回到影片缩略图，不能把影片缩略图也记成失败。
        setAmaneImageFailed(true);
      } else {
        onThumbnailError(fallbackVideo.id);
      }
    }} /> : <UserRound size={32} aria-label={`${actor.name}暂无封面`} />}
    {visibleCoverUrl && (hasResolvedCover || source === "amane") ? <small className={`actor-cover-source${source === "stored" ? " stored" : source === "amane" ? " amane" : " automatic"}`}>{sourceLabel}</small> : null}
  </span>;
}

function ActorCreditStrip({ entry, formatDuration, formatRelativeTime }: {
  entry: ActorInsight;
  formatDuration: (seconds: number) => string;
  formatRelativeTime: (timestamp: number) => string;
}) {
  return (
    <span className="actor-credit-strip" aria-label={`${entry.actor.name}观看统计`}>
      <span><small>影片</small><strong>{entry.videos.length}</strong></span>
      <span><small>未看</small><strong>{entry.stats.unwatchedCount}</strong></span>
      <span><small>看完</small><strong>{entry.stats.completedCount}</strong></span>
      <span><small>时长</small><strong>{formatDuration(entry.stats.totalPlayedSeconds)}</strong></span>
      <span><small>最近</small><strong>{entry.stats.lastWatchedAt ? formatRelativeTime(entry.stats.lastWatchedAt) : "暂无"}</strong></span>
    </span>
  );
}

type ActorDossierCell = { key: string; label: string; value: string; unit?: string };
type ActorDossierGroup = { key: string; label: string; cells: ActorDossierCell[] };

/**
 * 档案资料按"身体 / 档案"两组排，而不是 8 个等宽格。
 *
 * 三围本来是一组数据（胸围·腰围·臀围），摊成三格既占宽度又读不出关系；
 * 这里合成一格 92 · 59 · 89，缺项时退回单项，避免只剩数字没有量纲。
 */
function buildActorDossierGroups(
  profile: Pick<ActorProfile, "bust" | "waist" | "hip">,
  facts: ActorProfileFact[],
): ActorDossierGroup[] {
  const factByKey = new Map(facts.map((fact) => [fact.key, fact]));
  const bodyCells: ActorDossierCell[] = [];
  const height = factByKey.get("height");
  if (height) {
    // 身高事实自带 " cm"，与三围合成一格后把量纲拆出来，让两行的单位同样小一号。
    const heightMatch = /^(\d+(?:\.\d+)?)\s*cm$/u.exec(height.value);
    bodyCells.push(heightMatch
      ? { key: "height", label: "身高", value: heightMatch[1], unit: "cm" }
      : { key: "height", label: "身高", value: height.value });
  }
  const measurements = [profile.bust, profile.waist, profile.hip]
    .filter((value): value is number => typeof value === "number" && value > 0);
  if (measurements.length >= 2) {
    bodyCells.push({ key: "measurements", label: "三围", value: measurements.join(" · "), unit: "cm" });
  } else if (measurements.length === 1) {
    const label = profile.bust ? "胸围" : profile.waist ? "腰围" : "臀围";
    bodyCells.push({ key: "measurements", label, value: String(measurements[0]), unit: "cm" });
  }
  const cup = factByKey.get("cup");
  if (cup) bodyCells.push({ key: "cup", label: "罩杯", value: cup.value });

  const archiveCells: ActorDossierCell[] = (["age", "birthday", "birthplace"] as const)
    .map((key) => factByKey.get(key))
    .filter((fact): fact is ActorProfileFact => Boolean(fact))
    .map((fact) => ({ key: fact.key, label: fact.label, value: fact.value }));

  const groups: ActorDossierGroup[] = [];
  if (bodyCells.length) groups.push({ key: "body", label: "身体", cells: bodyCells });
  if (archiveCells.length) groups.push({ key: "archive", label: "档案", cells: archiveCells });
  return groups;
}

/**
 * 演员页的人物简介：Amane 的 `overview`（日文百科原文，不做机翻）+ `tagline` + 来源站链接。
 *
 * 简介不在演员目录里，得按 Amane 演员 id 单拉（见 `useAmaneActorProfile`）。缺简介是常态
 * ——男优九成没有——所以空态写成一句实话，而不是留一块空白让人以为加载失败。
 */
function ActorProfileIntro({ amaneActorId }: { amaneActorId?: number }) {
  const { status, profile, message } = useAmaneActorProfile(amaneActorId ?? null);
  const [isExpanded, setIsExpanded] = useState(false);
  if (!amaneActorId) return null;
  if (status === "loading") return <p className="actor-profile-intro is-loading">正在读取 Amane 人物简介…</p>;
  if (status === "error") return <p className="actor-profile-intro is-error">{message}</p>;
  const overview = profile?.overview?.trim() ?? "";
  const tagline = profile?.tagline?.trim() ?? "";
  const sources = Object.entries(profile?.sourceUrls ?? {}).slice(0, 4);
  if (!overview && !tagline) return <p className="actor-profile-intro is-empty">这位演员还没有公开的人物简介。</p>;
  const needsToggle = overview.length > 240;
  return (
    <div className="actor-profile-intro">
      {tagline ? <p className="actor-profile-intro-tagline">{tagline}</p> : null}
      {overview ? (
        <>
          <p className={`actor-profile-intro-text${needsToggle && !isExpanded ? " is-clamped" : ""}`}>{overview}</p>
          {needsToggle ? (
            <button type="button" className="actor-profile-intro-toggle" onClick={() => setIsExpanded((open) => !open)}>
              {isExpanded ? "收起简介" : "展开全文"}
            </button>
          ) : null}
        </>
      ) : null}
      {sources.length ? (
        <p className="actor-profile-intro-sources">
          资料来自
          {sources.map(([provider, url], index) => (
            <span key={provider}>
              {index ? " / " : " "}
              <a href={url} target="_blank" rel="noreferrer noopener">{amaneActorSourceNames[provider] ?? provider}</a>
            </span>
          ))}
        </p>
      ) : null}
    </div>
  );
}

/**
 * 生涯区块：发行年份分布 + 派生指标（峰值年、年均发行、评分/片长均值）+ 厂牌/导演偏好。
 *
 * 全是从本机数据派生的，所以对每个演员都有内容；没有发行日期的影片不画进柱状图，
 * 而是在右上角写明覆盖了多少部，避免"柱子和影片数对不上"。
 *
 * 布局刻意不给柱图留可拉伸的宽度：柱子固定 38px 一列、按年份自然排开，
 * 只有年数多到装不下才横向滚动。之前的 `flex: 1` 让三年的片子摊满整幅屏宽，
 * 三根细柱中间全是空气——看着像进度条，实际一个字都读不出来。
 */
function ActorCareerSection({ career, formatDuration, onOpenDirectorInLibrary }: {
  career: ActorCareerSummary;
  formatDuration: (seconds: number) => string;
  onOpenDirectorInLibrary: (director: { key: string; name: string }) => void;
}) {
  const hasYears = career.years.length > 0;
  const hasPreferences = career.topStudios.length > 0 || career.topDirectors.length > 0;
  if (!hasYears && !hasPreferences && career.averageScore === null && career.averageDurationSeconds === null) return null;
  const maxCount = hasYears ? Math.max(...career.years.map((bucket) => bucket.count), 1) : 1;
  const emptyYears = career.spanYears - career.activeYearCount;
  return (
    <section className="actor-career" aria-label="生涯">
      <div className="actor-section-heading">
        <div className="actor-section-heading-copy">
          <span className="actor-archive-eyebrow">生涯</span>
          <h2>{career.firstYear !== null ? `${career.firstYear} – ${career.lastYear} · ${career.spanYears} 年` : "发行年份未知"}</h2>
        </div>
        <p className="actor-career-coverage">
          {career.undatedCount
            ? `${career.datedCount} / ${career.datedCount + career.undatedCount} 部有发行日期`
            : career.datedCount ? "全部影片都有发行日期" : "还没有解析到发行日期"}
        </p>
      </div>
      <div className="actor-career-grid">
        {hasYears ? (
          <figure className="actor-career-chart">
            <div
              className="actor-career-years"
              role="img"
              aria-label={`按年发行量：${career.firstYear} 到 ${career.lastYear}，最多的一年 ${career.peakCount} 部`}
            >
              {career.years.map((bucket) => (
                <span
                  key={bucket.year}
                  className={`actor-career-year${bucket.count ? "" : " is-empty"}`}
                  title={`${bucket.year} 年 · ${bucket.count} 部`}
                >
                  <em>{bucket.count || ""}</em>
                  <i style={{ height: `${bucket.count ? Math.max(8, Math.round((bucket.count / maxCount) * 100)) : 4}%` }} />
                  <small>{bucket.year}</small>
                </span>
              ))}
            </div>
            <figcaption>
              每年发行量
              {emptyYears > 0 ? ` · ${career.spanYears} 年里有 ${emptyYears} 年空窗` : ""}
              {career.totalDurationSeconds !== null ? ` · 合计 ${formatDuration(career.totalDurationSeconds)}` : ""}
            </figcaption>
          </figure>
        ) : null}
        <dl className="actor-career-stats">
          <div>
            <dt>高产年</dt>
            <dd>
              {career.peakYear ?? "—"}
              {career.peakCount ? <small> · {career.peakCount} 部</small> : null}
            </dd>
          </div>
          <div>
            <dt>年均发行</dt>
            <dd>
              {career.averageYearlyCount === null ? "—" : career.averageYearlyCount.toFixed(1)}
              {career.averageYearlyCount === null ? null : <small> 部 / 年</small>}
            </dd>
          </div>
          <div>
            <dt>平均评分</dt>
            <dd>
              {career.averageScore === null ? "—" : career.averageScore.toFixed(1)}
              {career.scoredCount ? <small> · {career.scoredCount} 部</small> : null}
            </dd>
          </div>
          <div>
            <dt>平均片长</dt>
            <dd>
              {career.averageDurationSeconds === null ? "—" : formatDuration(career.averageDurationSeconds)}
              {career.timedCount ? <small> · {career.timedCount} 部</small> : null}
            </dd>
          </div>
        </dl>
      </div>
      {hasPreferences ? (
        <div className="actor-career-preferences">
          {career.topStudios.length ? (
            <div className="actor-career-preference-row">
              <span className="actor-profile-block-label">厂牌偏好</span>
              {career.topStudios.map((studio) => (
                <span className="actor-career-preference" key={studio.key} title={`${studio.label} · ${studio.count} 部`}>
                  {studio.label}<small>{studio.count}</small>
                </span>
              ))}
            </div>
          ) : null}
          {career.topDirectors.length ? (
            <div className="actor-career-preference-row">
              <span className="actor-profile-block-label">导演偏好</span>
              {career.topDirectors.map((director) => (
                <button
                  key={director.key}
                  type="button"
                  className="actor-career-preference is-action"
                  title={`在片库里查看 ${director.label} 的全部影片`}
                  onClick={() => onOpenDirectorInLibrary({ key: director.key, name: director.label })}
                >
                  {director.label}<small>{director.count}</small><ArrowUpRight size={12} />
                </button>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

/**
 * 首屏右侧的观影台账：一个进度（看完/在看/未看三段）、一个评分（点阵）、四个数字。
 *
 * 旧版两件事都做了两遍——右上角说一遍未看/在看/看完，下面统计轨再说一遍；
 * 这里只留一份，且用图形而不是纯文字回答"看了多少、评价如何"。
 */
function ActorProfileLedger({ entry, watchedCount, inProgressCount, averageRating, ratedCount, favoriteCount, formatDuration, formatRelativeTime }: {
  entry: ActorInsight;
  watchedCount: number;
  inProgressCount: number;
  averageRating: number | null;
  ratedCount: number;
  favoriteCount: number;
  formatDuration: (seconds: number) => string;
  formatRelativeTime: (timestamp: number) => string;
}) {
  const total = entry.videos.length;
  const completedCount = entry.stats.completedCount;
  const unwatchedCount = entry.stats.unwatchedCount;
  const lastWatchedAt = entry.stats.lastWatchedAt;
  const watchedPercent = total ? Math.round((watchedCount / total) * 100) : 0;
  const completedPercent = total ? (completedCount / total) * 100 : 0;
  const inProgressPercent = total ? (inProgressCount / total) * 100 : 0;
  const ratingValue = averageRating ?? 0;
  return (
    <aside className="actor-profile-ledger" aria-label="观影台账">
      <div className="actor-profile-ledger-block">
        <span className="actor-profile-ledger-label">观影进度</span>
        <div className="actor-profile-ledger-progress">
          <strong>{watchedCount}<span>/{total}</span></strong>
          {total ? (
            <div
              className="actor-profile-progress-track"
              role="progressbar"
              aria-label={`已看 ${watchedCount} 部，共 ${total} 部`}
              aria-valuemin={0}
              aria-valuemax={total}
              aria-valuenow={watchedCount}
            >
              <i className="is-completed" style={{ width: `${completedPercent}%` }} />
              <i className="is-in-progress" style={{ width: `${inProgressPercent}%` }} />
            </div>
          ) : null}
          <em>{watchedPercent}%</em>
        </div>
        <div className="actor-profile-progress-legend">
          <span className="is-completed">看完 <b>{completedCount}</b></span>
          <span className="is-in-progress">在看 <b>{inProgressCount}</b></span>
          <span className="is-unwatched">未看 <b>{unwatchedCount}</b></span>
        </div>
      </div>
      <div className="actor-profile-ledger-block">
        <span className="actor-profile-ledger-label">平均评分</span>
        <div className="actor-profile-ledger-rating">
          <strong className={averageRating === null ? "is-empty" : ""}>{averageRating === null ? "—" : averageRating.toFixed(1)}</strong>
          <span>/ 10</span>
          <div className="actor-profile-rating-dots" aria-hidden="true">
            {Array.from({ length: 10 }, (_, index) => {
              const filled = ratingValue - index;
              return <i key={index} className={filled >= 0.75 ? "is-full" : filled >= 0.25 ? "is-half" : ""} />;
            })}
          </div>
          <small className="actor-profile-ledger-hint">{ratedCount ? `${ratedCount} 部已评分` : "还没有评分"}</small>
        </div>
      </div>
      <dl className="actor-profile-ledger-stats">
        <div><dt>播放</dt><dd>{entry.stats.playCount}<small>次</small></dd></div>
        <div><dt>累计时长</dt><dd>{formatDuration(entry.stats.totalPlayedSeconds)}</dd></div>
        <div><dt>发射</dt><dd>{entry.stats.emissionCount}<small>次</small></dd></div>
        <div><dt>收藏</dt><dd>{favoriteCount}<small>部</small></dd></div>
      </dl>
      <p className="actor-profile-ledger-note">
        {lastWatchedAt ? `最近播放 ${formatRelativeTime(lastWatchedAt)}` : "还没有播放记录"}
        <span aria-hidden="true">·</span>
        {unwatchedCount ? `还有 ${unwatchedCount} 部没看` : "全部看过"}
      </p>
    </aside>
  );
}

/**
 * 首屏底部的胶片带：先排看过的（按最近播放），不足时用最近入库补齐。
 *
 * 档案页下半屏才是影片网格，这一条只负责"给一张脸之外再给几张画面"，
 * 缩略图仍走 useVideoThumbnail 登记，不另建清单。
 */
function buildActorRecentEntries(entry: ActorInsight, limit: number) {
  const hasPlayback = (lastWatchedAt: number | null) => typeof lastWatchedAt === "number" && lastWatchedAt > 0;
  const played = entry.videos
    .filter(({ lastWatchedAt }) => hasPlayback(lastWatchedAt))
    .sort((a, b) => (b.lastWatchedAt ?? 0) - (a.lastWatchedAt ?? 0));
  const recent = entry.videos
    .filter(({ lastWatchedAt }) => !hasPlayback(lastWatchedAt))
    .sort((a, b) => b.video.lastModified - a.video.lastModified);
  return [...played, ...recent].slice(0, limit);
}

function ActorProfileRecent({ entries, total, formatRelativeTime, onOpenVideo, onThumbnailError }: {
  entries: ReturnType<typeof buildActorRecentEntries>;
  total: number;
  formatRelativeTime: (timestamp: number) => string;
  onOpenVideo: (video: VideoItem) => void;
  onThumbnailError: (videoId: string) => void;
}) {
  if (!entries.length) return null;
  const hasPlayback = entries.some(({ lastWatchedAt }) => typeof lastWatchedAt === "number" && lastWatchedAt > 0);
  return (
    <div className="actor-profile-recent" role="group" aria-label={hasPlayback ? "最近播放" : "最近入库"}>
      <div className="actor-profile-recent-heading">
        <strong>{hasPlayback ? "最近播放" : "最近入库"}</strong>
        <small>{entries.length} / {total} 部</small>
      </div>
      <div className="actor-profile-recent-track">
        {entries.map(({ video, lastWatchedAt, watched }) => (
          <button
            className="actor-profile-recent-card"
            type="button"
            key={video.id}
            title={`打开 ${video.name}`}
            onClick={() => onOpenVideo(video)}
          >
            <ActorVideoCover
              video={video}
              onThumbnailError={onThumbnailError}
              badge={<span className={`actor-video-watch-badge is-${watched}`}>{describeActorWatchState(watched)}</span>}
            />
            <strong>{video.name}</strong>
            <small>{lastWatchedAt ? `上次 ${formatRelativeTime(lastWatchedAt)}` : `入档 ${formatRelativeTime(video.lastModified)}`}</small>
          </button>
        ))}
      </div>
    </div>
  );
}

export function ActorDashboardSection({
  actors,
  collaborationByActor,
  directorsByVideoId,
  studiosByVideoId,
  onOpenDirectorInLibrary,
  unresolvedVideos,
  selectedActorId,
  onSelectActor,
  onOpenVideo,
  onEditVideoActors,
  onScrapeVideoMetadata,
  onThumbnailError,
  libraryId,
  actorCoverVersions,
  actorCoverPendingAction,
  videoComments,
  videoScores,
  videoStats,
  videoTags,
  systemVideoTags,
  favoriteVideoIds,
  formatDuration,
  formatRelativeTime,
  onSetActorCover,
  onUploadActorCover,
  onRemoveActorCover,
  actorProfiles,
  onAssignActorsToVideos,
  actorProfileSync,
  onRefreshActorProfiles,
  returnToPlayer = null,
}: ActorDashboardSectionProps) {
  /** 列表只浏览非男性档案；`actors` 保持全量，直达男演员路由时详情页仍能打开。 */
  const browsableActors = useMemo(() => actors.filter((entry) => isActorBrowsable(entry.actor)), [actors]);
  const hiddenMaleActorCount = actors.length - browsableActors.length;
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<ActorSort>("explore");
  const [sortDirection, setSortDirection] = useState<"asc" | "desc">("desc");
  const [visibleActorCount, setVisibleActorCount] = useState(actorListBatchSize);
  const [visibleActorVideoCount, setVisibleActorVideoCount] = useState(actorVideoPageSize);
  const [visibleUnresolvedCount, setVisibleUnresolvedCount] = useState(unresolvedBatchSize);
  const [showUnresolved, setShowUnresolved] = useState(false);
  /** 待归档页的跨批次多选：批量指定一次处理一批，而不是逐部点。 */
  const [selectedUnresolvedIds, setSelectedUnresolvedIds] = useState<Set<string>>(() => new Set());
  const [isBatchAssignOpen, setIsBatchAssignOpen] = useState(false);
  const [isBatchAssigning, setIsBatchAssigning] = useState(false);
  const [actorCoverAvailability, setActorCoverAvailability] = useState<Record<string, boolean>>({});
  const [pendingCoverRemovalActorId, setPendingCoverRemovalActorId] = useState<string | null>(null);
  const actorDashboardRef = useRef<HTMLElement>(null);
  const actorVideoLoadMoreRef = useRef<HTMLDivElement>(null);
  const actorListLoadMoreRef = useRef<HTMLDivElement>(null);
  const unresolvedListLoadMoreRef = useRef<HTMLDivElement>(null);
  const collaborationLoadMoreRef = useRef<HTMLDivElement>(null);
  const filmographyRef = useRef<HTMLDivElement>(null);
  const actorCoverFileInputRef = useRef<HTMLInputElement>(null);
  const wasRemovingActorCoverRef = useRef(false);
  const discoveryScope = getActorDiscoveryScope(libraryId);
  const discoveryDateKey = getActorDiscoveryDateKey();
  const [discoveryState, setDiscoveryState] = useState(() => readActorDiscoveryState(discoveryScope, discoveryDateKey));
  const selected = actors.find((entry) => entry.actor.id === selectedActorId) ?? null;
  /**
   * 档案里的"只看未看"：卡片首屏已经用未看数回答"还有多少没看"，
   * 点进档案后必须能直接筛到那几部，否则数字只是装饰。
   */
  const [onlyUnwatched, setOnlyUnwatched] = useState(false);
  const [detailSort, setDetailSort] = useState<ActorVideoSort>("recent");
  const [activeTag, setActiveTag] = useState<string | null>(null);
  const [collaborationGender, setCollaborationGender] = useState<ActorCollaborationGenderFilter>("all");
  const [collaborationSort, setCollaborationSort] = useState<ActorCollaborationSort>("count");
  const [isCollaborationExpanded, setIsCollaborationExpanded] = useState(false);
  const [visibleCollaboratorCount, setVisibleCollaboratorCount] = useState(collaborationInitialCount);
  const [activeCollaboratorId, setActiveCollaboratorId] = useState<string | null>(null);
  const [activeDirectorKey, setActiveDirectorKey] = useState<string | null>(null);
  const collaborationSummary = useMemo(
    () => selected ? summarizeActorCollaborations({ actor: selected, actors, index: collaborationByActor }) : null,
    [actors, collaborationByActor, selected],
  );
  const directorCollaborationSummary = useMemo(
    () => selected ? summarizeActorDirectorCollaborations({ actor: selected, directorsByVideoId }) : null,
    [directorsByVideoId, selected],
  );
  const activeDirector = directorCollaborationSummary?.directors.find((director) => director.key === activeDirectorKey) ?? null;
  const activeDirectorVideoIds = useMemo(
    () => new Set(activeDirector?.sharedVideoIds ?? []),
    [activeDirector],
  );
  const activeCollaborator = collaborationSummary?.collaborators.find((collaborator) => collaborator.actor.id === activeCollaboratorId) ?? null;
  const activeCollaboratorVideoIds = useMemo(
    () => new Set(activeCollaborator?.sharedVideoIds ?? []),
    [activeCollaborator],
  );
  const selectedGender = resolveActorGender(selected?.actor);
  const collaborationGenderOrder: ActorGender[] = selectedGender === "male"
    ? ["female", "male", "unknown"]
    : selectedGender === "female"
      ? ["male", "female", "unknown"]
      : ["female", "male", "unknown"];
  const collaborationGenderSummaries = collaborationSummary
    ? collaborationGenderOrder.map((gender) => ({
      gender,
      label: describeCollaborationGender(gender),
      count: gender === "female" ? collaborationSummary.femaleCount : gender === "male" ? collaborationSummary.maleCount : collaborationSummary.unknownCount,
    }))
    : [];
  const collaborationGenderFilters: { value: ActorCollaborationGenderFilter; label: string; count: number }[] = collaborationSummary
    ? [
      { value: "all", label: "全部", count: collaborationSummary.totalCount },
      ...collaborationGenderSummaries
        .filter((summary) => summary.count > 0)
        .map((summary) => ({ value: summary.gender, label: summary.label, count: summary.count })),
    ]
    : [];
  const filteredCollaborators = useMemo(() => sortActorCollaborators(
    collaborationGender === "all"
      ? collaborationSummary?.collaborators ?? []
      : (collaborationSummary?.collaborators ?? []).filter((collaborator) => collaborator.gender === collaborationGender),
    collaborationSort,
  ), [collaborationGender, collaborationSort, collaborationSummary]);
  const visibleCollaborators = useMemo(
    () => filteredCollaborators.slice(0, visibleCollaboratorCount),
    [filteredCollaborators, visibleCollaboratorCount],
  );
  const selectedVideos = useMemo(() => {
    const entries = selected?.videos ?? [];
    return sortActorVideos(entries.filter((entry) => {
      if (onlyUnwatched && entry.watched !== "unwatched") return false;
      if (activeTag && !(videoTags[entry.video.id] ?? []).includes(activeTag)) return false;
      if (activeCollaboratorId && !activeCollaboratorVideoIds.has(entry.video.id)) return false;
      if (activeDirectorKey && !activeDirectorVideoIds.has(entry.video.id)) return false;
      return true;
    }), detailSort, videoScores);
  }, [activeCollaboratorId, activeCollaboratorVideoIds, activeDirectorKey, activeDirectorVideoIds, activeTag, detailSort, onlyUnwatched, selected?.videos, videoScores, videoTags]);
  const randomUnwatchedCandidates = useMemo(
    () => (selected?.videos ?? []).filter((entry) =>
      entry.watched === "unwatched"
      && (!activeCollaboratorId || activeCollaboratorVideoIds.has(entry.video.id))
      && (!activeDirectorKey || activeDirectorVideoIds.has(entry.video.id))),
    [activeCollaboratorId, activeCollaboratorVideoIds, activeDirectorKey, activeDirectorVideoIds, selected?.videos],
  );
  const selectedActorCoverVersion = selected ? actorCoverVersions[selected.actor.id] ?? 0 : 0;
  const handleActorCoverAvailabilityChange = useCallback((actorId: string, isAvailable: boolean) => {
    setActorCoverAvailability((availability) => availability[actorId] === isAvailable ? availability : { ...availability, [actorId]: isAvailable });
  }, []);

  const filteredActors = useMemo(() => filterAndSortActors({
    actors: browsableActors,
    discoveryBatch: discoveryState.batch,
    discoveryDateKey,
    discoveryScope,
    query,
    recentActorIds: discoveryState.recentActorIds,
    sort,
    sortDirection,
  }), [browsableActors, discoveryDateKey, discoveryScope, discoveryState.batch, discoveryState.recentActorIds, query, sort, sortDirection]);
  // 筛选/排序/探索批次变化时回到首批；总数变少时把已加载数量夹回可用范围。
  useEffect(() => setVisibleActorCount(actorListBatchSize), [discoveryState.batch, query, sort, sortDirection]);
  useEffect(() => {
    setVisibleActorCount((current) => Math.min(current, Math.max(actorListBatchSize, filteredActors.length)));
  }, [filteredActors.length]);
  useEffect(() => {
    if (showUnresolved) setVisibleUnresolvedCount(unresolvedBatchSize);
  }, [showUnresolved]);
  useEffect(() => {
    setVisibleUnresolvedCount((current) => Math.min(current, Math.max(unresolvedBatchSize, unresolvedVideos.length)));
  }, [unresolvedVideos.length]);
  useEffect(() => {
    if (discoveryState.scope === discoveryScope && discoveryState.dateKey === discoveryDateKey) return;
    setDiscoveryState(readActorDiscoveryState(discoveryScope, discoveryDateKey));
  }, [discoveryDateKey, discoveryScope, discoveryState.dateKey, discoveryState.scope]);
  useEffect(() => {
    try {
      window.sessionStorage.setItem(`${actorDiscoveryStoragePrefix}:${discoveryState.scope}`, JSON.stringify(discoveryState));
    } catch {
      // Storage can be unavailable in private or restricted browser contexts.
    }
  }, [discoveryState]);
  useEffect(() => {
    // 切换演员时把只属于上一位的临时浏览状态一起复位。
    setVisibleActorVideoCount(actorVideoPageSize);
    setOnlyUnwatched(false);
    setActiveTag(null);
    setPendingCoverRemovalActorId(null);
    setCollaborationGender("all");
    setCollaborationSort("count");
    setIsCollaborationExpanded(false);
    setVisibleCollaboratorCount(collaborationInitialCount);
    setActiveCollaboratorId(null);
    setActiveDirectorKey(null);
  }, [selected?.actor.id]);
  useEffect(() => {
    // 换性别筛选或排序时回到首批，避免沿用上一份名单的展开数量。
    setIsCollaborationExpanded(false);
    setVisibleCollaboratorCount(collaborationInitialCount);
  }, [collaborationGender, collaborationSort]);
  useEffect(() => {
    if (!activeCollaboratorId) return;
    if (collaborationSummary?.collaborators.some((collaborator) => collaborator.actor.id === activeCollaboratorId)) return;
    // 演员资料重算后原来的合作对象可能消失，筛选不能继续挂在已经不存在的 id 上。
    setActiveCollaboratorId(null);
  }, [activeCollaboratorId, collaborationSummary]);
  useEffect(() => {
    if (!activeDirectorKey) return;
    if (directorCollaborationSummary?.directors.some((director) => director.key === activeDirectorKey)) return;
    // 同一位导演的写法/影片集合可能随刮削结果变化，筛选不能挂在已经不存在的 key 上。
    setActiveDirectorKey(null);
  }, [activeDirectorKey, directorCollaborationSummary]);
  useEffect(() => {
    if (!activeCollaboratorId) return;
    filmographyRef.current?.scrollIntoView({ block: "start", inline: "nearest" });
  }, [activeCollaboratorId]);
  useEffect(() => {
    if (!activeDirectorKey) return;
    filmographyRef.current?.scrollIntoView({ block: "start", inline: "nearest" });
  }, [activeDirectorKey]);
  useEffect(() => {
    // 待归档卡片比播放列表大得多，进入时强刷一次，避免复用到播放列表遗留的低清 blob。
    if (showUnresolved) refreshThumbnailVariant();
  }, [showUnresolved]);
  useEffect(() => {
    if (showUnresolved) return;
    // 离开待归档页就收起选择与批量弹窗，避免下次进来带着上一次的选中项。
    setSelectedUnresolvedIds((current) => (current.size ? new Set<string>() : current));
    setIsBatchAssignOpen(false);
  }, [showUnresolved]);
  useLayoutEffect(() => {
    if (selectedActorId) actorDashboardRef.current?.scrollIntoView({ block: "start", inline: "nearest" });
  }, [selectedActorId]);
  useEffect(() => {
    if (!selected) return undefined;
    let isCancelled = false;
    void readActorCover(libraryId, selected.actor.id).then((cover) => {
      if (!isCancelled) handleActorCoverAvailabilityChange(selected.actor.id, Boolean(cover));
    }).catch(() => {
      if (!isCancelled) handleActorCoverAvailabilityChange(selected.actor.id, false);
    });
    return () => {
      isCancelled = true;
    };
  }, [handleActorCoverAvailabilityChange, libraryId, selected, selectedActorCoverVersion]);
  useEffect(() => {
    const isRemoving = actorCoverPendingAction?.startsWith("remove:") ?? false;
    if (wasRemovingActorCoverRef.current && !isRemoving) setPendingCoverRemovalActorId(null);
    wasRemovingActorCoverRef.current = isRemoving;
  }, [actorCoverPendingAction]);
  useEffect(() => setActorCoverAvailability({}), [libraryId]);
  useEffect(() => {
    const target = actorVideoLoadMoreRef.current;
    const videoCount = selectedVideos.length;
    if (!target || visibleActorVideoCount >= videoCount) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) setVisibleActorVideoCount((value) => Math.min(value + actorVideoPageSize, videoCount));
    }, { rootMargin: "240px 0px" });
    observer.observe(target);
    return () => observer.disconnect();
  }, [selectedVideos.length, visibleActorVideoCount]);
  useEffect(() => {
    const target = collaborationLoadMoreRef.current;
    const total = filteredCollaborators.length;
    if (!isCollaborationExpanded || !target || visibleCollaboratorCount >= total) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) setVisibleCollaboratorCount((value) => Math.min(value + collaborationBatchSize, total));
    }, { rootMargin: "240px 0px" });
    observer.observe(target);
    return () => observer.disconnect();
  }, [filteredCollaborators.length, isCollaborationExpanded, visibleCollaboratorCount]);
  useEffect(() => {
    const target = actorListLoadMoreRef.current;
    const total = filteredActors.length;
    if (!target || selectedActorId || showUnresolved || visibleActorCount >= total) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) setVisibleActorCount((value) => Math.min(value + actorListBatchSize, total));
    }, { rootMargin: "320px 0px" });
    observer.observe(target);
    return () => observer.disconnect();
  }, [filteredActors.length, selectedActorId, showUnresolved, visibleActorCount]);
  useEffect(() => {
    const target = unresolvedListLoadMoreRef.current;
    const total = unresolvedVideos.length;
    if (!target || !showUnresolved || visibleUnresolvedCount >= total) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) setVisibleUnresolvedCount((value) => Math.min(value + unresolvedBatchSize, total));
    }, { rootMargin: "320px 0px" });
    observer.observe(target);
    return () => observer.disconnect();
  }, [showUnresolved, unresolvedVideos.length, visibleUnresolvedCount]);
  const visibleActors = useMemo(() => filteredActors.slice(0, visibleActorCount), [filteredActors, visibleActorCount]);
  /** 本轮探索已经出现过的演员数；到满一轮后 showNextActorBatch 会重新开始计。 */
  const exploredActorCount = useMemo(() => {
    if (!browsableActors.length) return 0;
    return Math.min(new Set(discoveryState.recentActorIds).size, browsableActors.length);
  }, [browsableActors.length, discoveryState.recentActorIds]);
  const actorCoverSeed = `${discoveryScope}:${discoveryDateKey}:${sort === "explore" ? discoveryState.batch : 0}`;
  const visibleActorCards = useMemo(() => visibleActors.map((entry) => ({
    entry,
    coverVideo: selectActorCoverVideo(entry, actorCoverSeed, discoveryState.recentCoverVideoIds[entry.actor.id] ?? []),
  })), [actorCoverSeed, discoveryState.recentCoverVideoIds, visibleActors]);
  const visibleActorVideos = useMemo(
    () => selectedVideos.slice(0, visibleActorVideoCount),
    [selectedVideos, visibleActorVideoCount],
  );
  const visibleUnresolvedVideos = useMemo(
    () => unresolvedVideos.slice(0, visibleUnresolvedCount),
    [unresolvedVideos, visibleUnresolvedCount],
  );
  const showNextActorBatch = () => {
    setDiscoveryState((current) => {
      const shownActorIds = visibleActorCards.map(({ entry }) => entry.actor.id);
      const accumulatedActorIds = [...shownActorIds, ...current.recentActorIds]
        .filter((actorId, index, values) => values.indexOf(actorId) === index);
      // 一轮演员都展示过就重新开始计：只增不减的"已展示集合"会让最后所有演员都被降权，
      // "换一批"又回到同一批人（这正是它以前换不动的原因）。
      const hasExploredFullRound = new Set(accumulatedActorIds).size >= browsableActors.length;
      // 历史上限至少覆盖一整轮演员，否则大库永远走不到"满一轮"。
      const recentActorIds = (hasExploredFullRound ? shownActorIds : accumulatedActorIds)
        .slice(0, Math.max(maxRecentActorCount, browsableActors.length));
      const recentActorIdSet = new Set(recentActorIds);
      const recentCoverVideoIds = Object.fromEntries(
        Object.entries(current.recentCoverVideoIds).filter(([actorId]) => recentActorIdSet.has(actorId)),
      );
      visibleActorCards.forEach(({ entry, coverVideo }) => {
        recentCoverVideoIds[entry.actor.id] = [
          coverVideo.id,
          ...(recentCoverVideoIds[entry.actor.id] ?? []),
        ].filter((videoId, index, values) => values.indexOf(videoId) === index).slice(0, maxRecentCoverCount);
      });
      return { ...current, batch: current.batch + 1, recentActorIds, recentCoverVideoIds };
    });
  };
  const selectLoadedUnresolvedVideos = () => {
    setSelectedUnresolvedIds((current) => {
      const next = new Set(current);
      visibleUnresolvedVideos.forEach((video) => next.add(video.id));
      return next;
    });
  };
  const toggleUnresolvedSelection = (videoId: string) => {
    setSelectedUnresolvedIds((current) => {
      const next = new Set(current);
      if (next.has(videoId)) next.delete(videoId); else next.add(videoId);
      return next;
    });
  };
  const assignActorsToSelectedVideos = async (actorIds: string[], newActorName?: string) => {
    // 选择集可能跨页、也可能包含刚被单独归档掉的影片：只提交当前仍未归档的那些。
    const unresolvedIdSet = new Set(unresolvedVideos.map((video) => video.id));
    const videoIds = Array.from(selectedUnresolvedIds).filter((videoId) => unresolvedIdSet.has(videoId));
    if (!videoIds.length) {
      setSelectedUnresolvedIds(new Set());
      setIsBatchAssignOpen(false);
      return;
    }
    setIsBatchAssigning(true);
    try {
      const assignedCount = await onAssignActorsToVideos(videoIds, actorIds, newActorName);
      // 0 表示没有写成功（未选演员或落盘失败）：保留弹窗与选择，用户可以直接重试。
      if (!assignedCount) return;
      setSelectedUnresolvedIds(new Set());
      setIsBatchAssignOpen(false);
    } finally {
      setIsBatchAssigning(false);
    }
  };

  const toggleCollaborationExpanded = () => {
    if (isCollaborationExpanded) {
      setIsCollaborationExpanded(false);
      setVisibleCollaboratorCount(collaborationInitialCount);
      return;
    }
    setIsCollaborationExpanded(true);
    setVisibleCollaboratorCount(Math.min(filteredCollaborators.length, collaborationBatchSize));
  };

  const toggleCollaboratorFilter = (actorId: string) => {
    if (activeCollaboratorId === actorId) {
      setActiveCollaboratorId(null);
      return;
    }
    setActiveCollaboratorId(actorId);
    // 同框和标签/只看未看是三种互斥的浏览口径，避免叠加后出现无法解释的空列表。
    setOnlyUnwatched(false);
    setActiveTag(null);
    setVisibleActorVideoCount(actorVideoPageSize);
  };

  const toggleDirectorFilter = (key: string) => {
    if (activeDirectorKey === key) {
      setActiveDirectorKey(null);
      return;
    }
    setActiveDirectorKey(key);
    // 导演筛选刻意保留同框条件（两个都收窄影片集合，叠起来仍然解释得通），
    // 但标签与"只看未看"会和它打架，按上面的互斥口径一起清掉。
    setOnlyUnwatched(false);
    setActiveTag(null);
    setVisibleActorVideoCount(actorVideoPageSize);
  };

  if (selected) {
    const totalVideoCount = selected.videos.length;
    const watchedCount = totalVideoCount - selected.stats.unwatchedCount;
    const inProgressCount = Math.max(0, watchedCount - selected.stats.completedCount);

    const ratedValues = selected.videos
      .map(({ video }) => videoScores[video.id])
      .filter((rating): rating is number => typeof rating === "number" && Number.isFinite(rating));
    const averageRating = ratedValues.length
      ? ratedValues.reduce((total, rating) => total + rating, 0) / ratedValues.length
      : null;
    const favoriteCount = selected.videos.filter(({ video }) => favoriteVideoIds.has(video.id)).length;
    const genderLabel = selected.actor.gender === "female" ? "女性" : selected.actor.gender === "male" ? "男性" : "";
    const selectedFacts = buildActorProfileFacts(selected.actor);
    const career = buildActorCareer(selected.videos, {
      studiosByVideoId,
      directorsByVideoId,
      scoreByVideoId: videoScores,
    });
    const aliasLabels = Array.from(new Set(
      selected.actor.aliases
        .map((alias) => alias.label.trim())
        .filter((label) => label && label !== selected.actor.name),
    ));
    const visibleAliasLabels = aliasLabels.slice(0, 5);
    const dossierGroups = buildActorDossierGroups(selected.actor, selectedFacts);
    const recentEntries = buildActorRecentEntries(selected, 6);
    return (
      <section ref={actorDashboardRef} className="actor-dashboard actor-archive actor-detail" aria-label={`${selected.actor.name}演员详情`}>
        <div className="actor-detail-toolbar">
          <div className="actor-detail-toolbar-leading">
            <button className="secondary-button" type="button" onClick={() => onSelectActor(null)}><ArrowLeft size={16} /> 返回演员档案</button>
            {returnToPlayer ? (
              <button className="secondary-button actor-return-play-button" type="button" onClick={returnToPlayer}>
                <PlayCircle size={16} /> 返回播放
              </button>
            ) : null}
          </div>
          <span className="actor-cover-header-actions">
            <input ref={actorCoverFileInputRef} type="file" accept="image/*" hidden onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) onUploadActorCover(selected.actor.id, file);
            }} />
            <button className="secondary-button" type="button" disabled={Boolean(actorCoverPendingAction)} onClick={() => { setPendingCoverRemovalActorId(null); actorCoverFileInputRef.current?.click(); }}><Upload size={15} /> {actorCoverPendingAction === `upload:${selected.actor.id}` ? "上传中..." : "上传封面"}</button>
            {actorCoverAvailability[selected.actor.id] ? <button className="secondary-button" type="button" disabled={Boolean(actorCoverPendingAction)} onClick={() => setPendingCoverRemovalActorId(selected.actor.id)}><ImageMinus size={15} /> 移除独立封面</button> : null}
          </span>
        </div>
        <header className="actor-profile-hero">
          <div className="actor-profile-cover">
            <StoredActorCover actor={selected.actor} fallbackVideo={selected.representativeVideo} libraryId={libraryId} onAvailabilityChange={handleActorCoverAvailabilityChange} onThumbnailError={onThumbnailError} version={selectedActorCoverVersion} />
          </div>
          <div className="actor-profile-main">
            <div className="actor-profile-title">
              <span className="actor-archive-eyebrow">演员档案{genderLabel ? ` · ${genderLabel}` : ""}{selected.actor.gender === "male" ? " · 已从列表过滤" : ""}</span>
              <h1>{selected.actor.name}</h1>
              {visibleAliasLabels.length ? (
                <p className="actor-profile-alias-line" title={`别名：${aliasLabels.join(" / ")}`}>
                  <span>别名</span>
                  {visibleAliasLabels.join(" / ")}
                  {aliasLabels.length > visibleAliasLabels.length ? ` +${aliasLabels.length - visibleAliasLabels.length}` : ""}
                </p>
              ) : null}
              <p className="actor-profile-lede">由 {totalVideoCount} 部影片组成的个人放映档案 · 最近入库 {formatRelativeTime(selected.latestModified)}{collaborationSummary ? ` · 与 ${collaborationSummary.totalCount} 位演员同片` : ""}</p>
            </div>
            <ActorProfileIntro amaneActorId={selected.actor.amaneActorId} />
            {dossierGroups.length ? (
              <div className="actor-profile-dossier" aria-label="演员资料">
                {dossierGroups.map((group) => (
                  <div className="actor-profile-dossier-row" key={group.key}>
                    <span className="actor-profile-dossier-label">{group.label}</span>
                    <dl className="actor-profile-dossier-cells">
                      {group.cells.map((cell) => (
                        <div key={cell.key}>
                          <dt>{cell.label}</dt>
                          <dd title={`${cell.label} ${cell.value}${cell.unit ? ` ${cell.unit}` : ""}`}>
                            {cell.value}{cell.unit ? <small>{cell.unit}</small> : null}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  </div>
                ))}
              </div>
            ) : null}
            <div className="actor-profile-tags-line">
              <span className="actor-profile-block-label">常演标签</span>
              <span className="actor-card-tags actor-profile-tags">
                {selected.commonTags.length ? selected.commonTags.map((tag) => (
                  <button
                    key={tag}
                    type="button"
                    className={activeTag === tag ? "is-active" : ""}
                    aria-pressed={activeTag === tag}
                    title={activeTag === tag ? "清除标签筛选" : `只看带「${tag}」标签的影片`}
                    onClick={() => {
                      const nextTag = activeTag === tag ? null : tag;
                      setActiveTag(nextTag);
                      if (nextTag) {
                        setActiveCollaboratorId(null);
                      }
                    }}
                  >
                    {tag}
                  </button>
                )) : <em>暂无常用标签</em>}
              </span>
            </div>
          </div>
          <ActorProfileLedger
            entry={selected}
            watchedCount={watchedCount}
            inProgressCount={inProgressCount}
            averageRating={averageRating}
            ratedCount={ratedValues.length}
            favoriteCount={favoriteCount}
            formatDuration={formatDuration}
            formatRelativeTime={formatRelativeTime}
          />
          <ActorProfileRecent
            entries={recentEntries}
            total={totalVideoCount}
            formatRelativeTime={formatRelativeTime}
            onOpenVideo={onOpenVideo}
            onThumbnailError={onThumbnailError}
          />
        </header>
        <ActorCareerSection
          career={career}
          formatDuration={formatDuration}
          onOpenDirectorInLibrary={onOpenDirectorInLibrary}
        />
        {collaborationSummary ? (
          <section className="actor-collaboration" aria-label="合作演员">
            <div className="actor-section-heading actor-collaboration-heading">
              <div className="actor-section-heading-copy">
                <span className="actor-archive-eyebrow">合作名单</span>
                <h2>合作演员 {collaborationSummary.totalCount} 位</h2>
              </div>
              <div className="actor-section-actions actor-collaboration-actions">
                <ControlSelect
                  label=""
                  ariaLabel="合作演员排序"
                  value={collaborationSort}
                  options={[
                    { value: "count", label: "合作影片数" },
                    { value: "recent", label: "最近合作" },
                    { value: "name", label: "姓名" },
                  ]}
                  onChange={(value) => setCollaborationSort(value as ActorCollaborationSort)}
                  className="actor-collaboration-sort"
                />
                {filteredCollaborators.length > collaborationInitialCount || isCollaborationExpanded ? (
                  <button className="secondary-button" type="button" onClick={toggleCollaborationExpanded}>
                    {isCollaborationExpanded ? "收起" : `展开全部（${filteredCollaborators.length}）`}
                  </button>
                ) : null}
              </div>
            </div>
            <p className="actor-collaboration-summary">
              {collaborationGenderSummaries.map((summary) => `${summary.label} ${summary.count} 位`).join(" · ")}
              {` · 共 ${collaborationSummary.sharedVideoCount} 部影片同片`}
            </p>
            <div className="actor-collaboration-filters" role="group" aria-label="按性别筛选合作演员">
              {collaborationGenderFilters.map((option) => (
                <button
                  key={option.value}
                  className={`actor-collaboration-filter-chip${collaborationGender === option.value ? " is-active" : ""}`}
                  type="button"
                  aria-pressed={collaborationGender === option.value}
                  onClick={() => setCollaborationGender(option.value)}
                >
                  {option.label} <span>{option.count}</span>
                </button>
              ))}
            </div>
            {visibleCollaborators.length ? (
              <div className="actor-collaborator-grid">
                {visibleCollaborators.map((collaborator) => {
                  const isActive = activeCollaboratorId === collaborator.actor.id;
                  return (
                    <article className={`actor-collaborator-card${isActive ? " is-active" : ""}`} key={collaborator.actor.id}>
                      <button
                        className="actor-collaborator-main"
                        type="button"
                        title={`打开 ${collaborator.actor.name} 的演员档案`}
                        onClick={() => {
                          onSelectActor(collaborator.actor.id);
                        }}
                      >
                        <StoredActorCover
                          actor={collaborator.actor}
                          fallbackVideo={collaborator.representativeVideo}
                          libraryId={libraryId}
                          onAvailabilityChange={handleActorCoverAvailabilityChange}
                          onThumbnailError={onThumbnailError}
                          version={actorCoverVersions[collaborator.actor.id] ?? 0}
                        />
                        <span className="actor-collaborator-copy">
                          <span className="actor-collaborator-name-line">
                            <strong>{collaborator.actor.name}</strong>
                            <small>{describeCollaborationGender(collaborator.gender)}</small>
                          </span>
                          <span className="actor-collaborator-shared-line">
                            <span className="actor-collaborator-shared-count">合作 {collaborator.sharedVideoIds.length} 部</span>
                            {collaborator.sharedUnwatchedCount ? (
                              <small className="actor-collaborator-unwatched">其中 {collaborator.sharedUnwatchedCount} 部未看</small>
                            ) : null}
                          </span>
                          {collaborator.lastSharedModified ? (
                            <small className="actor-collaborator-recent">最近同片 {formatRelativeTime(collaborator.lastSharedModified)}</small>
                          ) : null}
                        </span>
                      </button>
                      <button
                        className={`secondary-button actor-collaborator-filter${isActive ? " is-active" : ""}`}
                        type="button"
                        aria-pressed={isActive}
                        title={isActive ? "取消同框筛选" : `只看与 ${collaborator.actor.name} 同片的影片`}
                        onClick={() => toggleCollaboratorFilter(collaborator.actor.id)}
                      >
                        <Film size={14} aria-hidden="true" /> {isActive ? "取消同框" : `同框 ${collaborator.sharedVideoIds.length} 部`}
                      </button>
                    </article>
                  );
                })}
              </div>
            ) : (
              <div className="actor-empty-state actor-collaboration-empty">
                <span className="actor-archive-eyebrow">筛选结果</span>
                <h2>没有该性别的合作演员</h2>
                <p>这位演员的合作名单里没有这个分类。</p>
                <button className="secondary-button" type="button" onClick={() => setCollaborationGender("all")}>查看全部</button>
              </div>
            )}
            {isCollaborationExpanded && visibleCollaboratorCount < filteredCollaborators.length ? (
              <div ref={collaborationLoadMoreRef} className="actor-infinite-loader">继续向下滚动加载更多合作演员</div>
            ) : null}
          </section>
        ) : null}
        {directorCollaborationSummary?.directors.length ? (
          <section className="actor-collaboration actor-director-collaboration" aria-label="合作导演">
            <div className="actor-section-heading actor-collaboration-heading">
              <div className="actor-section-heading-copy">
                <span className="actor-archive-eyebrow">合作导演</span>
                <h2>合作导演 {directorCollaborationSummary.totalCount} 位</h2>
              </div>
            </div>
            <p className="actor-collaboration-summary">
              {`共 ${directorCollaborationSummary.sharedVideoCount} 部影片带导演信息 · 点导演名只看同片，点箭头去片库看这位导演的全部作品`}
            </p>
            <div className="actor-director-collaboration-row">
              {directorCollaborationSummary.directors.map((director) => {
                const isActive = activeDirectorKey === director.key;
                return (
                  <span className={`actor-director-chip${isActive ? " is-active" : ""}`} key={director.key}>
                    <button
                      className="actor-director-chip-main"
                      type="button"
                      aria-pressed={isActive}
                      title={isActive ? "取消导演筛选" : `只看与 ${director.name} 合作的影片`}
                      onClick={() => toggleDirectorFilter(director.key)}
                    >
                      <Clapperboard size={13} aria-hidden="true" />
                      <span className="actor-director-chip-name">{director.name}</span>
                      <small>{director.sharedVideoIds.length}</small>
                    </button>
                    <button
                      className="actor-director-chip-link"
                      type="button"
                      title={`在片库中只看 ${director.name} 导演的作品`}
                      aria-label={`在片库中只看 ${director.name} 导演的作品`}
                      onClick={() => onOpenDirectorInLibrary({ key: director.key, name: director.name })}
                    >
                      <ArrowUpRight size={13} aria-hidden="true" />
                    </button>
                  </span>
                );
              })}
            </div>
          </section>
        ) : null}
        <div ref={filmographyRef} className="actor-section-heading">
          <div className="actor-section-heading-copy"><span className="actor-archive-eyebrow">影片目录</span><h2>出演目录</h2></div>
          <div className="actor-section-actions actor-sort-controls">
            <ControlSelect
              label=""
              ariaLabel="影片排序"
              value={detailSort}
              options={[
                { value: "recent", label: "最近入库" },
                { value: "rating", label: "评分" },
                { value: "duration", label: "时长" },
                { value: "name", label: "名称" },
              ]}
              onChange={(value) => setDetailSort(value as ActorVideoSort)}
              className="actor-detail-sort"
            />
            <button
              className={`secondary-button actor-unwatched-filter${onlyUnwatched ? " is-active" : ""}`}
              type="button"
              aria-pressed={onlyUnwatched}
              disabled={!onlyUnwatched && selected.stats.unwatchedCount === 0}
              title={onlyUnwatched ? "显示这位演员的全部影片" : "只显示还没有播放记录的影片"}
              onClick={() => setOnlyUnwatched((value) => !value)}
            >
              <EyeOff size={14} aria-hidden="true" />
              {onlyUnwatched ? `显示全部（${selected.videos.length}）` : `只看未看（${selected.stats.unwatchedCount}）`}
            </button>
            <button
              className="secondary-button actor-random-unwatched-button"
              type="button"
              disabled={!randomUnwatchedCandidates.length}
              title="从这位演员没看过的影片里随机打开一部"
              onClick={() => {
                const candidates = randomUnwatchedCandidates;
                if (!candidates.length) return;
                onOpenVideo(candidates[Math.floor(Math.random() * candidates.length)].video);
              }}
            >
              <Shuffle size={14} aria-hidden="true" /> 随机看一部
            </button>
            {activeTag ? (
              <button className="secondary-button actor-active-tag-filter" type="button" title="清除标签筛选" onClick={() => setActiveTag(null)}>
                <X size={14} aria-hidden="true" /> {activeTag}
              </button>
            ) : null}
            {activeCollaborator ? (
              <button
                className="secondary-button actor-active-tag-filter actor-active-collaborator-filter"
                type="button"
                title="清除同框筛选"
                onClick={() => setActiveCollaboratorId(null)}
              >
                <X size={14} aria-hidden="true" /> 与 {activeCollaborator.actor.name} 同框（{activeCollaborator.sharedVideoIds.length}）
              </button>
            ) : null}
            {activeDirector ? (
              <button
                className="secondary-button actor-active-tag-filter actor-active-director-filter"
                type="button"
                title="清除导演筛选"
                onClick={() => setActiveDirectorKey(null)}
              >
                <X size={14} aria-hidden="true" /> 导演 {activeDirector.name}（{activeDirector.sharedVideoIds.length}）
              </button>
            ) : null}
          </div>
        </div>
        {visibleActorVideos.length ? (
        <div className="actor-video-grid actor-filmography-grid">
          {visibleActorVideos.map(({ video, source, lastWatchedAt, watched }) => {
            return <article className="actor-video-card" key={video.id}>
              <button type="button" onClick={() => onOpenVideo(video)}>
                <ActorVideoCover
                  video={video}
                  onThumbnailError={onThumbnailError}
                  badge={<span className={`actor-video-watch-badge is-${watched}`}>{describeActorWatchState(watched)}</span>}
                />
                <strong>{video.name}</strong>
                <ActorVideoMetadata
                  tags={videoTags[video.id] ?? []}
                  systemTags={systemVideoTags[video.id]}
                  rating={videoScores[video.id]}
                  comment={videoComments[video.id]}
                  stats={videoStats[createVideoStatsKey(video)]}
                  lastWatchedAt={lastWatchedAt}
                  formatDuration={formatDuration}
                  formatRelativeTime={formatRelativeTime}
                />
              </button>
              <div><span className={`actor-source ${source}`}>{source === "manual" ? "人工" : source === "nfo" ? "NFO" : "演员标签"}</span><span className="actor-video-actions"><button className="secondary-button actor-correction-button" type="button" disabled={Boolean(actorCoverPendingAction)} onClick={() => { setPendingCoverRemovalActorId(null); onSetActorCover(selected.actor.id, video); }}><ImagePlus size={13} /> {actorCoverPendingAction === `set:${video.id}` ? "保存中..." : "设为封面"}</button><button className="secondary-button actor-correction-button" type="button" onClick={() => onEditVideoActors(video)}><Pencil size={13} /> 纠正演员</button></span></div>
            </article>
          })}
        </div>
        ) : (
          <div className="actor-empty-state actor-unwatched-empty">
            <span className="actor-archive-eyebrow">筛选结果</span>
            <h2>{activeDirector ? "没有该导演的影片" : activeCollaborator ? "没有共同出演的影片" : activeTag ? "没有匹配的影片" : "没有未看的影片"}</h2>
            <p>{activeDirector
              ? `这位演员与 ${activeDirector.name} 合作的影片里没有${onlyUnwatched ? "未看的" : "符合当前筛选的"}影片。`
              : activeCollaborator
                ? `这位演员与 ${activeCollaborator.actor.name} 同框的影片里没有${onlyUnwatched ? "未看的" : "符合当前筛选的"}影片。`
                : activeTag
                  ? `这位演员名下没有同时满足「${activeTag}」${onlyUnwatched ? "且未看" : ""}的影片。`
                  : "这位演员名下的影片都至少打开过。"}</p>
            <button className="secondary-button actor-unwatched-filter" type="button" onClick={() => { setOnlyUnwatched(false); setActiveTag(null); setActiveCollaboratorId(null); setActiveDirectorKey(null); }}>清除筛选</button>
          </div>
        )}
        {visibleActorVideoCount < selectedVideos.length ? <div ref={actorVideoLoadMoreRef} className="actor-infinite-loader">继续向下滚动加载更多影片</div> : null}
        <DeleteConfirmDialog
          isOpen={pendingCoverRemovalActorId === selected.actor.id}
          titleId="actor-cover-remove-title"
          title="移除独立封面？"
          description="移除后将恢复使用影片缩略图作为演员封面。"
          primaryText="移除封面"
          pendingText="移除中..."
          isPending={actorCoverPendingAction === `remove:${selected.actor.id}`}
          previewTitle={selected.actor.name}
          previewMeta="之后仍可重新上传或从影片缩略图设置独立封面。"
          onClose={() => setPendingCoverRemovalActorId(null)}
          onConfirm={() => onRemoveActorCover(selected.actor.id)}
        />
      </section>
    );
  }

  if (showUnresolved) {
    return (
      <section className="actor-dashboard actor-archive actor-unresolved" aria-label="待归档片目">
        <div className="actor-detail-toolbar"><button className="secondary-button" type="button" onClick={() => setShowUnresolved(false)}><ArrowLeft size={16} /> 返回演员档案</button></div>
        <header className="actor-archive-hero actor-unresolved-hero">
          <div><span className="actor-archive-eyebrow">待整理片目</span><h1>待归档片目</h1><p>这些影片尚未关联演员，可逐一补全人物资料。</p></div>
          <div className="actor-unresolved-count"><span>等待整理</span><strong>{unresolvedVideos.length}</strong><small>部影片</small></div>
        </header>
        <div className="actor-unresolved-toolbar" role="group" aria-label="批量整理">
          <span className="actor-unresolved-selection-count">
            {selectedUnresolvedIds.size ? `已选 ${selectedUnresolvedIds.size} 部影片` : "勾选影片后可以指定演员"}
          </span>
          <div className="actor-unresolved-toolbar-actions">
            <button className="secondary-button" type="button" disabled={!visibleUnresolvedVideos.length} onClick={selectLoadedUnresolvedVideos}>全选已加载</button>
            <button className="secondary-button" type="button" disabled={!selectedUnresolvedIds.size} onClick={() => setSelectedUnresolvedIds(new Set())}>清空选择</button>
            <button className="primary-button" type="button" disabled={!selectedUnresolvedIds.size} onClick={() => setIsBatchAssignOpen(true)}>
              <UserRound size={15} aria-hidden="true" /> 批量指定演员（{selectedUnresolvedIds.size}）
            </button>
          </div>
        </div>
        <div className="actor-video-grid actor-unresolved-grid">
          {visibleUnresolvedVideos.map((video) => {
            const isSelected = selectedUnresolvedIds.has(video.id);
            return <article className={`actor-video-card actor-unresolved-card${isSelected ? " is-selected" : ""}`} key={video.id}>
              <button
                className={`actor-unresolved-select${isSelected ? " is-selected" : ""}`}
                type="button"
                aria-pressed={isSelected}
                aria-label={`${isSelected ? "取消选择" : "选择"} ${video.name}`}
                title={isSelected ? "取消选择" : "选择这部影片"}
                onClick={() => toggleUnresolvedSelection(video.id)}
              >
                {isSelected ? <Check size={15} aria-hidden="true" /> : null}
              </button>
              <button type="button" onClick={() => onOpenVideo(video)} title={`播放 ${video.name}`}>
                <ActorVideoCover video={video} onThumbnailError={onThumbnailError} />
                <span className="actor-video-copy">
                  <strong>{video.name}</strong>
                  <ActorVideoMetadata
                    tags={videoTags[video.id] ?? []}
                    systemTags={systemVideoTags[video.id]}
                    rating={videoScores[video.id]}
                    comment={videoComments[video.id]}
                    stats={videoStats[createVideoStatsKey(video)]}
                    formatDuration={formatDuration}
                    formatRelativeTime={formatRelativeTime}
                  />
                </span>
              </button>
              <div><span className="actor-source">待归档</span><span className="actor-video-actions">{onScrapeVideoMetadata ? <button className="secondary-button actor-correction-button" type="button" onClick={() => onScrapeVideoMetadata(video)}><Sparkles size={13} /> {video.nfoMetadata?.status === "parsed" ? "重新刮削" : "刮削元数据"}</button> : null}<button className="primary-button actor-correction-button" type="button" onClick={() => onEditVideoActors(video)}><Pencil size={13} /> 指定演员</button></span></div>
            </article>;
          })}
        </div>
        {visibleUnresolvedCount < unresolvedVideos.length ? <div ref={unresolvedListLoadMoreRef} className="actor-infinite-loader">继续向下滚动加载更多影片</div> : null}
        <BatchActorAssignDialog
          isOpen={isBatchAssignOpen}
          isPending={isBatchAssigning}
          videoCount={selectedUnresolvedIds.size}
          profiles={actorProfiles}
          onClose={() => setIsBatchAssignOpen(false)}
          onAssign={assignActorsToSelectedVideos}
        />
      </section>
    );
  }

  return (
    <section className="actor-dashboard actor-archive" aria-label="演员档案">
      <header className="actor-archive-hero">
        <div><span className="actor-archive-eyebrow">Cast archive</span><h1>银幕人物档案</h1><p>从反复出现的面孔，辨认自己的观看轨迹。</p></div>
        <div className="actor-archive-index" aria-label="演员档案摘要">
          <div><span>收录演员</span><strong>{browsableActors.length}</strong><small>{hiddenMaleActorCount > 0 ? `名演员 · 已过滤 ${hiddenMaleActorCount} 位男演员` : "名演员"}</small></div>
          <button type="button" onClick={() => setShowUnresolved(true)}><span>待归档片目</span><strong>{unresolvedVideos.length}</strong><small>进入整理 <span aria-hidden="true">→</span></small></button>
        </div>
      </header>
      {actorProfileSync && actorProfileSync.status !== "idle" ? (
        <div className={`actor-profile-sync-note is-${actorProfileSync.status}`} role="status">
          <span>{actorProfileSync.message}</span>
          {actorProfileSync.status === "ready" && actorProfileSync.syncedAt ? (
            <small>资料更新于 {formatRelativeTime(actorProfileSync.syncedAt)}</small>
          ) : null}
          {onRefreshActorProfiles ? (
            <button
              className="secondary-button"
              type="button"
              disabled={actorProfileSync.status === "loading"}
              onClick={onRefreshActorProfiles}
            >
              {actorProfileSync.status === "loading" ? "同步中…" : actorProfileSync.status === "ready" ? "刷新资料" : "重试同步"}
            </button>
          ) : null}
        </div>
      ) : null}
      {returnToPlayer ? (
        <div className="actor-return-bar">
          <button className="secondary-button" type="button" onClick={returnToPlayer}><PlayCircle size={15} /> 返回播放</button>
          <span>从播放器进入演员档案，返回后会回到刚才的影片。</span>
        </div>
      ) : null}
      {unresolvedVideos.length ? (
        <div className="actor-archive-notice">
          <span><UserRound size={15} aria-hidden="true" />还有 <strong>{unresolvedVideos.length}</strong> 部影片没有演员归属</span>
          <button className="primary-button actor-archive-notice-action" type="button" onClick={() => setShowUnresolved(true)}>进入整理</button>
        </div>
      ) : null}
      <div className="actor-toolbar">
        <div className="actor-toolbar-copy"><span className="actor-archive-eyebrow">档案检索</span><strong>目录检索</strong></div>
        <label><Search size={16} /><input value={query} aria-label="搜索演员姓名或别名" placeholder="搜索演员姓名或别名" onChange={(event) => setQuery(event.target.value)} /></label>
        <div className="actor-sort-controls"><ControlSelect label="" ariaLabel="演员排序字段" value={sort} options={[{ value: "explore", label: "每日探索" }, { value: "count", label: "影片数" }, { value: "playCount", label: "播放次数" }, { value: "duration", label: "时长" }, { value: "emissionCount", label: "发射次数" }, { value: "name", label: "姓名" }, { value: "recent", label: "最近影片" }]} onChange={setSort} className="actor-sort-control" />{sort === "explore" ? <><span className="actor-explore-progress" title="本轮探索已经出现过的演员；满一轮会重新开始">已探索 {exploredActorCount} / {browsableActors.length}</span><button className="secondary-button actor-shuffle-button" type="button" disabled={!visibleActorCards.length} title="换下一批没出现过的演员，并更换自动封面" onClick={showNextActorBatch}><Shuffle size={15} /> 换一批</button></> : <ControlSelect label="" ariaLabel="演员排序方向" value={sortDirection} options={[{ value: "desc", label: "降序" }, { value: "asc", label: "升序" }]} onChange={setSortDirection} className="actor-sort-direction-control" />}</div>
      </div>
      {visibleActorCards.length ? <div className="actor-card-grid">{visibleActorCards.map(({ entry, coverVideo }, index) => {
        const sortedPosition = index + 1;
        return <button className="actor-card" type="button" key={entry.actor.id} onClick={() => onSelectActor(entry.actor.id)}>
          <StoredActorCover actor={entry.actor} fallbackVideo={coverVideo} libraryId={libraryId} onAvailabilityChange={handleActorCoverAvailabilityChange} onThumbnailError={onThumbnailError} version={actorCoverVersions[entry.actor.id] ?? 0} />
          <span className="actor-card-details">
            <span className="actor-card-index">{sort === "explore" ? "本次探索" : `排序 ${String(sortedPosition).padStart(2, "0")}`}</span>
            <span className="actor-card-heading"><strong>{entry.actor.name}</strong><small>打开档案 <span aria-hidden="true">→</span></small></span>
            <span className="actor-card-tags">{entry.commonTags.length ? entry.commonTags.map((tag) => <span key={tag}>{tag}</span>) : <em>暂无常用标签</em>}</span>
            <ActorCreditStrip entry={entry} formatDuration={formatDuration} formatRelativeTime={formatRelativeTime} />
          </span>
        </button>;
      })}</div> : browsableActors.length === 0 && !query.trim() ? <div className="actor-empty-state actor-empty-archive">
        <span className="actor-archive-eyebrow">{actors.length ? "已过滤" : "档案为空"}</span>
        <h2>{actors.length ? "没有可浏览的演员" : "演员档案还没有内容"}</h2>
        <p>{actors.length
          ? `当前 ${actors.length} 位演员都被 Amane 标记为男性，已从演员列表过滤；点击男演员的影片可以直接进入他的档案。`
          : `演员归属来自影片 NFO、演员标签或手动指定。${unresolvedVideos.length ? `先把这 ${unresolvedVideos.length} 部待归档片目补上演员，档案就会长出来。` : "入库时带 NFO 的影片会自动收录；也可以在播放器里用演员标签指定。"}`}</p>
        {unresolvedVideos.length ? <button className="primary-button" type="button" onClick={() => setShowUnresolved(true)}>整理待归档片目</button> : null}
      </div> : <div className="actor-empty-state"><span className="actor-archive-eyebrow">暂无匹配档案</span><h2>没有找到演员</h2><p>尝试缩短关键词，或清空搜索后浏览全部档案。</p></div>}
      {visibleActorCount < filteredActors.length ? <div ref={actorListLoadMoreRef} className="actor-infinite-loader">继续向下滚动加载更多演员</div> : null}
    </section>
  );
}
