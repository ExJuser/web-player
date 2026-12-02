import { FolderOpen, FolderPlus, HardDrive, Pencil, RefreshCw, X } from "lucide-react";

import { formatMediaRootDirectoryClaim } from "./mediaRootDirectoryMatch.mjs";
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

type AmbiguousMediaRootDialogProps = {
  isOpen: boolean;
  directoryName: string;
  candidates: LocalMediaRoot[];
  onCancel: () => void;
  onRescanExisting: () => void;
  onAddNew: () => void;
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
          <h2 id="media-root-label-title">{mediaKind === "photo" ? "命名书架媒体库" : "命名媒体库"}</h2>
          <p id="media-root-label-description">为“{directoryName}”设置一个{mediaKind === "photo" ? "书架" : ""}媒体库名称。</p>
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
            “{mediaRootLabel}”已在{mediaKind === "photo" ? "书架" : "全局"}媒体库中。重新扫描会刷新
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

/**
 * 同名目录裁决弹窗。
 *
 * 以前这里只有一个“该媒体库已添加”：目录名相同就被当成已经添加过，
 * 于是 `F:\学习资料` 会挡掉 `G:\学习资料`，而“重新扫描”还会拿前者的 rootId
 * 去装后者的文件。浏览器句柄证明不了是同一个目录时，必须让用户自己选，
 * 并且把已有库的本机路径摆出来——用户只能靠它区分同名的两个目录。
 */
export function AmbiguousMediaRootDialog({
  isOpen,
  directoryName,
  candidates,
  onCancel,
  onRescanExisting,
  onAddNew,
}: AmbiguousMediaRootDialogProps) {
  const onlyCandidate = candidates.length === 1 ? candidates[0] : null;

  return (
    <ModalDialog
      open={isOpen}
      labelledBy="ambiguous-media-root-title"
      describedBy="ambiguous-media-root-description"
      onClose={onCancel}
      className="media-root-label-dialog"
    >
      <button aria-label="关闭" className="dialog-close" type="button" onClick={onCancel}>
        <X size={18} />
      </button>
      <div className="dialog-icon">
        <FolderOpen size={28} />
      </div>
      <div className="dialog-copy">
        <h2 id="ambiguous-media-root-title">已有同名媒体库</h2>
        <p id="ambiguous-media-root-description">
          {onlyCandidate
            ? `“${directoryName}”这个名字已经属于 ${formatMediaRootDirectoryClaim(onlyCandidate)}。目录名相同不等于同一个文件夹：如果它就是你现在选的文件夹，选“重新扫描已有媒体库”；如果是另一份同名目录（比如换了盘符），选“添加为新媒体库”。`
            : `“${directoryName}”这个名字已经有 ${candidates.length} 个媒体库，而目录名相同不等于同一个文件夹。要继续用你现在选的文件夹，选“添加为新媒体库”；要刷新其中某一个，请回媒体库列表用“刷新全部媒体库”。`}
        </p>
      </div>
      {onlyCandidate ? null : (
        <div className="media-root-candidate-list">
          {candidates.map((candidate) => (
            <code className="media-root-candidate" key={candidate.id}>
              {formatMediaRootDirectoryClaim(candidate)}
            </code>
          ))}
        </div>
      )}
      <div className="dialog-actions">
        <button className="secondary-button" type="button" onClick={onCancel}>
          取消
        </button>
        {onlyCandidate ? (
          <button className="secondary-button" type="button" onClick={onRescanExisting}>
            <RefreshCw size={18} />
            重新扫描已有媒体库
          </button>
        ) : null}
        <button className="primary-button" type="button" onClick={onAddNew}>
          <FolderPlus size={18} />
          添加为新媒体库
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
