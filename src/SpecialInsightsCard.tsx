import { useMemo, useState, type ReactNode } from "react";
import { ArrowUpRight, BarChart3, Clapperboard, Clock3, Rocket, Tags } from "lucide-react";

import { HomeCardThumbnail } from "./HomeVideoCards";
import { RatingChip, TagChips } from "./MetadataChips";
import type { ActorInsight } from "./actorUtils";
import type { HomeVideoCard, VideoCommentStore, VideoItem, VideoScoreStore } from "./playerTypes";
import type {
  SpecialInsightTab,
  SpecialModeDirectorInsight,
  SpecialModeInsights,
  SpecialModeTagInsight,
  SpecialModeVideoInsight,
} from "./specialInsights";
import type { TagExplorerSelection } from "./tagExplorer";

type SpecialInsightTabOption = {
  value: SpecialInsightTab;
  label: string;
  icon: ReactNode;
};

type SpecialIndexDimension = "videos" | "actors" | "tags" | "directors";
type SpecialActorMetric = "played" | "count" | "emission";
type SpecialTagMetric = "videoCount" | "played" | "emission";
type SpecialDirectorMetric = "videoCount" | "played" | "count" | "emission";

type SpecialMetricOption = {
  value: string;
  label: string;
  icon: ReactNode;
};

type SpecialIndexEntry = {
  key: string;
  kind: "video" | "actor" | "tag" | "director";
  title: string;
  meta: ReactNode;
  value: string;
  lead: ReactNode;
  onClick: () => void;
  titleAttr?: string;
};

type SpecialDataColumn = {
  key: string;
  label: string;
  metric?: string;
  /** 移动端只保留当前排序指标，其余数字列隐藏。 */
  secondary?: boolean;
};

type SpecialDataRow = {
  key: string;
  title: string;
  titleAttr: string;
  mark: string;
  values: Record<string, string>;
  onClick: () => void;
};

type SpecialInsightsCardProps = {
  insights: SpecialModeInsights;
  activeTab: SpecialInsightTab;
  actors: ActorInsight[];
  createCard: (video: VideoItem) => HomeVideoCard;
  tabOptions: SpecialInsightTabOption[];
  rankingVideos: SpecialModeVideoInsight[];
  videoScores: VideoScoreStore;
  videoComments: VideoCommentStore;
  formatDuration: (seconds: number) => string;
  formatRelativeTime: (timestamp: number) => string;
  formatVideoMetric: (insight: SpecialModeVideoInsight) => string;
  onOpenTagPlaylist: (selection: TagExplorerSelection) => void;
  onSelectActor: (actorId: string) => void;
  /** 导演没有档案实体，点进去落成"片库按这位导演筛选"。 */
  onOpenDirector: (director: { key: string; name: string }) => void;
  onTabChange: (tab: SpecialInsightTab) => void;
  onOpenVideo: (video: VideoItem) => void;
  onThumbnailError: (videoId: string) => void;
};

const dimensionOptions: Array<{ value: SpecialIndexDimension; label: string }> = [
  { value: "videos", label: "影片" },
  { value: "actors", label: "演员" },
  { value: "directors", label: "导演" },
  { value: "tags", label: "标签" },
];

const actorMetricOptions: SpecialMetricOption[] = [
  { value: "played", label: "播放时长", icon: <Clock3 size={13} aria-hidden="true" /> },
  { value: "count", label: "播放次数", icon: <BarChart3 size={13} aria-hidden="true" /> },
  { value: "emission", label: "发射次数", icon: <Rocket size={13} aria-hidden="true" /> },
];

const tagMetricOptions: SpecialMetricOption[] = [
  { value: "videoCount", label: "影片数", icon: <Tags size={13} aria-hidden="true" /> },
  { value: "played", label: "播放时长", icon: <Clock3 size={13} aria-hidden="true" /> },
  { value: "emission", label: "发射次数", icon: <Rocket size={13} aria-hidden="true" /> },
];

// 导演维度的指标与演员那套一致，只是还多一个"影片数"（导演自己名下有多少部）。
const directorMetricOptions: SpecialMetricOption[] = [
  { value: "videoCount", label: "影片数", icon: <Clapperboard size={13} aria-hidden="true" /> },
  { value: "played", label: "播放时长", icon: <Clock3 size={13} aria-hidden="true" /> },
  { value: "count", label: "播放次数", icon: <BarChart3 size={13} aria-hidden="true" /> },
  { value: "emission", label: "发射次数", icon: <Rocket size={13} aria-hidden="true" /> },
];

