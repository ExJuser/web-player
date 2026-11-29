import { Maximize, PictureInPicture2, Tags } from "lucide-react";
import type { ReactNode } from "react";

import { PlayerViewMenu } from "./PlayerViewMenu";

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

/**
 * 画面区只放四个高频动作 + 一个「更多」，用发丝分隔线分组：
 * 投屏｜标签·画中画·更多｜全屏。旋转、影院、隐私、快捷键、高能开播都收进更多菜单，
 * 那里每项都有中文标签——底栏不再是一排认不出来的图标。
 */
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
      {castControl}
      {castControl ? <span className="control-primary-view-divider" aria-hidden="true" /> : null}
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
      <PlayerViewMenu
        hasCurrentVideo={hasCurrentVideo}
        isCinemaMode={isCinemaMode}
        isCasting={isCasting}
        isPrivacyMode={isPrivacyMode}
        normalizedVideoRotation={normalizedVideoRotation}
        showStartFromHighEnergy={showStartFromHighEnergy}
        startFromHighEnergy={startFromHighEnergy}
        onRotateVideo={onRotateVideo}
        onToggleCinemaMode={onToggleCinemaMode}
        onTogglePrivacyMode={onTogglePrivacyMode}
        onToggleShortcutDialog={onToggleShortcutDialog}
        onToggleStartFromHighEnergy={onToggleStartFromHighEnergy}
      />
      <span className="control-primary-view-divider" aria-hidden="true" />
      <button className="icon-button fullscreen-toggle" type="button" onClick={onToggleFullscreen} disabled={!hasCurrentVideo} title="全屏" aria-label="全屏播放">
        <Maximize size={20} />
      </button>
    </>
  );
}
