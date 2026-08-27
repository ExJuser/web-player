import type { VideoEditSegment, VideoHighlightSegment } from "./playerTypes";

export type PlaybackSegmentFilter = "all" | "highlight" | "edit";
export type PlaybackSegmentSource = "highlight" | "edit";

export type PlaybackSegment = {
  id: string;
  videoId: string;
  sourceIds: string[];
  highlightIds: string[];
  sources: PlaybackSegmentSource[];
  startTime: number;
  endTime: number;
  tags: string[];
};

type CreatePlaybackSegmentsOptions = {
  videoId: string;
  highlights: VideoHighlightSegment[];
  editSegments: VideoEditSegment[];
  filter: PlaybackSegmentFilter;
  duration?: number;
};

type LibraryPlaybackSegmentVideo = {
  id: string;
  duration?: number;
  highlights: VideoHighlightSegment[];
  editSegments: VideoEditSegment[];
};

function normalizeSegment(
  videoId: string,
  source: PlaybackSegmentSource,
  segment: VideoHighlightSegment | VideoEditSegment,
  duration?: number,
): PlaybackSegment | null {
  if (!Number.isFinite(segment.startTime) || !Number.isFinite(segment.endTime) || segment.startTime < 0) return null;
  const endTime = duration && Number.isFinite(duration) && duration > 0
    ? Math.min(segment.endTime, duration)
    : segment.endTime;
  if (endTime <= segment.startTime) return null;
  return {
    id: `${videoId}:${source}:${segment.id}`,
    videoId,
    sourceIds: [segment.id],
    highlightIds: source === "highlight" ? [segment.id] : [],
    sources: [source],
    startTime: segment.startTime,
    endTime,
    tags: source === "highlight" && "tag" in segment && segment.tag ? [segment.tag] : [],
  };
}

function mergePlaybackSegments(segments: PlaybackSegment[]) {
  const merged: PlaybackSegment[] = [];
  for (const segment of segments) {
    const previous = merged.at(-1);
    if (!previous || segment.startTime > previous.endTime) {
      merged.push(segment);
      continue;
    }
    const sourceIds = [...previous.sourceIds, ...segment.sourceIds];
    previous.id = `${previous.videoId}:merged:${sourceIds.join("+")}`;
    previous.sourceIds = sourceIds;
    previous.highlightIds = [...new Set([...previous.highlightIds, ...segment.highlightIds])];
    previous.sources = [...new Set([...previous.sources, ...segment.sources])];
    previous.tags = [...new Set([...previous.tags, ...segment.tags])];
    previous.endTime = Math.max(previous.endTime, segment.endTime);
  }
  return merged;
}

export function createPlaybackSegments({
  videoId,
  highlights,
  editSegments,
  filter,
  duration,
}: CreatePlaybackSegmentsOptions): PlaybackSegment[] {
  const segments = [
    ...(filter !== "edit" ? highlights.map((segment) => normalizeSegment(videoId, "highlight", segment, duration)) : []),
    ...(filter !== "highlight" ? editSegments.map((segment) => normalizeSegment(videoId, "edit", segment, duration)) : []),
  ]
    .filter((segment): segment is PlaybackSegment => Boolean(segment))
    .sort((a, b) => a.startTime - b.startTime || a.endTime - b.endTime);

  return filter === "all" ? mergePlaybackSegments(segments) : segments;
}

export function createLibraryPlaybackSegments(
  videos: LibraryPlaybackSegmentVideo[],
  filter: PlaybackSegmentFilter,
): PlaybackSegment[] {
  return videos.flatMap((video) => createPlaybackSegments({
    videoId: video.id,
    highlights: video.highlights,
    editSegments: video.editSegments,
    filter,
    duration: video.duration,
  }));
}

export function getPlaybackSegmentLabel(segment: PlaybackSegment, index: number) {
  if (segment.tags.length) return segment.tags.join(" / ");
  if (segment.sources.length > 1) return "高能 + 剪辑";
  return segment.sources[0] === "highlight" ? `高能片段 ${index + 1}` : `剪辑片段 ${index + 1}`;
}
