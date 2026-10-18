import { fnv1aNumber as hashActorDiscoveryValue } from "../shared/hashUtils.mjs";
import type { ActorInsight, ActorVideoEntry } from "./actorUtils";
import type { VideoItem } from "./playerTypes";

export type ActorSort = "explore" | "name" | "count" | "recent" | "playCount" | "duration" | "emissionCount";
export type ActorVideoSort = "recent" | "rating" | "duration" | "name";

/**
 * 演员详情页的影片排序：只看这个人的作品，排序目标从"档案顺序"变成"挑一部来看"。
 * 评分缺失的排末尾（不当成 0 分，否则未评分影片会和 1 分片混在一起）。
 */
export function sortActorVideos(
  entries: readonly ActorVideoEntry[],
  sort: ActorVideoSort,
  ratings: Readonly<Record<string, number>> = {},
) {
  const nameComparison = (a: ActorVideoEntry, b: ActorVideoEntry) => a.video.name.localeCompare(b.video.name, undefined, { numeric: true, sensitivity: "base" });
  return [...entries].sort((a, b) => {
    if (sort === "name") return nameComparison(a, b);
    if (sort === "rating") {
      const aRating = typeof ratings[a.video.id] === "number" ? ratings[a.video.id] : Number.NEGATIVE_INFINITY;
      const bRating = typeof ratings[b.video.id] === "number" ? ratings[b.video.id] : Number.NEGATIVE_INFINITY;
      return bRating - aRating || nameComparison(a, b);
    }
    if (sort === "duration") return (b.video.duration ?? 0) - (a.video.duration ?? 0) || nameComparison(a, b);
    return b.video.lastModified - a.video.lastModified || nameComparison(a, b);
  });
}

export function selectActorCoverVideo(entry: ActorInsight, seed: string, recentVideoIds: string[]): VideoItem {
  const candidates = entry.videos.map(({ video }) => video);
  if (candidates.length <= 1) return candidates[0] ?? entry.representativeVideo;
  const unseenCandidates = candidates.filter((video) => !recentVideoIds.includes(video.id));
  const candidatePool = unseenCandidates.length
    ? unseenCandidates
    : candidates.filter((video) => video.id !== recentVideoIds[0]);
  return candidatePool[hashActorDiscoveryValue(`${seed}:${entry.actor.id}`) % candidatePool.length] ?? entry.representativeVideo;
}

export function filterAndSortActors({
  actors,
  discoveryBatch,
  discoveryDateKey,
  discoveryScope,
  query,
  recentActorIds,
  sort,
  sortDirection,
}: {
  actors: ActorInsight[];
  discoveryBatch: number;
  discoveryDateKey: string;
  discoveryScope: string;
  query: string;
  recentActorIds: string[];
  sort: ActorSort;
  sortDirection: "asc" | "desc";
}) {
  const normalizedQuery = query.normalize("NFKC").trim().toLocaleLowerCase();
  const matchingActors = actors.filter((entry) =>
    !normalizedQuery
    || entry.actor.name.toLocaleLowerCase().includes(normalizedQuery)
    || entry.actor.aliases.some((alias) => alias.label.toLocaleLowerCase().includes(normalizedQuery))
  );
  const maxVideoCount = Math.max(1, ...matchingActors.map((entry) => entry.videos.length));
  const latestModified = Math.max(0, ...matchingActors.map((entry) => entry.latestModified));
  const earliestModified = Math.min(latestModified, ...matchingActors.map((entry) => entry.latestModified));
  const modifiedRange = Math.max(1, latestModified - earliestModified);
  const recentActorIdSet = new Set(recentActorIds);
  const discoverySeed = `${discoveryScope}:${discoveryDateKey}:${discoveryBatch}`;
  const direction = sortDirection === "asc" ? 1 : -1;

  const getDiscoveryScore = (entry: ActorInsight) => {
    const videoCountScore = Math.log1p(entry.videos.length) / Math.log1p(maxVideoCount);
    const recencyScore = (entry.latestModified - earliestModified) / modifiedRange;
    // 未看比例比"影片多"更接近"这个人还有没有值得看的"：大牌高产不该只靠数量霸榜。
    const unwatchedScore = entry.videos.length ? (entry.stats.unwatchedCount ?? 0) / entry.videos.length : 0;
    const neverWatchedScore = entry.stats.playCount === 0 ? 1 : 0;
    const randomScore = hashActorDiscoveryValue(`${discoverySeed}:${entry.actor.id}`) / 0xffffffff;
    return videoCountScore * 0.2 + recencyScore * 0.15 + unwatchedScore * 0.3 + neverWatchedScore * 0.15 + randomScore * 0.2;
  };

  return matchingActors.sort((a, b) => {
    const nameComparison = a.actor.name.localeCompare(b.actor.name, undefined, { numeric: true, sensitivity: "base" });
    if (sort === "explore") {
      // 已展示过的演员硬排到未展示之后：上一批的高产老面孔不能靠"影片数 0.4"继续占住前几位，
      // 否则"换一批"只会把同一批人洗一遍顺序。
      const seenComparison = Number(recentActorIdSet.has(a.actor.id)) - Number(recentActorIdSet.has(b.actor.id));
      return seenComparison || getDiscoveryScore(b) - getDiscoveryScore(a) || nameComparison;
    }
    if (sort === "name") return nameComparison * direction;
    if (sort === "recent") return (a.latestModified - b.latestModified) * direction || nameComparison;
    if (sort === "playCount") return (a.stats.playCount - b.stats.playCount) * direction || nameComparison;
    if (sort === "duration") return (a.stats.totalPlayedSeconds - b.stats.totalPlayedSeconds) * direction || nameComparison;
    if (sort === "emissionCount") return (a.stats.emissionCount - b.stats.emissionCount) * direction || nameComparison;
    return (a.videos.length - b.videos.length) * direction || nameComparison;
  });
}
