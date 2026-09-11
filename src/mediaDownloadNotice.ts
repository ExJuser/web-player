import type { MediaDownloadNotice } from "./mediaDownloadTypes";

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
