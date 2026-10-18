import { useEffect, useSyncExternalStore } from "react";

import type { ThumbnailVariant } from "./playerStorage";
import type { VideoMetadata } from "./playerTypes";
import {
  getThumbnailQueueProgress,
  setThumbnailLibraryId,
  setThumbnailMetadataHandler,
  setThumbnailVariant,
  subscribeThumbnailQueueProgress,
} from "./thumbnailScheduler";

/**
 * App 只做三件事：告诉调度器当前媒体库、当前缩略图尺寸口径、以及"元数据回写"出口。
 * 需求本身由 `useVideoThumbnail` 在各组件里登记，App 不再维护清单。
 */
export function useThumbnailScheduler({
  libraryId,
  onMetadata,
  variant,
}: {
  libraryId: string | null;
  onMetadata: (videoId: string, metadata: VideoMetadata) => void;
  variant: ThumbnailVariant;
}) {
  useEffect(() => {
    setThumbnailLibraryId(libraryId);
  }, [libraryId]);
  useEffect(() => {
    setThumbnailVariant(variant);
  }, [variant]);
  useEffect(() => {
    setThumbnailMetadataHandler(onMetadata);
  }, [onMetadata]);

  return useSyncExternalStore(
    subscribeThumbnailQueueProgress,
    getThumbnailQueueProgress,
    getThumbnailQueueProgress,
  );
}
