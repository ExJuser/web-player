import { Sparkles, X } from "lucide-react";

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
  onClose: () => void;
  onConfirm: () => void;
};

function nfoStatusText(status: string) {
  if (status === "parsed") return "已识别 NFO 元数据";
  if (status === "invalid") return "NFO 存在但无法解析";
  if (status === "tooLarge") return "NFO 超过 2 MiB，未解析";
  return "没有识别到 NFO 元数据";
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
  onClose,
  onConfirm,
}: MetadataScrapeDialogProps) {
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
        <h2 id="metadata-scrape-title">{isRescrape ? "重新刮削元数据" : "刮削元数据"}</h2>
        <p id="metadata-scrape-description">
          使用 Amane 抓取这部影片的标题、演员、标签和发行信息，并写入同目录的 NFO 与海报/剧照。
        </p>
      </div>
      <div className="delete-file-preview">
        <strong>{videoName}</strong>
        <span>{nfoStatusText(nfoStatus)}</span>
      </div>
      {isRescrape ? (
        <div className="dialog-copy">
          <p>
            现有 NFO 和同名图片可能被覆盖，文件也可能被 Amane 改名/移动；本应用会在移动后自动迁移进度、标签和评分。
          </p>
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
          <p>正在播放的影片只会更新元数据，等你切换影片后再整理文件。</p>
        </div>
      )}
      {error ? <div className="dialog-inline-error">{error}</div> : null}
      <div className="dialog-actions">
        <button className="secondary-button" type="button" onClick={onClose} disabled={isPending}>取消</button>
        <button className="primary-button" type="button" onClick={onConfirm} disabled={isPending || !providerConfigured}>
          {isPending ? "正在提交..." : isRescrape ? "重新刮削" : "开始刮削"}
        </button>
      </div>
    </ModalDialog>
  );
}
