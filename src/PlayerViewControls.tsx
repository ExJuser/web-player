import { Maximize, PictureInPicture2, Tags } from "lucide-react";
import type { ReactNode } from "react";

type PlayerViewControlsProps = {
  hasCurrentVideo: boolean;
  castControl: ReactNode;
  isCasting: boolean;
  /** 画面是否正在定制画中画小窗里（见下面的提示文案说明）。 */
  isDocumentPictureInPicture: boolean;
  normalizedVideoRotation: number;
  /** 播放与画面设置（齿轮）。放画面区是因为它跟"画面怎么放"贴得最近，也和全屏同一侧手边。 */
  settingsControl: ReactNode;
  videoTagCount: number;
  onOpenTagDialog: () => void;
  onToggleFullscreen: () => void;
  onTogglePictureInPicture: () => void;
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
 * 画面区从左到右：投屏｜标签·画中画·播放与画面｜全屏，用发丝刻度线分组。
 * 影院模式、隐私模式、画面旋转这些低频项全部收进播放与画面面板的「画面」分区，
 * 底栏不再出现一排认不出来的无字图标。
 */
export function PlayerViewControls({
  hasCurrentVideo,
  castControl,
  isCasting,
  isDocumentPictureInPicture,
  normalizedVideoRotation,
  settingsControl,
  videoTagCount,
  onOpenTagDialog,
  onToggleFullscreen,
  onTogglePictureInPicture,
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
      <button className="icon-button view-control-secondary pip-action" type="button" onClick={onTogglePictureInPicture} disabled={!hasCurrentVideo || isCasting} title={describePictureInPictureButtonTitle(isCasting, isDocumentPictureInPicture, Boolean(document.pictureInPictureElement), normalizedVideoRotation)}>
        <PictureInPicture2 size={20} />
      </button>
      {settingsControl}
      <span className="control-primary-view-divider" aria-hidden="true" />
      <button className="icon-button fullscreen-toggle" type="button" onClick={onToggleFullscreen} disabled={!hasCurrentVideo} title="全屏" aria-label="全屏播放">
        <Maximize size={20} />
      </button>
    </>
  );
}
