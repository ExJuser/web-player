/**
 * 批量缩略图查询的输入/错误口径（服务端）。
 *
 * 客户端一次最多问 200 条；每条都要回答一个状态，缺字段的也要明确说"缺什么"，
 * 不能静默丢掉——否则界面又回到"编号占位、不知道为什么"。
 */

export const maxThumbnailQueryItems = 200;

export function parseThumbnailQueryItems(payload) {
  const rawItems = Array.isArray(payload?.items)
    ? payload.items.slice(0, maxThumbnailQueryItems)
    : [];
  return rawItems.map((item) => {
    const thumbnailId = typeof item?.thumbnailId === "string" ? item.thumbnailId : "";
    const rootId = typeof item?.rootId === "string" ? item.rootId : "";
    const relativePath = typeof item?.relativePath === "string" ? item.relativePath : "";
    const variant = item?.variant === "playlist" || item?.variant === "resume"
      ? item.variant
      : "standard";
    const seekTime = variant === "resume" && Number.isFinite(item?.seekTime)
      ? Math.max(0, item.seekTime)
      : undefined;
    const error = !thumbnailId
      ? "缺少缩略图 id。"
      : !rootId
        ? "缺少媒体库 id。"
        : !relativePath
          ? "缺少影片相对路径。"
          : null;
    return { thumbnailId, rootId, relativePath, variant, seekTime, error };
  });
}

/** ffmpeg 的 stderr 可能几百字符多行，状态接口只留第一行。 */
export function summarizeThumbnailJobError(error, maxLength = 160) {
  const raw = error instanceof Error ? error.message : String(error ?? "");
  const firstLine = raw.split(/\r?\n/u).map((line) => line.trim()).find(Boolean) ?? "未给出原因";
  return firstLine.length > maxLength ? `${firstLine.slice(0, maxLength - 1)}…` : firstLine;
}

/** 源文件/媒体库/ffmpeg 这类环境问题不自动重试；超时、磁盘抖动、ffmpeg 偶发失败可重试。 */
export function isRetryableThumbnailJobError(message) {
  return !/源文件不存在|Unknown media root|未检测到 ffmpeg|需要先配置本机路径|ENOENT|no such file/iu.test(
    String(message ?? ""),
  );
}
