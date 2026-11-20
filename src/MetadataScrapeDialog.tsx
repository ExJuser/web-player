import { Sparkles, X } from "lucide-react";

import { isTerminalMetadataScrapeTask, type MetadataScrapeTask } from "./metadataScrapeClient";
import { ModalDialog } from "./ModalDialog";

type MetadataScrapeDialogProps = {
  isOpen: boolean;
  videoName: string;
  isRescrape: boolean;
  nfoStatus: string;
  providerConfigured: boolean;
  providerBaseUrl: string;
  isPending: boolean;
  error: string;
  task?: MetadataScrapeTask | null;
  onClose: () => void;
  onConfirm: () => void;
  onCancelTask?: (taskId: string) => void;
  onRetryTask?: (taskId: string) => void;
  onResumeTask?: (taskId: string) => void;
};

function nfoStatusText(status: string) {
  if (status === "parsed") return "已识别 NFO 元数据";
  if (status === "invalid") return "NFO 存在但无法解析";
  if (status === "tooLarge") return "NFO 超过 2 MiB，未解析";
  return "没有识别到 NFO 元数据";
}

function taskStateText(task: MetadataScrapeTask) {
  switch (task.state) {
    case "queued": return "排队中";
    case "scraping": return "正在刮削";
    case "scraped": return "已刮削，准备整理";
    case "organizing": return "正在整理文件";
    case "migrating": return "正在迁移影片数据";
    case "deferred": return "已刮削，等待整理";
    case "cancelling": return "正在取消";
    case "done": return "已完成";
    case "failed": return "失败";
    case "cancelled": return "已取消";
    case "interrupted": return "已中断";
    default: return task.state;
  }
}

export function MetadataScrapeDialog({
  isOpen,
  videoName,
  isRescrape,
  nfoStatus,
  providerConfigured,
  providerBaseUrl,
  isPending,
  error,
  task = null,
  onClose,
  onConfirm,
  onCancelTask,
  onRetryTask,
  onResumeTask,
}: MetadataScrapeDialogProps) {
  const hasTask = Boolean(task);
  const isActiveTask = Boolean(task && !isTerminalMetadataScrapeTask(task));
  const canResume = task?.state === "deferred" || task?.state === "scraped";
  const canRetry = task?.state === "failed" || task?.state === "cancelled" || task?.state === "interrupted";
  const total = Math.max(1, Number(task?.total) || 1);
  const percent = task ? Math.max(0, Math.min(100, Math.round((Number(task.done) / total) * 100))) : 0;

  return (
    <ModalDialog
      open={isOpen}
      labelledBy="metadata-scrape-title"
      describedBy="metadata-scrape-description"
      onClose={onClose}
      busy={isPending}
      closeOnBackdrop={!isPending}
      className="delete-dialog"
    >
      <button aria-label="关闭" className="dialog-close" type="button" onClick={onClose} disabled={isPending}><X size={18} /></button>
      <div className="dialog-icon"><Sparkles size={28} /></div>
      <div className="dialog-copy">
        <h2 id="metadata-scrape-title">{hasTask ? "元数据刮削任务" : isRescrape ? "重新刮削元数据" : "刮削元数据"}</h2>
        <p id="metadata-scrape-description">
          {hasTask
            ? "任务会先更新元数据；文件整理由 Amane 执行，移动后本应用会自动迁移进度、标签和评分。"
            : "使用 Amane 抓取这部影片的标题、演员、标签和发行信息，并写入同目录的 NFO 与海报/剧照。"}
        </p>
      </div>
      <div className="metadata-scrape-body">
      <div className="delete-file-preview">
        <strong>{videoName}</strong>
        <span>{hasTask ? taskStateText(task!) : nfoStatusText(nfoStatus)}</span>
      </div>

      {hasTask ? (
        <>
          {isActiveTask || task?.state === "done" ? (
            <>
              <div className="media-download-progress-track" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} aria-label="元数据任务进度">
                <div className="media-download-progress-fill" style={{ width: `${percent}%` }} />
              </div>
              <div className="dialog-copy">
                <p>{task?.currentLabel || taskStateText(task!)} · {task?.done ?? 0}/{task?.total ?? 0}</p>
              </div>
            </>
          ) : null}
          {task?.errorMessage ? <div className="dialog-inline-error">{task.errorMessage}</div> : null}
          {task?.newRelativePath ? <div className="dialog-copy"><p>整理后位置：<code>{task.newRelativePath}</code></p></div> : null}
        </>
      ) : (
        <>
          {isRescrape ? (
            <div className="dialog-copy">
              <p>现有 NFO 和同名图片可能被覆盖，文件也可能被 Amane 改名/移动；本应用会在移动后自动迁移进度、标签和评分。</p>
            </div>
          ) : null}
          {!providerConfigured ? (
            <div className="dialog-copy">
              <p>
                还没有配置刮削服务。先启动 Amane，并在 <code>.env.local</code> 写入 <code>AMANE_BASE_URL</code> 与 <code>AMANE_TOKEN</code>；
                然后在 Amane 里为每个媒体库建立同路径的库。
              </p>
            </div>
          ) : (
            <div className="dialog-copy">
              <p>刮削服务：<code>{providerBaseUrl || "已配置"}</code></p>
              <p>正在播放的影片只会先更新元数据；切换影片后会自动整理文件，也可以稍后在「刮削队列」里手动点「立即整理」。</p>
            </div>
          )}
        </>
      )}

      {error ? <div className="dialog-inline-error">{error}</div> : null}
      <div className="dialog-actions">
        <button className="secondary-button" type="button" onClick={onClose} disabled={isPending}>
          {hasTask && isActiveTask ? "后台运行" : "关闭"}
        </button>
        {hasTask && isActiveTask && task ? (
          <button className="secondary-button" type="button" onClick={() => onCancelTask?.(task.id)}>取消任务</button>
        ) : null}
        {canResume && task ? (
          <button className="primary-button" type="button" onClick={() => onResumeTask?.(task.id)}>立即整理</button>
        ) : null}
        {canRetry && task ? (
          <button className="primary-button" type="button" onClick={() => onRetryTask?.(task.id)}>重试</button>
        ) : null}
        {task?.state === "done" ? (
          <button className="primary-button" type="button" onClick={onConfirm} disabled={isPending || !providerConfigured}>
            {isPending ? "正在提交..." : "重新刮削"}
          </button>
        ) : null}
        {!hasTask ? (
          <button className="primary-button" type="button" onClick={onConfirm} disabled={isPending || !providerConfigured}>
            {isPending ? "正在提交..." : isRescrape ? "重新刮削" : "开始刮削"}
          </button>
        ) : null}
      </div>
      </div>
    </ModalDialog>
  );
}
