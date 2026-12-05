import { photoViewerDecodeRadius, photoViewerWarmRadius } from "./appConfig";

const photoViewerIdleWarmRadius = 2;
const photoViewerDirectionalWarmBehind = 1;
const photoViewerFastNavigationThresholdMs = 300;
const photoViewerFastWarmExtra = 2;

export type PhotoViewerDirection = -1 | 0 | 1;

export type PhotoViewerPosition = {
  albumId: string;
  averageStepMs: number;
  direction: PhotoViewerDirection;
  index: number;
  timestamp: number;
};

export function isPhotoViewerFastNavigation(averageStepMs: number) {
  return averageStepMs > 0 && averageStepMs < photoViewerFastNavigationThresholdMs;
}

export function getPhotoViewerWarmIndexes(
  currentIndex: number,
  imageCount: number,
  direction: PhotoViewerDirection,
  isFastNavigation: boolean,
  options?: { isDoublePage?: boolean },
) {
  const isDoublePage = Boolean(options?.isDoublePage);
  const directionalWarmRadius = photoViewerWarmRadius + (isFastNavigation ? photoViewerFastWarmExtra : 0) + (isDoublePage ? 2 : 0);
  const idleRadius = photoViewerIdleWarmRadius + (isDoublePage ? 1 : 0);
  const behindRadius = photoViewerDirectionalWarmBehind + (isDoublePage ? 1 : 0);
  const offsets = direction === 0
    ? Array.from({ length: idleRadius }, (_, index) => index + 1).flatMap((offset) => [-offset, offset])
    : [
        ...Array.from({ length: directionalWarmRadius }, (_, index) => (index + 1) * direction),
        ...Array.from({ length: behindRadius }, (_, index) => -(index + 1) * direction),
      ];
  // 双页对开时搭档页（+1 或 -1）必须优先留在暖缓存集合里，避免左/右页同时打开时少一页。
  const extraDoubleOffsets = isDoublePage ? [1, -1] : [];
  return Array.from(new Set([0, ...extraDoubleOffsets, ...offsets]
    .map((offset) => currentIndex + offset)
    .filter((index) => index >= 0 && index < imageCount)));
}

export function getPhotoViewerDecodeIndexes(
  currentIndex: number,
  imageCount: number,
  direction: PhotoViewerDirection,
  isFastNavigation: boolean,
  options?: { isDoublePage?: boolean },
) {
  const isDoublePage = Boolean(options?.isDoublePage);
  const offsets = direction === 0
    ? Array.from({ length: photoViewerDecodeRadius + (isDoublePage ? 1 : 0) }, (_, index) => index + 1).flatMap((offset) => [-offset, offset])
    : isFastNavigation
      ? (isDoublePage ? [direction, direction * 2] : [direction])
      : (isDoublePage ? [direction, direction * 2, direction * 3, -direction] : [direction, direction * 2, -direction]);
  const extraDoubleOffsets = isDoublePage ? [1, -1] : [];
  return Array.from(new Set([0, ...extraDoubleOffsets, ...offsets]
    .map((offset) => currentIndex + offset)
    .filter((index) => index >= 0 && index < imageCount)));
}

export function buildPhotoViewerLoadPlan({
  albumId,
  currentIndex,
  imageCount,
  isDoublePage,
  isPageVisible,
  now,
  previousPosition,
  scrollDirection,
}: {
  albumId: string;
  currentIndex: number;
  imageCount: number;
  isDoublePage?: boolean;
  isPageVisible: boolean;
  now: number;
  previousPosition: PhotoViewerPosition | null;
  scrollDirection: PhotoViewerDirection;
}) {
  const sameAlbumPosition = previousPosition?.albumId === albumId ? previousPosition : null;
  const indexDelta = sameAlbumPosition ? currentIndex - sameAlbumPosition.index : 0;
  const stepMs = sameAlbumPosition && indexDelta
    ? (now - sameAlbumPosition.timestamp) / Math.abs(indexDelta)
    : 0;
  const averageStepMs = stepMs
    ? previousPosition?.averageStepMs
      ? previousPosition.averageStepMs * 0.65 + stepMs * 0.35
      : stepMs
    : previousPosition?.averageStepMs ?? 0;
  const indexDirection: PhotoViewerDirection = indexDelta > 0 ? 1 : indexDelta < 0 ? -1 : 0;
  const direction: PhotoViewerDirection = scrollDirection
    || indexDirection
    || sameAlbumPosition?.direction
    || 0;
  const isFastNavigation = isPhotoViewerFastNavigation(averageStepMs);
  const position: PhotoViewerPosition = {
    albumId,
    averageStepMs,
    direction,
    index: currentIndex,
    timestamp: indexDelta ? now : sameAlbumPosition?.timestamp ?? now,
  };
  return {
    position,
    warmIndexes: isPageVisible
      ? getPhotoViewerWarmIndexes(currentIndex, imageCount, direction, isFastNavigation, { isDoublePage })
      : isDoublePage
        ? [currentIndex, currentIndex + 1].filter((index) => index >= 0 && index < imageCount)
        : [currentIndex],
  };
}
