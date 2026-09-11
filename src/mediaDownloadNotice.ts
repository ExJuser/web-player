import type { MediaDownloadItem, MediaDownloadNotice } from "./mediaDownloadTypes";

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
