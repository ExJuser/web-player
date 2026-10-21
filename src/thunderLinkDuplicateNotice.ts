import type { ThunderLinkDuplicate } from "./thunderLinkClient";
import { describeLibraryVideo } from "./mediaDownloadNotice";

/**
 * 「这条链接要下的片子，库里疑似已经有了」的一句话说明。
 *
 * 和下载监测里的提示（`describeDownloadLibraryMatch`）共用库内影片的展示口径。
 * 体积结论只在**链接自带体积**时给出：ed2k 在拉起前就知道字节数，可以说“一致 / 不同”；
 * 磁力拿不到最终体积（`sizeBytes` 为 null），这时说“体积一致/待确认”都没有意义，
 * 只会让用户以为应用比过大小。
 */
export function describeThunderLinkDuplicate(
  duplicate: ThunderLinkDuplicate,
  formatSize: (bytes: number) => string,
  formatTime: (value: number) => string,
): string {
  const basisText = duplicate.avid ? `番号 ${duplicate.avid}` : "同名文件";
  const sizeText = duplicate.sizeBytes && duplicate.libraryMatch.sizeComparison === "same"
    ? `，体积一致（${formatSize(duplicate.sizeBytes)}）`
    : duplicate.sizeBytes && duplicate.libraryMatch.sizeComparison === "different"
      ? `，与库里体积不同（这次 ${formatSize(duplicate.sizeBytes)}）`
      : "";
  const extraCount = Math.max(0, duplicate.libraryMatch.totalCount - duplicate.libraryMatch.videos.length);
  const videosText = duplicate.libraryMatch.videos
    .map((video) => describeLibraryVideo(video, formatSize, formatTime))
    .join("；");
  const title = `库里疑似已有（${basisText}${sizeText}）：${videosText}`;
  return extraCount > 0 ? `${title}；另有 ${extraCount} 份` : title;
}
