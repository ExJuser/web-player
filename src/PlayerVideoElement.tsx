import type { CSSProperties, Ref, SyntheticEvent } from "react";

import type { SubtitleItem, SubtitleStylePreferences } from "./playerTypes";

type PlayerVideoElementProps = {
  currentVideoSourceAspectRatio: number;
  /**
   * 画面正被定制画中画小窗拿着。
   *
   * 这种情况下**不渲染** `<video>`：它已经被搬进小窗自己的 document，主窗口这边
   * 只留一个同尺寸空位（`.pip-video-host`）。React 的元素是"卸载"而不是"移动"，
   * 所以 `videoRef` 会被置空——小窗关闭前主窗口要读画面，得走 App 的
   * `activeVideoElement()`（它同时认 `videoRef` 与搬走的那块画面）。
   */
  isDocumentPictureInPicture: boolean;
  isVideoSideways: boolean;
  normalizedVideoRotation: number;
  selectedSubtitle: SubtitleItem | null;
  subtitleStyle: SubtitleStylePreferences;
  videoRef: Ref<HTMLVideoElement>;
  onClick: () => void;
  onDurationChange: (event: SyntheticEvent<HTMLVideoElement>) => void;
  onEnded: () => void;
  /** 画面元素自己报错（解码失败 / 读不到数据）：不挂这个回调时用户只会看到黑屏。 */
  onError: (event: SyntheticEvent<HTMLVideoElement>) => void;
  onPause: () => void;
  onPlay: () => void;
  onTimeUpdate: () => void;
};

export function PlayerVideoElement({
  currentVideoSourceAspectRatio,
  isDocumentPictureInPicture,
  isVideoSideways,
  normalizedVideoRotation,
  selectedSubtitle,
  subtitleStyle,
  videoRef,
  onClick,
  onDurationChange,
  onEnded,
  onError,
  onPause,
  onPlay,
  onTimeUpdate,
}: PlayerVideoElementProps) {
  if (isDocumentPictureInPicture) {
    // 空位只是为了不让播放器画面区塌掉；画面本身在小窗里，这里由提示卡接管。
    return <div className="pip-video-host" aria-hidden="true" />;
  }

  return (
    <video
      {...({ "x-webkit-airplay": "allow" } as Record<string, string>)}
      ref={videoRef}
      className={`video-element subtitle-size-${subtitleStyle.fontSize} subtitle-font-${subtitleStyle.fontFamily} subtitle-weight-${subtitleStyle.fontWeight} ${normalizedVideoRotation ? "manual-rotated" : ""} ${isVideoSideways ? "sideways" : ""}`}
      style={
        normalizedVideoRotation
          ? ({
              "--landscape-source-aspect-ratio": currentVideoSourceAspectRatio,
              "--video-rotation": `${normalizedVideoRotation}deg`,
            } as CSSProperties)
          : undefined
      }
      onClick={onClick}
      onPlay={onPlay}
      onPause={onPause}
      onTimeUpdate={onTimeUpdate}
      onDurationChange={onDurationChange}
      onEnded={onEnded}
      onError={onError}
      playsInline
    >
      {selectedSubtitle ? (
        <track
          key={`${selectedSubtitle.id}-${subtitleStyle.fontSize}-${subtitleStyle.fontFamily}-${subtitleStyle.fontWeight}`}
          src={selectedSubtitle.url}
          kind="subtitles"
          label={selectedSubtitle.name}
          default
        />
      ) : null}
    </video>
  );
}
