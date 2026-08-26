export function getSegmentThumbnailSeekTime(startTime: number, endTime: number) {
  if (!Number.isFinite(startTime) || !Number.isFinite(endTime) || endTime <= startTime) {
    return Math.max(0, Number.isFinite(startTime) ? startTime : 0);
  }
  return Math.max(0, startTime + Math.min(0.5, (endTime - startTime) / 2));
}

export function createSegmentThumbnailKey(libraryId: string | null, segmentId: string, seekTime: number) {
  return `${libraryId ?? "browser"}|${segmentId}|${Math.max(0, Math.round(seekTime * 1000))}`;
}

export function createSegmentThumbnailVideoId(segmentId: string, seekTime: number) {
  return `segment-frame|${segmentId}|${Math.max(0, Math.round(seekTime * 1000))}`;
}
