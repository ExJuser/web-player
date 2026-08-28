import { FilePenLine, X } from "lucide-react";

type RenameVideoDialogProps = {
  isOpen: boolean;
  currentName: string;
  value: string;
  error: string;
  isPending: boolean;
  onChange: (value: string) => void;
  onClose: () => void;
  onConfirm: () => void;
};

export function RenameVideoDialog({ isOpen, currentName, value, error, isPending, onChange, onClose, onConfirm }: RenameVideoDialogProps) {
  if (!isOpen) return null;
  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={() => { if (!isPending) onClose(); }}>
      <section className="delete-dialog" role="dialog" aria-modal="true" aria-labelledby="rename-video-title" onMouseDown={(event) => event.stopPropagation()}>
        <button aria-label="关闭" className="dialog-close" type="button" onClick={onClose} disabled={isPending}><X size={18} /></button>
        <div className="dialog-icon"><FilePenLine size={28} /></div>
        <div className="dialog-copy"><h2 id="rename-video-title">重命名影片</h2><p>将直接修改磁盘上的文件名，原播放记录和标签会保留。</p></div>
        <div className="delete-file-preview"><strong>{currentName}</strong><span>请输入新的文件名（需包含扩展名）</span></div>
        <input className="dialog-text-input" value={value} onChange={(event) => onChange(event.target.value)} disabled={isPending} autoFocus />
        {error ? <div className="dialog-inline-error">{error}</div> : null}
        <div className="dialog-actions"><button className="secondary-button" type="button" onClick={onClose} disabled={isPending}>取消</button><button className="primary-button" type="button" onClick={onConfirm} disabled={isPending}>{isPending ? "重命名中..." : "重命名"}</button></div>
      </section>
    </div>
  );
}
