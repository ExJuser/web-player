import type { VideoHighlightSegment } from "./playerTypes";

export type PlaybackSegment = {
  id: string;
  videoId: string;
  highlightIds: string[];
  startTime: number;
  endTime: number;
  tags: string[];
};

type CreatePlaybackSegmentsOptions = {
  videoId: string;
  highlights: VideoHighlightSegment[];
  duration?: number;
};

type LibraryPlaybackSegmentVideo = {
  id: string;
  duration?: number;
  highlights: VideoHighlightSegment[];
};

function normalizeSegment(
  videoId: string,
  segment: VideoHighlightSegment,
  duration?: number,
): PlaybackSegment | null {
  if (!Number.isFinite(segment.startTime) || !Number.isFinite(segment.endTime) || segment.startTime < 0) return null;
  const endTime = duration && Number.isFinite(duration) && duration > 0
    ? Math.min(segment.endTime, duration)
    : segment.endTime;
  if (endTime <= segment.startTime) return null;
  return {
    id: `${videoId}:highlight:${segment.id}`,
    videoId,
    highlightIds: [segment.id],
    startTime: segment.startTime,
    endTime,
    tags: segment.tag ? [segment.tag] : [],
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
    const highlightIds = [...new Set([...previous.highlightIds, ...segment.highlightIds])];
    previous.id = `${previous.videoId}:merged:${highlightIds.join("+")}`;
    previous.highlightIds = highlightIds;
    previous.tags = [...new Set([...previous.tags, ...segment.tags])];
    previous.endTime = Math.max(previous.endTime, segment.endTime);
  }
  return merged;
}

export function createPlaybackSegments({
  videoId,
  highlights,
  duration,
}: CreatePlaybackSegmentsOptions): PlaybackSegment[] {
  const segments = highlights
    .map((segment) => normalizeSegment(videoId, segment, duration))
    .filter((segment): segment is PlaybackSegment => Boolean(segment))
    .sort((a, b) => a.startTime - b.startTime || a.endTime - b.endTime);

  return mergePlaybackSegments(segments);
}

export function createLibraryPlaybackSegments(
  videos: LibraryPlaybackSegmentVideo[],
): PlaybackSegment[] {
  return videos.flatMap((video) => createPlaybackSegments({
    videoId: video.id,
    highlights: video.highlights,
    duration: video.duration,
  }));
}

export function getPlaybackSegmentLabel(segment: PlaybackSegment, index: number) {
  if (segment.tags.length) return segment.tags.join(" / ");
  return `高能片段 ${index + 1}`;
}
