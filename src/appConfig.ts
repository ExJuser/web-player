// 每批铺几行：书架改成滚到底自动加一批，一次三行（1440 下 8 列 = 24 本）既够填满首屏，
// 又不会让几十张封面同时进解码队列。
export const photoAlbumPageRowCount = 3;
export const photoThumbnailWindowSize = 24;
export const photoViewerWarmRadius = 4;
export const photoViewerDecodeRadius = 2;

let hasStartedLegacyThumbnailMigration = false;

export function shouldStartLegacyThumbnailMigration() {
  if (hasStartedLegacyThumbnailMigration) return false;
  hasStartedLegacyThumbnailMigration = true;
  return true;
}