function getActorMetricValue(insight: ActorInsight, metric: SpecialActorMetric) {
  if (metric === "played") return insight.stats.totalPlayedSeconds;
  if (metric === "count") return insight.stats.playCount;
  return insight.stats.emissionCount;
}

function getActorMetricLabel(insight: ActorInsight, metric: SpecialActorMetric, formatDuration: (seconds: number) => string) {
  if (metric === "played") return formatDuration(insight.stats.totalPlayedSeconds);
  if (metric === "count") return `${insight.stats.playCount} 次`;
  return `${insight.stats.emissionCount} 次`;
}

function getTagMetricLabel(insight: SpecialModeTagInsight, metric: SpecialTagMetric, formatDuration: (seconds: number) => string) {
  if (metric === "videoCount") return `${insight.videoCount} 部`;
  if (metric === "played") return formatDuration(insight.totalPlayedSeconds);
  return `${insight.emissionCount} 次`;
}

function getDirectorMetricValue(insight: SpecialModeDirectorInsight, metric: SpecialDirectorMetric) {
  if (metric === "videoCount") return insight.videoCount;
  if (metric === "played") return insight.totalPlayedSeconds;
  if (metric === "count") return insight.playCount;
  return insight.emissionCount;
}

function getDirectorMetricLabel(
  insight: SpecialModeDirectorInsight,
  metric: SpecialDirectorMetric,
  formatDuration: (seconds: number) => string,
) {
  if (metric === "videoCount") return `${insight.videoCount} 部`;
  if (metric === "played") return formatDuration(insight.totalPlayedSeconds);
  if (metric === "count") return `${insight.playCount} 次`;
  return `${insight.emissionCount} 次`;
}

/**
 * 一条排行记录。
 *
 * 第一名用"封面故事"式的大号排版，其余名次用编号索引行；整个榜单不再拆成一格一格的卡片，
 * 也不再用进度条模拟数值大小——数字就是数字，顺序就是顺序。
 */
function SpecialIndexRow({ entry, rank, isFeature }: {
  entry: SpecialIndexEntry;
  rank: number;
  isFeature: boolean;
}) {
  return (
    <button
      className={`special-index-row is-${entry.kind}${isFeature ? " is-feature" : ""}`}
      type="button"
      onClick={entry.onClick}
      title={entry.titleAttr}
    >
      <span className="special-index-rank" aria-hidden="true">{String(rank).padStart(2, "0")}</span>
      {entry.lead}
      <span className="special-index-copy">
        <strong className="special-index-title">{entry.title}</strong>
        <span className="special-index-meta">{entry.meta}</span>
      </span>
      <span className="special-index-value">
        {entry.value}
        <ArrowUpRight className="special-index-arrow" size={13} aria-hidden="true" />
      </span>
    </button>
  );
}

/**
 * 演员 / 标签维度用真正的数据表：列对齐、数字右对齐、表头可直接切换排序。
 * 影片维度保留上面的封面 + 编号索引，两种密度各管一件事。
 */
