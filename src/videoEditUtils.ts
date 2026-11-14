import type { VideoEditSegment } from "./playerTypes";

export function createVideoEditSegment(firstTime: number, secondTime: number, updatedAt = Date.now()): VideoEditSegment | null {
  const startTime = Math.min(firstTime, secondTime);
  const endTime = Math.max(firstTime, secondTime);
  if (!Number.isFinite(startTime) || !Number.isFinite(endTime) || startTime < 0 || endTime - startTime < 0.2) {
    return null;
  }
  return {
    id: `edit-${Math.round(startTime * 10)}-${Math.round(endTime * 10)}-${updatedAt.toString(36)}`,
    startTime,
    endTime,
    updatedAt,
  };
}
