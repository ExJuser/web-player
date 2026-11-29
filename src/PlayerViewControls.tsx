import { EyeOff, Keyboard, Maximize, PictureInPicture2, RotateCw, Tags, Zap } from "lucide-react";
import type { ReactNode } from "react";

type PlayerViewControlsProps = {
  hasCurrentVideo: boolean;
  castControl: ReactNode;
  isCinemaMode: boolean;
  isCasting: boolean;
  /** 画面是否正在定制画中画小窗里（见下面的提示文案说明）。 */
  isDocumentPictureInPicture: boolean;
  isPrivacyMode: boolean;
  normalizedVideoRotation: number;
  showStartFromHighEnergy: boolean;
  startFromHighEnergy: boolean;
  videoTagCount: number;
  onOpenTagDialog: () => void;
  onRotateVideo: () => void;
  onToggleCinemaMode: () => void;
  onToggleFullscreen: () => void;
  onTogglePictureInPicture: () => void;
  onTogglePrivacyMode: () => void;
  onToggleShortcutDialog: () => void;
  onToggleStartFromHighEnergy: () => void;
};

/**
 * 画中画按钮的悬浮提示按当前真实状态给。
 *
 * 定制画中画小窗不是 `document.pictureInPictureElement`（那个元素此时已经离开主窗口的 DOM），
 * 只看后者会把"正在定制小窗里播"显示成还能再进一次，所以状态由调用方传进来。
 */
function describePictureInPictureButtonTitle(
  isCasting: boolean,
  isDocumentPictureInPicture: boolean,
  isNativePictureInPicture: boolean,
  normalizedVideoRotation: number,
): string {
  if (isCasting) return "投屏时不能使用画中画";
  if (isDocumentPictureInPicture) return "退出定制画中画小窗";
  if (isNativePictureInPicture) return "退出画中画";
  return normalizedVideoRotation ? "画中画（画面当前是旋转后的角度）" : "画中画";
}

export function PlayerViewControls({
  hasCurrentVideo,
  castControl,
  isCinemaMode,
  isCasting,
  isDocumentPictureInPicture,
  isPrivacyMode,
  normalizedVideoRotation,
  showStartFromHighEnergy,
  startFromHighEnergy,
  videoTagCount,
  onOpenTagDialog,
  onRotateVideo,
  onToggleCinemaMode,
  onToggleFullscreen,
  onTogglePictureInPicture,
  onTogglePrivacyMode,
  onToggleShortcutDialog,
  onToggleStartFromHighEnergy,
}: PlayerViewControlsProps) {
  return (
    <>
      {showStartFromHighEnergy ? (
        <label className={`control-toggle high-energy-toggle ${startFromHighEnergy ? "active" : ""}`} title="播放视频默认从高能片段开始">
          <input
            type="checkbox"
            checked={startFromHighEnergy}
            onChange={onToggleStartFromHighEnergy}
            aria-label="播放视频默认从高能时刻开始"
          />
          <Zap size={16} aria-hidden="true" />
          <span>高能开播</span>
        </label>
      ) : null}

      {castControl}
      {/* 标签编辑：影片工具菜单只剩这一项，提成图标按钮放进画面区，
          带数量角标——标签数是"这部片整理到哪一步"的唯一线索。 */}
      <button
        className={`icon-button tag-action ${videoTagCount ? "active" : ""}`}
        type="button"
        onClick={onOpenTagDialog}
        disabled={!hasCurrentVideo}
        title={videoTagCount ? `编辑标签 · ${videoTagCount} 个标签` : "编辑标签"}
        aria-label={videoTagCount ? `编辑标签，当前 ${videoTagCount} 个` : "编辑标签"}
      >
        <Tags size={20} />
        {videoTagCount ? <span className="tag-action-count" aria-hidden="true">{videoTagCount > 99 ? "99+" : videoTagCount}</span> : null}
      </button>
      <button className="icon-button view-control-secondary" type="button" onClick={onTogglePictureInPicture} disabled={!hasCurrentVideo || isCasting} title={describePictureInPictureButtonTitle(isCasting, isDocumentPictureInPicture, Boolean(document.pictureInPictureElement), normalizedVideoRotation)}>
        <PictureInPicture2 size={20} />
      </button>
      <button
        className={`icon-button rotate-toggle ${normalizedVideoRotation ? "active" : ""}`}
        type="button"
        onClick={onRotateVideo}
        disabled={!hasCurrentVideo || isCasting}
        title={`旋转视频${normalizedVideoRotation ? ` (${normalizedVideoRotation}deg)` : ""}`}
        aria-label={`旋转视频${normalizedVideoRotation ? `, 当前 ${normalizedVideoRotation} 度` : ""}`}
        aria-pressed={normalizedVideoRotation !== 0}
      >
        <RotateCw size={20} />
      </button>
      <button className="icon-button view-control-secondary view-control-tertiary" type="button" onClick={onToggleShortcutDialog} title="快捷键帮助">
        <Keyboard size={20} />
      </button>
      <button
        className={`icon-button privacy-toggle view-control-secondary ${isPrivacyMode ? "active" : ""}`}
        type="button"
        onClick={onTogglePrivacyMode}
        title="隐私模式 / 快速清屏 (P)"
        aria-pressed={isPrivacyMode}
      >
        <EyeOff size={20} />
      </button>
      <button
        className={`icon-button cinema-toggle view-control-secondary ${isCinemaMode ? "active" : ""}`}
        type="button"
        onClick={onToggleCinemaMode}
        disabled={!hasCurrentVideo}
        title="影院模式"
        aria-pressed={isCinemaMode}
      >
        T
      </button>
      <button className="icon-button fullscreen-toggle" type="button" onClick={onToggleFullscreen} disabled={!hasCurrentVideo} title="全屏" aria-label="全屏播放">
        <Maximize size={20} />
      </button>
    </>
  );
}