function SpecialDataTable({
  columns,
  rows,
  activeMetric,
  label,
  onMetricChange,
}: {
  columns: SpecialDataColumn[];
  rows: SpecialDataRow[];
  activeMetric: string;
  label: string;
  onMetricChange: (metric: string) => void;
}) {
  if (!rows.length) {
    return <div className="special-index-empty">当前维度还没有可展示的累计记录。</div>;
  }

  return (
    <div className="special-data-table-wrap">
      <table className="special-data-table" aria-label={`${label}排行`}>
        <thead>
          <tr>
            <th scope="col" className="col-rank">#</th>
            <th scope="col" className="col-name">{label}</th>
            {columns.map((column) => (
              <th
                scope="col"
                key={column.key}
                className={`col-num${column.secondary ? " col-secondary" : ""}${column.metric === activeMetric ? " is-active" : ""}${column.metric ? " col-sortable" : ""}`}
                aria-sort={column.metric === activeMetric ? "descending" : undefined}
              >
                {column.metric ? (
                  <button type="button" onClick={() => onMetricChange(column.metric!)}>
                    {column.label}
                    {column.metric === activeMetric ? " ↓" : ""}
                  </button>
                ) : column.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={row.key} className={index === 0 ? "is-top" : ""}>
              <td className="col-rank">{String(index + 1).padStart(2, "0")}</td>
              <td className="col-name">
                <button
                  className="special-data-name"
                  type="button"
                  onClick={row.onClick}
                  title={row.titleAttr}
                >
                  <span className="special-data-mark" aria-hidden="true">{row.mark}</span>
                  <span className="special-data-title">{row.title}</span>
                  <ArrowUpRight className="special-data-arrow" size={13} aria-hidden="true" />
                </button>
              </td>
              {columns.map((column) => (
                <td
                  key={column.key}
                  className={`col-num${column.secondary ? " col-secondary" : ""}${column.metric === activeMetric ? " is-active" : ""}`}
                >
                  {row.values[column.key] ?? "—"}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function SpecialInsightsCard({
  insights,
  activeTab,
  actors,
  createCard,
  tabOptions,
  rankingVideos,
  videoScores,
  videoComments,
  formatDuration,
  formatRelativeTime,
  formatVideoMetric,
  onOpenTagPlaylist,
  onSelectActor,
  onOpenDirector,
  onTabChange,
  onOpenVideo,
  onThumbnailError,
}: SpecialInsightsCardProps) {
  const [dimension, setDimension] = useState<SpecialIndexDimension>("videos");
  const [actorMetric, setActorMetric] = useState<SpecialActorMetric>("played");
  const [tagMetric, setTagMetric] = useState<SpecialTagMetric>("videoCount");
  const [directorMetric, setDirectorMetric] = useState<SpecialDirectorMetric>("videoCount");

  const rankedActors = useMemo(
    () => [...actors]
      .filter((insight) => getActorMetricValue(insight, actorMetric) > 0)
      .sort(
        (a, b) =>
          getActorMetricValue(b, actorMetric) - getActorMetricValue(a, actorMetric)
          || a.actor.name.localeCompare(b.actor.name, "zh-Hans-CN", { numeric: true }),
      )
      .slice(0, 10),
    [actorMetric, actors],
  );

  const tagInsights = tagMetric === "videoCount"
    ? insights.tagsByVideoCount
    : tagMetric === "played"
      ? insights.tagsByPlayedDuration
      : insights.tagsByEmissionCount;

  const rankedDirectors = useMemo(
    () => [...insights.directorInsights]
      .filter((insight) => getDirectorMetricValue(insight, directorMetric) > 0)
      .sort(
        (a, b) =>
          getDirectorMetricValue(b, directorMetric) - getDirectorMetricValue(a, directorMetric)
          || a.name.localeCompare(b.name, "zh-Hans-CN", { numeric: true }),
      )
      .slice(0, 10),
    [directorMetric, insights.directorInsights],
  );

  const isVideoDimension = dimension === "videos";
  const metricOptions: SpecialMetricOption[] = isVideoDimension
    ? tabOptions
    : dimension === "actors"
      ? actorMetricOptions
      : dimension === "directors"
        ? directorMetricOptions
        : tagMetricOptions;
  const activeMetric = isVideoDimension
    ? activeTab
    : dimension === "actors"
      ? actorMetric
      : dimension === "directors"
        ? directorMetric
        : tagMetric;

  const entries: SpecialIndexEntry[] = isVideoDimension
    ? rankingVideos.map((insight, index) => {
        const rating = videoScores[insight.video.id];
        const comment = videoComments[insight.video.id];
        const hasMeta = insight.tags.length > 0 || typeof rating === "number" || Boolean(comment?.trim());
        return {
          key: insight.video.id,
          kind: "video",
          title: insight.video.name,
          meta: hasMeta ? (
            <>
              <TagChips tags={insight.tags} limit={6} compact />
              <RatingChip rating={rating} comment={comment} />
            </>
          ) : "暂无标签与评分",
          value: formatVideoMetric(insight),
          lead: (
            <span className="special-index-thumb">
              <HomeCardThumbnail
                card={createCard(insight.video)}
                fallbackIndex={index}
                onThumbnailError={onThumbnailError}
              />
            </span>
          ),
          onClick: () => onOpenVideo(insight.video),
          titleAttr: insight.video.relativePath || insight.video.name,
        };
      })
    : dimension === "actors"
      ? rankedActors.map((insight) => ({
          key: insight.actor.id,
          kind: "actor",
          title: insight.actor.name,
          meta: `${insight.videos.length} 部影片${insight.stats.lastWatchedAt ? ` · 最近 ${formatRelativeTime(insight.stats.lastWatchedAt)}` : ""}`,
          value: getActorMetricLabel(insight, actorMetric, formatDuration),
          lead: (
            <span className="special-index-monogram" aria-hidden="true">
              {Array.from(insight.actor.name.trim())[0] ?? "演"}
            </span>
          ),
          onClick: () => onSelectActor(insight.actor.id),
          titleAttr: `打开 ${insight.actor.name} 的演员档案`,
        }))
      : dimension === "directors"
        ? rankedDirectors.map((insight) => ({
            key: insight.key,
            kind: "director",
            title: insight.name,
            meta: `${insight.videoCount} 部影片${insight.lastActiveAt ? ` · 最近 ${formatRelativeTime(insight.lastActiveAt)}` : ""}`,
            value: getDirectorMetricLabel(insight, directorMetric, formatDuration),
            lead: (
              <span className="special-index-monogram" aria-hidden="true">
                {Array.from(insight.name.trim())[0] ?? "导"}
              </span>
            ),
            onClick: () => onOpenDirector({ key: insight.key, name: insight.name }),
            titleAttr: `在片库中只看 ${insight.name} 导演的作品`,
          }))
        : tagInsights.map((insight) => {
          const coverage = insights.summary.totalVideos > 0
            ? (insight.videoCount / insights.summary.totalVideos) * 100
            : 0;
          const coverageLabel = coverage > 0 && coverage < 1 ? "<1%" : `${Math.round(coverage)}%`;
          return {
            key: insight.key,
            kind: "tag",
            title: insight.tag,
            meta: tagMetric === "videoCount"
              ? `覆盖片库 ${coverageLabel}`
              : `${insight.videoCount} 部影片 · 覆盖 ${coverageLabel}`,
            value: getTagMetricLabel(insight, tagMetric, formatDuration),
            lead: <span className="special-index-stamp" aria-hidden="true">#</span>,
            onClick: () => onOpenTagPlaylist({ included: [{ key: insight.key, label: insight.tag }], excluded: [] }),
            titleAttr: `用标签“${insight.tag}”生成片单`,
          };
        });

  const dataLabel = dimension === "actors"
    ? "演员"
    : dimension === "directors"
      ? "导演"
      : dimension === "tags"
        ? "标签"
        : "影片";
  const dataColumns: SpecialDataColumn[] = dimension === "actors" || dimension === "directors"
    ? [
        { key: "videos", label: "影片", secondary: true },
        { key: "played", label: "播放时长", metric: "played", secondary: true },
        { key: "count", label: "播放次数", metric: "count", secondary: true },
        { key: "emission", label: "发射次数", metric: "emission", secondary: true },
        { key: "recent", label: "最近", secondary: true },
      ]
    : dimension === "tags"
      ? [
          { key: "videoCount", label: "影片 · 覆盖", metric: "videoCount", secondary: true },
          { key: "played", label: "播放时长", metric: "played", secondary: true },
          { key: "emission", label: "发射次数", metric: "emission", secondary: true },
        ]
      : [];
  const dataRows: SpecialDataRow[] = dimension === "actors"
    ? rankedActors.map((insight) => ({
        key: insight.actor.id,
        title: insight.actor.name,
        titleAttr: `打开 ${insight.actor.name} 的演员档案`,
        mark: Array.from(insight.actor.name.trim())[0] ?? "演",
        values: {
          videos: `${insight.videos.length} 部`,
          played: formatDuration(insight.stats.totalPlayedSeconds),
          count: `${insight.stats.playCount} 次`,
          emission: `${insight.stats.emissionCount} 次`,
          recent: insight.stats.lastWatchedAt ? formatRelativeTime(insight.stats.lastWatchedAt) : "—",
        },
        onClick: () => onSelectActor(insight.actor.id),
      }))
    : dimension === "directors"
      ? rankedDirectors.map((insight) => ({
          key: insight.key,
          title: insight.name,
          titleAttr: `在片库中只看 ${insight.name} 导演的作品`,
          mark: Array.from(insight.name.trim())[0] ?? "导",
          values: {
            videos: `${insight.videoCount} 部`,
            played: formatDuration(insight.totalPlayedSeconds),
            count: `${insight.playCount} 次`,
            emission: `${insight.emissionCount} 次`,
            recent: insight.lastActiveAt ? formatRelativeTime(insight.lastActiveAt) : "—",
          },
          onClick: () => onOpenDirector({ key: insight.key, name: insight.name }),
        }))
      : dimension === "tags"
      ? tagInsights.map((insight) => {
          const coverage = insights.summary.totalVideos > 0
            ? (insight.videoCount / insights.summary.totalVideos) * 100
            : 0;
          const coverageLabel = coverage > 0 && coverage < 1 ? "<1%" : `${Math.round(coverage)}%`;
          return {
            key: insight.key,
            title: insight.tag,
            titleAttr: `用标签“${insight.tag}”生成片单`,
            mark: "#",
            values: {
              videoCount: `${insight.videoCount} 部 · ${coverageLabel}`,
              played: formatDuration(insight.totalPlayedSeconds),
              emission: `${insight.emissionCount} 次`,
            },
            onClick: () => onOpenTagPlaylist({ included: [{ key: insight.key, label: insight.tag }], excluded: [] }),
          };
        })
      : [];

  const handleMetricChange = (value: string) => {
    if (isVideoDimension) {
      onTabChange(value as SpecialInsightTab);
      return;
    }
    if (dimension === "actors") {
      setActorMetric(value as SpecialActorMetric);
      return;
    }
    if (dimension === "directors") {
      setDirectorMetric(value as SpecialDirectorMetric);
      return;
    }
    setTagMetric(value as SpecialTagMetric);
  };

  return (
    <section className="special-insights-card explore-ledger-section" aria-labelledby="special-insights-title">
      <header className="explore-section-heading special-insights-heading">
        <div>
          <span className="explore-section-eyebrow">Private index</span>
          <h2 id="special-insights-title">累计观看排行</h2>
          <p>影片、演员、标签三个维度，全库累计记录；不随上方时间线范围变化。</p>
        </div>
        <span className="special-insight-subtle">
          最近发射：{insights.summary.lastEmissionAt ? formatRelativeTime(insights.summary.lastEmissionAt) : "暂无记录"}
        </span>
      </header>

      <dl className="special-insight-summary" aria-label="全库观看统计">
        <div><dt>全库累计</dt><dd>{formatDuration(insights.summary.totalPlayedSeconds)}</dd></div>
        <div><dt>播放次数</dt><dd>{insights.summary.playCount}</dd></div>
        <div><dt>发射次数</dt><dd>{insights.summary.emissionCount}</dd></div>
        <div><dt>标签覆盖</dt><dd>{Math.round(insights.summary.tagCoverage * 100)}%</dd></div>
      </dl>

      <div className="special-index-controls">
        <div className="special-dimension-tabs" role="tablist" aria-label="排行维度">
          {dimensionOptions.map((option) => (
            <button
              className={dimension === option.value ? "active" : ""}
              key={option.value}
              type="button"
              role="tab"
              aria-selected={dimension === option.value}
              aria-controls="special-insight-index"
              onClick={() => setDimension(option.value)}
            >
              {option.label}
            </button>
          ))}
        </div>
        <div className="special-metric-tabs" role="group" aria-label="排行指标">
          {metricOptions.map((option) => (
            <button
              className={activeMetric === option.value ? "active" : ""}
              key={option.value}
              type="button"
              aria-pressed={activeMetric === option.value}
              onClick={() => handleMetricChange(option.value)}
            >
              {option.icon}
              {option.label}
            </button>
          ))}
        </div>
      </div>

      {isVideoDimension ? (
        entries.length ? (
          <div className="special-index-panel" id="special-insight-index" role="tabpanel" aria-label="影片排行">
            <ol className="special-index">
              {entries.map((entry, index) => (
                <li className="special-index-item" key={entry.key}>
                  <SpecialIndexRow entry={entry} isFeature={index === 0} rank={index + 1} />
                </li>
              ))}
            </ol>
          </div>
        ) : (
          <div className="special-index-empty" id="special-insight-index" role="tabpanel" aria-label="影片排行">
            当前维度还没有可展示的累计记录。
          </div>
        )
      ) : (
        <div className="special-index-panel" id="special-insight-index" role="tabpanel" aria-label={`${dataLabel}排行`}>
          <SpecialDataTable
            activeMetric={activeMetric}
            columns={dataColumns}
            label={dataLabel}
            onMetricChange={handleMetricChange}
            rows={dataRows}
          />
        </div>
      )}

      <p className="special-index-footnote">
        {isVideoDimension
          ? "按时长、次数、发射与最近活跃排序；全库累计，不受上方时间线范围影响。"
          : dimension === "actors"
            ? "演员按全库累计统计排序；一部多演员影片会分别归属。"
            : "标签按全库累计归属排序；一部影片的多个标签会各自计入，合计可能大于总时长。"}
      </p>
    </section>
  );
}
