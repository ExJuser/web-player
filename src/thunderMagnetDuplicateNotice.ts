import type { ThunderMagnetDuplicate } from "./thunderMagnetClient";
import { describeLibraryVideo } from "./mediaDownloadNotice";

/**
 * 「这条磁力链接要下的片子，库里疑似已经有了」的一句话说明。
 *
 * 和下载监测里的提示（`describeDownloadLibraryMatch`）共用库内影片的展示口径，
 * 但去掉体积比对：磁力链接在拉起前拿不到最终体积（`downloadBytes` 为 null），
 * 这时说"体积一致/待确认"都没有意义，只会让用户以为应用比过大小。
 */
export function describeThunderMagnetDuplicate(
  duplicate: ThunderMagnetDuplicate,
  formatSize: (bytes: number) => string,
  formatTime: (value: number) => string,
): string {
  const basisText = duplicate.avid ? `番号 ${duplicate.avid}` : "同名文件";
  const extraCount = Math.max(0, duplicate.libraryMatch.totalCount - duplicate.libraryMatch.videos.length);
  const videosText = duplicate.libraryMatch.videos
    .map((video) => describeLibraryVideo(video, formatSize, formatTime))
    .join("；");
  const title = `库里疑似已有（${basisText}）：${videosText}`;
  return extraCount > 0 ? `${title}；另有 ${extraCount} 份` : title;
}
