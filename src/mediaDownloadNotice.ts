import type {
  MediaDownloadItem,
  MediaDownloadLibraryMatch,
  MediaDownloadLibraryVideo,
  MediaDownloadNotice,
} from "./mediaDownloadTypes";

/**
 * "未能确认文件"的原因文案。
 *
 * 迅雷任务已经完成、但落盘文件找不到（或不符合入库规则，例如小于 50MB、特殊命名）时，
 * 服务端会把条目留在列表里并带上原因。用户需要据此判断去哪里找文件，
 * 所以三种原因分别说清楚，并把实际路径带上。
 */
export function describeDownloadNotice(
  notice: MediaDownloadNotice,
  formatSize: (bytes: number) => string,
): string {
  const sizeText = notice.sizeBytes === null ? "" : `（${formatSize(notice.sizeBytes)}）`;
  if (notice.code === "ineligible") {
    return `文件不符合入库规则，未加入媒体库${sizeText}：${notice.path}`;
  }
  if (notice.code === "unreadable") {
    return `无法读取下载文件${sizeText}：${notice.path}`;
  }
  return `未找到下载完成的文件：${notice.path}（迅雷可能仍在改名或落盘到其他目录）`;
}

/**
 * 下载失败行的原因说明。
 *
 * 以前失败行只有"下载失败"三个字：没有原因也没有出口。
 * 这里不去猜迅雷失败码的含义（各版本列都可能不存在），而是说清能确认的事实——
 * 文件到底在不在盘上——并给出下一步该做什么。
 */
export function describeDownloadFailure(
  item: MediaDownloadItem,
  formatSize: (bytes: number) => string,
): string {
  const statusText = item.failureStatus ? `迅雷状态码 ${item.failureStatus}` : "迅雷未给出状态码";
  if (typeof item.existingFileSizeBytes === "number" && item.existingFileSizeBytes > 0) {
    return `磁盘上已有同名文件（${formatSize(item.existingFileSizeBytes)}），但迅雷判定下载失败（${statusText}）：${item.relativePath}。可在迅雷里移除该任务后手动确认这个文件。`;
  }
  return `文件未落盘（${statusText}）：${item.relativePath}。需要在迅雷里重试或删除该任务，否则这一行会一直占着后台任务。`;
}

function formatDuration(seconds: number | null, formatTime: (value: number) => string) {
  return Number.isFinite(seconds) && seconds !== null && seconds > 0 ? formatTime(seconds) : null;
}

/**
 * 体积结论是对着哪一份库内影片下的。
 *
 * 服务端以「与这次下载体积最接近的那一份」为结论依据（见 `server/downloadLibraryMatch.mjs`），
 * 而展示顺序是体积倒序——两者经常不是同一条。不显式标出的话，文案就会出现
 * "体积一致 · 4K 版（400 MiB）"这种把结论挂到另一份文件上的误导句子。
 */
function comparisonVideoIndex(match: MediaDownloadLibraryMatch): number {
  const download = match.downloadBytes;
  if (download === null || match.sizeComparison === null) return -1;
  let bestIndex = -1;
  let bestDistance = Number.POSITIVE_INFINITY;
  match.videos.forEach((video, index) => {
    if (video.sizeBytes === null) return;
    const distance = Math.abs(video.sizeBytes - download);
    if (distance < bestDistance) {
      bestDistance = distance;
      bestIndex = index;
    }
  });
  return bestIndex;
}

/** 这一份在提示里是什么角色：结论依据标"参照这一份"，其余标"库里还有"。 */
function describeLibraryVideoPrefix(match: MediaDownloadLibraryMatch, index: number): string {
  const comparisonIndex = comparisonVideoIndex(match);
  if (comparisonIndex < 0) return "";
  if (index === comparisonIndex) return "参照这一份：";
  return match.videos.length > 1 ? "库里还有：" : "";
}

/** 一句话说清"库里那份是什么、和这次要下载的比差在哪"。 */
export function describeLibraryVideo(
  video: MediaDownloadLibraryVideo,
  formatSize: (bytes: number) => string,
  formatTime: (value: number) => string,
): string {
  const sizeText = video.sizeBytes === null ? "体积未知" : formatSize(video.sizeBytes);
  const durationText = formatDuration(video.durationSeconds, formatTime);
  const location = video.libraryLabel || "媒体库";
  return `${video.name}（${sizeText}${durationText ? ` · ${durationText}` : ""} · ${location}）`;
}

/**
 * 体积比对结论的文案。
 *
 * 只有迅雷给出最终体积、且库内那份也有体积时才下结论；两者都拿不到时说"体积待确认"，
 * 不能因为字段缺失就默认"一样"或"不一样"。
 */
export function describeSizeComparison(
  match: MediaDownloadLibraryMatch,
  formatSize: (bytes: number) => string,
): string {
  const download = match.downloadBytes;
  const comparisonIndex = comparisonVideoIndex(match);
  const library = comparisonIndex >= 0 ? match.videos[comparisonIndex].sizeBytes : null;
  if (download === null || library === null) return "体积待确认";
  const difference = download - library;
  const percent = library > 0 ? Math.round(Math.abs(difference) / library * 100) : null;
  if (match.sizeComparison === "same") return `体积一致（${formatSize(library)}）`;
  const direction = difference > 0 ? "大于" : "小于";
  return `体积${direction}库里那份 ${percent === null ? "" : `${percent}%`}（这次 ${formatSize(download)}、库里那份 ${formatSize(library)}）`;
}

/**
 * 后台任务行里的「库里已经有这部片」提示。
 *
 * 用户下载时不会先去应用里查，所以这条提示的价值就在于：在**还没下完**的时候就说清
 * 库里有哪一份、两份差在哪，让人有机会当场取消迅雷里那个任务。
 */
export function describeDownloadLibraryMatch(
  match: MediaDownloadLibraryMatch,
  formatSize: (bytes: number) => string,
  formatTime: (value: number) => string,
): string {
  const basisText = match.basis === "avid" ? `番号 ${match.key}` : "同名文件";
  const extraCount = Math.max(0, match.totalCount - match.videos.length);
  const videosText = match.videos
    .map((video, index) => `${describeLibraryVideoPrefix(match, index)}${describeLibraryVideo(video, formatSize, formatTime)}`)
    .join("；");
  return [
    `媒体库里已有同名影片（${basisText}）`,
    describeSizeComparison(match, formatSize),
    videosText,
    extraCount > 0 ? `另有 ${extraCount} 份` : "",
  ].filter(Boolean).join(" · ");
}
