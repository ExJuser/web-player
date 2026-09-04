import type { LocalMediaRoot } from "./mediaRootScanCache";
import type { MediaDownloadItem } from "./mediaDownloadTypes";
import { formatFileSize, formatRelativeTime } from "./playerFormatUtils";

type HomeDownloadsCardProps = {
  mediaRoots: LocalMediaRoot[];
  downloads: MediaDownloadItem[];
  downloadMonitorStatus: "idle" | "loading" | "ready" | "unavailable" | "error";
  downloadLastUpdatedAt: number | null;
};

export function HomeDownloadsCard({
  mediaRoots,
  downloads,
  downloadMonitorStatus,
  downloadLastUpdatedAt,
}: HomeDownloadsCardProps) {
  const rootLabelById = new Map(mediaRoots.map((root) => [root.id, root.label]));
  const hasDownloadNotice = downloadMonitorStatus === "unavailable" || downloadMonitorStatus === "error";
  const downloadStatusText = downloadMonitorStatus === "error"
    ? "暂时无法读取迅雷下载状态"
    : "未检测到迅雷下载任务";

  function formatDownloadEta(seconds: number | null) {
    if (!Number.isFinite(seconds) || seconds === null || seconds < 0) return null;
    const value = Math.max(1, Math.ceil(seconds));
    if (value < 60) return `约 ${value} 秒`;
    const minutes = Math.ceil(value / 60);
    if (minutes < 60) return `约 ${minutes} 分钟`;
    const hours = Math.ceil(minutes / 60);
    if (hours < 24) return `约 ${hours} 小时`;
    return `约 ${Math.ceil(hours / 24)} 天`;
  }

  function formatDownloadMeta(item: MediaDownloadItem) {
    const sizeText = item.totalBytes > 0
      ? `${formatFileSize(item.receivedBytes)} / ${formatFileSize(item.totalBytes)}`
      : `已下载 ${formatFileSize(item.receivedBytes)}`;
    const statusText = item.state === "queued"
      ? "等待下载"
      : item.state === "paused"
        ? "已暂停"
        : item.state === "finishing"
          ? "正在整理文件"
          : item.state === "failed"
            ? "下载失败"
            : null;
    const speedText = item.speedBytesPerSecond == null ? null : `${formatFileSize(item.speedBytesPerSecond)}/s`;
    const etaText = formatDownloadEta(item.etaSeconds);
    return [rootLabelById.get(item.mediaRootId) ?? "媒体库", sizeText, statusText ?? speedText, statusText ? null : etaText]
      .filter(Boolean)
      .join(" · ");
  }

  function renderDownloadRow(item: MediaDownloadItem) {
    const percent = item.progress === null
      ? null
      : item.state === "finishing" ? 100 : Math.min(99, Math.floor(item.progress * 100));
    const stateText = item.state === "downloading"
      ? "正在下载"
      : item.state === "queued"
        ? "等待下载"
        : item.state === "paused"
          ? "已暂停"
          : item.state === "finishing"
            ? "正在整理文件"
            : "下载失败";
    return (
      <div
        className={`media-download-row is-${item.state}`}
        key={item.id}
        role="group"
        aria-label={`${item.displayName}，${stateText}${percent === null ? "" : `，${percent}%`}`}
      >
        <div className="media-download-title-line">
          <strong className="media-download-title">{item.displayName}</strong>
          {percent === null ? null : <span className="media-download-percent">{percent}%</span>}
        </div>
        <div className="media-download-meta">{formatDownloadMeta(item)}</div>
        {percent === null ? null : (
          <div
            className="media-download-progress-track"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
            aria-label={`${item.displayName} 下载进度`}
          >
            <div className="media-download-progress-fill" style={{ width: `${percent}%` }} />
          </div>
        )}
      </div>
    );
  }

  return (
    <section className="home-section media-library-downloads" aria-labelledby="home-media-downloads-title">
      <div className="media-library-downloads-heading">
        <h3 id="home-media-downloads-title">{downloads.length ? `下载中（${downloads.length}）` : "下载状态"}</h3>
        {downloads.length ? <span>更新于 {formatRelativeTime(downloadLastUpdatedAt ?? Date.now())}</span> : null}
      </div>
      {hasDownloadNotice ? (
        <p className="media-download-state" aria-live="polite">{downloadStatusText}</p>
      ) : null}
      {downloads.length ? (
        <div className={`media-download-list${downloads.length > 5 ? " custom-scrollbar" : ""}`}>
          {downloads.map(renderDownloadRow)}
        </div>
      ) : null}
    </section>
  );
}
