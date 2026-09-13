import { extractFilenameSeriesCode } from "./playerSeriesUtils";
import type { DuplicatePlaylistVideoMeta } from "./playerUiState";
import type { PlaylistSortMode, VideoItem } from "./playerTypes";

export type PlaylistVideoGroup = {
  /** 组身份，跨页保持稳定，用于 React key。 */
  key: string;
  /** 文件名番号系列前缀；非系列分组时为 null。 */
  code: string | null;
  /** 演员名称分组的第一位演员名；非演员分组时为 null。 */
  actorName: string | null;
  /** 重复检测分组元数据；非重复分组时为 null。 */
  duplicateMeta: DuplicatePlaylistVideoMeta | null;
  /** 整组影片（可能跨越多个分页）。 */
  videos: VideoItem[];
};

export type PlaylistGroupSegment = {
  group: PlaylistVideoGroup;
  /** 本页片段身份，跨页保持稳定，用于 React key。 */
  key: string;
  /** 本页可见的影片片段。 */
  videos: VideoItem[];
  /** 该组从上一页延续到本页。 */
  isContinuation: boolean;
  /** 该组在本页之后还有成员。 */
  continuesAfterPage: boolean;
};

/**
 * 分组口径必须与播放列表的实际排序一致：系列模式下 App 强制按文件名排序（忽略用户的排序偏好），
 * 其余模式沿用用户选择的排序。两者不一致时会出现“按名字排好序却不分组”的空档。
 */
export function resolvePlaylistGroupingSortMode(isSeriesMode: boolean, playlistSortMode: PlaylistSortMode): PlaylistSortMode {
  return isSeriesMode ? "name" : playlistSortMode;
}

/**
 * 在**整个播放列表范围**内分组，而不是逐页分组。
 * 相邻规则与旧实现一致：重复模式按重复组序号，文件名排序按番号前缀，
 * 演员名称排序按第一位演员名，其余一个视频一组。
 * 跨页归属由 slicePlaylistGroupsForPage 处理，避免同系列被分页切线拆散。
 *
 * 这里只合并**相邻**影片，因此依赖 getSortedVideos 的 name 口径把同番号排成连续块
 * （文件名开头的站点名/字幕组前缀不能把同番号拆开），否则一个系列会出现多个分组标题。
 * 不要改成“全局收集同番号影片”：分组顺序必须与播放列表索引顺序一致，否则分页与序号会错位。
 *
 * 演员口径同理：sortVideosByActorName 已把同一演员排成连续块；一部影片对应多个演员时
 * 只按第一位演员归组（影片在列表里仍然只出现一次）。
 */
export function createPlaylistVideoGroups(
  videos: VideoItem[],
  sortMode: PlaylistSortMode,
  isDuplicatePlaylistActive: boolean,
  duplicatePlaylistMetaByVideoId: ReadonlyMap<string, DuplicatePlaylistVideoMeta>,
  primaryActorNameByVideoId: ReadonlyMap<string, string> = new Map(),
): PlaylistVideoGroup[] {
  const groups: PlaylistVideoGroup[] = [];
  videos.forEach((video) => {
    const duplicateMeta = isDuplicatePlaylistActive ? duplicatePlaylistMetaByVideoId.get(video.id) ?? null : null;
    const code = !isDuplicatePlaylistActive && sortMode === "name" ? extractFilenameSeriesCode(video.name) : null;
    const actorName = !isDuplicatePlaylistActive && sortMode === "actor" ? primaryActorNameByVideoId.get(video.id) ?? null : null;
    const previous = groups.at(-1);
    if (previous) {
      if (duplicateMeta?.groupIndex && previous.duplicateMeta?.groupIndex === duplicateMeta.groupIndex) {
        previous.videos.push(video);
        return;
      }
      if (code && previous.code === code) {
        previous.videos.push(video);
        return;
      }
      // 没有演员的影片不并组：它们只是排在末尾，彼此之间没有共同的分组身份。
      if (actorName && previous.actorName === actorName) {
        previous.videos.push(video);
        return;
      }
    }
    groups.push({
      key: duplicateMeta
        ? `duplicate-group:${duplicateMeta.groupIndex}:${video.id}`
        : code
          ? `filename-series:${code}:${video.id}`
          : actorName
            ? `actor:${actorName}:${video.id}`
            : `video:${video.id}`,
      code,
      actorName,
      duplicateMeta,
      videos: [video],
    });
  });
  return groups;
}

/**
 * 按全量影片索引区间 [startIndex, endIndex) 取本页分组片段。
 * 一个组跨越页边界时会分成多段：后一段 isContinuation 为 true，前一段 continuesAfterPage 为 true。
 */
export function slicePlaylistGroupsForPage(
  groups: PlaylistVideoGroup[],
  startIndex: number,
  endIndex: number,
): PlaylistGroupSegment[] {
  if (endIndex <= startIndex) return [];
  const segments: PlaylistGroupSegment[] = [];
  let cursor = 0;
  for (const group of groups) {
    const groupStart = cursor;
    const groupEnd = cursor + group.videos.length;
    cursor = groupEnd;
    if (groupEnd <= startIndex) continue;
    if (groupStart >= endIndex) break;

    const sliceStart = Math.max(startIndex - groupStart, 0);
    const sliceEnd = Math.min(endIndex - groupStart, group.videos.length);
    const videos = group.videos.slice(sliceStart, sliceEnd);
    if (!videos.length) continue;
    segments.push({
      group,
      key: `${group.key}:${sliceStart}`,
      videos,
      isContinuation: sliceStart > 0,
      continuesAfterPage: sliceEnd < group.videos.length,
    });
  }
  return segments;
}

/** 分组标题右侧的数量文案：整组都在本页时只报总数，跨页时补充本页数量与后续页提示。 */
export function formatPlaylistGroupCountLabel(segment: PlaylistGroupSegment) {
  const totalCount = segment.group.videos.length;
  if (segment.videos.length >= totalCount) return `${totalCount} 部影片`;
  return `共 ${totalCount} 部影片 · 本页 ${segment.videos.length} 部${segment.continuesAfterPage ? "，续见下页" : ""}`;
}
