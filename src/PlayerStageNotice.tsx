import type { ReactNode } from "react";

type PlayerStageNoticeProps = {
  /** 有值且给了 onAction 时才渲染操作按钮。 */
  actionLabel?: string;
  detail: string;
  icon: ReactNode;
  meta?: string;
  title: string;
  variant: "casting" | "picture-in-picture";
  onAction?: () => void;
};

/**
 * 播放器画面被"搬走"时（投屏到电视、切进浏览器画中画）盖在画面区的提示卡。
 * 只做展示与一个可选操作，定时器、状态机都在各自的控制器里。
 */
export function PlayerStageNotice({ actionLabel, detail, icon, meta, title, variant, onAction }: PlayerStageNoticeProps) {
  return (
    <div className={`player-stage-notice ${variant}`} role="status" aria-live="polite">
      <span className="player-stage-notice-icon" aria-hidden="true">{icon}</span>
      <strong className="player-stage-notice-title">{title}</strong>
      {meta ? <span className="player-stage-notice-meta" title={meta}>{meta}</span> : null}
      <p className="player-stage-notice-detail">{detail}</p>
      {actionLabel && onAction ? (
        <button className="player-stage-notice-action" type="button" onClick={onAction}>{actionLabel}</button>
      ) : null}
    </div>
  );
}
