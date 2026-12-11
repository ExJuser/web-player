import type { PlaylistSearchRecord } from "./playerPlaylistSearch";
import { normalizeTagKey } from "./tagUtils";

export type PlaylistSearchRecordInput<Video> = {
  video: Video;
  score?: number;
  series?: string;
  studio?: string;
  label?: string;
  directorNames?: string[];
  tags?: string[];
  actorNames?: string[];
  actorAliases?: string[];
  comment?: string;
  highlightDescriptions?: string[];
  library?: string;
};

/** 搜索记录集缓存：只有记录内容真的变了才换身份。 */
export type PlaylistSearchRecordCache = {
  records: PlaylistSearchRecord[];
  signature: string;
};

type IdentifiedVideo = { id: string; name: string; relativePath: string };

const recordFieldSeparator = "\u0000";

function buildRecordSignature(record: PlaylistSearchRecord) {
  return [
    record.id,
    record.title,
    record.path,
    record.score ?? "",
    record.series ?? "",
    record.studio ?? "",
    record.label ?? "",
    (record.directors ?? []).join(","),
    record.library ?? "",
    (record.tags ?? []).join(","),
    (record.actors ?? []).join(","),
    (record.actorAliases ?? []).join(","),
    record.comment ?? "",
    (record.highlightDescriptions ?? []).join(","),
  ].join(recordFieldSeparator);
}

function createPlaylistSearchRecord<Video extends IdentifiedVideo>(
  input: PlaylistSearchRecordInput<Video>,
): PlaylistSearchRecord {
  const actorKeys = new Set([...(input.actorNames ?? []), ...(input.actorAliases ?? [])].map(normalizeTagKey));
  return {
    id: input.video.id,
    title: input.video.name,
    path: input.video.relativePath,
    score: input.score,
    series: input.series,
    // 厂牌/子品牌/导演没刮到的影片不写空字段，记录形状与旧版本保持一致（签名里用 ?? "" 兜底）。
    ...(input.studio ? { studio: input.studio } : {}),
    ...(input.label ? { label: input.label } : {}),
    ...(input.directorNames?.length ? { directors: input.directorNames } : {}),
    // 演员已经作为独立字段参与搜索，标签里再去掉同名项，避免结果里出现重复的命中理由。
    tags: (input.tags ?? []).filter((tag) => !actorKeys.has(normalizeTagKey(tag))),
    actors: input.actorNames,
    actorAliases: input.actorAliases,
    comment: input.comment,
    highlightDescriptions: input.highlightDescriptions,
    library: input.library,
  };
}

/**
 * 构建搜索记录集，并在内容与 `previous` 完全一致时沿用旧数组。
 *
 * 搜索依赖在播放期间会周期性地换身份（进度落库 → 排序 → 系列标题索引），
 * 记录集如果跟着换身份，`useLibrarySearch` 就会重建 worker 索引并重发查询，
 * 右侧结果列表于是每隔几秒闪一次。内容没变就沿用旧数组，这条链路会在这里断开。
 */
export function createStablePlaylistSearchRecords<Video extends IdentifiedVideo>(
  inputs: Array<PlaylistSearchRecordInput<Video>>,
  previous: PlaylistSearchRecordCache,
): PlaylistSearchRecordCache {
  const records = inputs.map(createPlaylistSearchRecord);
  const signature = records.map(buildRecordSignature).join("\n");
  if (signature === previous.signature) return previous;
  return { records, signature };
}

export function createPlaylistSearchRecordInputs<Video extends IdentifiedVideo>(input: {
  videos: Video[];
  tagsByVideoId?: Record<string, string[] | undefined>;
  scoreByVideoId?: Record<string, number | undefined>;
  seriesByVideoId?: ReadonlyMap<string, string>;
  studioByVideoId?: Record<string, string | undefined>;
  labelByVideoId?: Record<string, string | undefined>;
  directorNamesByVideoId?: Record<string, string[] | undefined>;
  actorMetadataByVideoId?: Record<string, { names: string[]; aliases: string[] } | undefined>;
  commentByVideoId?: Record<string, string | undefined>;
  highlightsByVideoId?: Record<string, Array<{ tag?: string }> | undefined>;
  libraryLabelByVideoId?: Record<string, string | undefined>;
}) {
  return input.videos.map((video) => {
    const actorMetadata = input.actorMetadataByVideoId?.[video.id];
    return {
      video,
      score: input.scoreByVideoId?.[video.id],
      series: input.seriesByVideoId?.get(video.id),
      studio: input.studioByVideoId?.[video.id],
      label: input.labelByVideoId?.[video.id],
      directorNames: input.directorNamesByVideoId?.[video.id],
      tags: input.tagsByVideoId?.[video.id],
      actorNames: actorMetadata?.names ?? [],
      actorAliases: actorMetadata?.aliases ?? [],
      comment: input.commentByVideoId?.[video.id],
      highlightDescriptions: (input.highlightsByVideoId?.[video.id] ?? []).flatMap((highlight) => highlight.tag ? [highlight.tag] : []),
      library: input.libraryLabelByVideoId?.[video.id],
    };
  });
}
