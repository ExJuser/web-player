import { FolderOpen, HardDrive, Pencil, RefreshCw, X } from "lucide-react";

import { ModalDialog } from "./ModalDialog";
import type { LocalMediaRoot } from "./mediaRootScanCache";

type MediaRootLabelDialogProps = {
  isOpen: boolean;
  directoryName: string;
  mediaKind?: "video" | "photo";
  value: string;
  onClose: () => void;
  onSubmit: () => void;
  onValueChange: (value: string) => void;
};

type ExistingMediaRootDialogProps = {
  isOpen: boolean;
  directoryName: string;
  mediaRootLabel: string;
  mediaKind?: "video" | "photo";
  onCancel: () => void;
  onRescan: () => void;
};

type MediaRootEditDialogViewProps = {
  isOpen: boolean;
  root: LocalMediaRoot;
  label: string;
  serverPath: string;
  error: string;
  isSaving: boolean;
  onClose: () => void;
  onSubmit: () => void;
  onLabelChange: (value: string) => void;
  onServerPathChange: (value: string) => void;
};

export function MediaRootLabelDialog({
  isOpen,
  directoryName,
  mediaKind = "video",
  value,
  onClose,
  onSubmit,
  onValueChange,
}: MediaRootLabelDialogProps) {
  return (
    <ModalDialog open={isOpen} labelledBy="media-root-label-title" describedBy="media-root-label-description" onClose={onClose} className="media-root-label-dialog">
        <button aria-label="关闭" className="dialog-close" type="button" onClick={onClose}>
          <X size={18} />
        </button>
        <div className="dialog-icon">
          <FolderOpen size={28} />
        </div>
        <div className="dialog-copy">
          <h2 id="media-root-label-title">{mediaKind === "photo" ? "命名看图媒体库" : "命名媒体库"}</h2>
          <p id="media-root-label-description">为“{directoryName}”设置一个{mediaKind === "photo" ? "看图" : ""}媒体库名称。</p>
        </div>
        <label className="media-root-label-field">
          <span>媒体库名称</span>
          <input
            data-dialog-initial-focus
            type="text"
            value={value}
            onChange={(event) => onValueChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") onSubmit();
            }}
          />
        </label>
        <div className="dialog-actions">
          <button className="secondary-button" type="button" onClick={onClose}>
            取消
          </button>
          <button className="primary-button" type="button" onClick={onSubmit} disabled={!value.trim()}>
            确定
          </button>
        </div>
    </ModalDialog>
  );
}

export function ExistingMediaRootDialog({
  isOpen,
  directoryName,
  mediaRootLabel,
  mediaKind = "video",
  onCancel,
  onRescan,
}: ExistingMediaRootDialogProps) {
  return (
    <ModalDialog open={isOpen} labelledBy="existing-media-root-title" describedBy="existing-media-root-description" onClose={onCancel} className="media-root-label-dialog">
        <button aria-label="关闭" className="dialog-close" type="button" onClick={onCancel}>
          <X size={18} />
        </button>
        <div className="dialog-icon">
          <FolderOpen size={28} />
        </div>
        <div className="dialog-copy">
          <h2 id="existing-media-root-title">该媒体库已添加</h2>
          <p id="existing-media-root-description">
            “{mediaRootLabel}”已在{mediaKind === "photo" ? "看图" : "全局"}媒体库中。重新扫描会刷新
            “{directoryName}”下的{mediaKind === "photo" ? "图片" : "视频和字幕"}。
          </p>
        </div>
        <div className="dialog-actions">
          <button className="secondary-button" type="button" onClick={onCancel}>
            取消
          </button>
          <button className="primary-button" type="button" onClick={onRescan}>
            <RefreshCw size={18} />
            重新扫描
          </button>
        </div>
    </ModalDialog>
  );
}

export function MediaRootEditDialogView({
  isOpen,
  root,
  label,
  serverPath,
  error,
  isSaving,
  onClose,
  onSubmit,
  onLabelChange,
  onServerPathChange,
}: MediaRootEditDialogViewProps) {
  const isBrowserRoot = root.source === "browser";
  const originalServerPath = isBrowserRoot ? root.localPath ?? "" : root.path;
  const hasPathChanged = serverPath.trim() !== originalServerPath;
  const isSubmitDisabled = Boolean(
    isSaving ||
    !label.trim() ||
    (!isBrowserRoot && !serverPath.trim()) ||
    (label.trim() === root.label.trim() && !hasPathChanged),
  );

  return (
    <ModalDialog
      open={isOpen}
      labelledBy="media-root-edit-title"
      describedBy="media-root-edit-description"
      onClose={onClose}
      busy={isSaving}
      closeOnBackdrop={!isSaving}
      className="media-root-edit-dialog"
    >
        <button aria-label="关闭" className="dialog-close" type="button" onClick={onClose} disabled={isSaving}>
          <X size={18} />
        </button>
        <div className="dialog-icon">
          <Pencil size={26} />
        </div>
        <div className="dialog-copy">
          <h2 id="media-root-edit-title">编辑媒体库</h2>
          <p id="media-root-edit-description">修改显示名称和本机目录映射，不会移动文件或改变视频数据身份。</p>
        </div>
        <label className="media-root-label-field">
          <span>媒体库名称</span>
          <input
            data-dialog-initial-focus
            type="text"
            value={label}
            maxLength={80}
            onChange={(event) => onLabelChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") onSubmit();
            }}
            disabled={isSaving}
          />
        </label>
        <div className="media-root-path-preview">
          <span>媒体库 ID</span>
          <code>{root.id}</code>
        </div>
        <div className="media-root-path-preview">
          <span>来源类型</span>
          <code>{isBrowserRoot ? "浏览器目录" : "本地目录"}</code>
        </div>
        {isBrowserRoot ? (
          <div className="media-root-path-preview">
            <span>浏览器目录</span>
            <code>{root.path}</code>
          </div>
        ) : null}
        <label className="media-root-label-field">
          <span>本机真实路径</span>
          <input
            type="text"
            value={serverPath}
            placeholder={isBrowserRoot ? "可留空，例如 D:\\Media\\Anime" : "例如 D:\\Media\\Anime"}
            onChange={(event) => onServerPathChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") onSubmit();
            }}
            disabled={isSaving}
          />
        </label>
        {isBrowserRoot ? (
          <small className="media-root-edit-help">留空时，服务端扫描、ffmpeg、删除和重命名等能力不可用。</small>
        ) : null}
        {hasPathChanged ? (
          <div className="media-root-edit-hint">这里只修改路径映射，不会移动文件；请确保新目录保留原相对目录结构。</div>
        ) : null}
        {error ? <div className="dialog-inline-error">{error}</div> : null}
        <div className="dialog-actions">
          <button className="secondary-button" type="button" onClick={onClose} disabled={isSaving}>
            取消
          </button>
          <button className="primary-button" type="button" onClick={onSubmit} disabled={isSubmitDisabled}>
            <HardDrive size={18} />
            {isSaving ? "保存中..." : "保存更改"}
          </button>
        </div>
    </ModalDialog>
  );
}
