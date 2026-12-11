import { useEffect, useRef, type CSSProperties, type Ref, type SyntheticEvent } from "react";

import type { SubtitleItem, SubtitleStylePreferences } from "./playerTypes";
import { isSubtitleTrackReady } from "./subtitleMedia";
import { extractActiveCueLines } from "./subtitleUtils";

type PlayerVideoElementProps = {
  currentVideoSourceAspectRatio: number;
  isVideoSideways: boolean;
  normalizedVideoRotation: number;
  selectedSubtitle: SubtitleItem | null;
  subtitleStyle: SubtitleStylePreferences;
  /** 画中画期间主窗口叠层不可见，切回浏览器原生 `<track>` 显示。 */
  useNativeSubtitleOverlay?: boolean;
  videoRef: Ref<HTMLVideoElement>;
  onActiveCueLinesChange?: (lines: string[]) => void;
  onClick: () => void;
  onDurationChange: (event: SyntheticEvent<HTMLVideoElement>) => void;
  onEnded: () => void;
  /** 画面元素自己报错（解码失败 / 读不到数据）：不挂这个回调时用户只会看到黑屏。 */
  onError: (event: SyntheticEvent<HTMLVideoElement>) => void;
  onPause: () => void;
  onPlay: () => void;
  onTimeUpdate: () => void;
};

/**
 * 播放器画面元素。
 *
 * 定制画中画小窗搬走的是**同一个** `<video>`（新建第二个元素会让服务端把媒体重新拉一遍），
 * 但这里必须照常渲染它，不能在画中画期间换成占位节点：React 卸载这个 fiber 时会对它
 * 记录的那个节点调 `removeChild`，而节点已经在小窗自己的 document 里，主窗口这边
 * `removeChild` 会抛 `NotFoundError`。React 19 把它记成提交阶段错误，没有错误边界就
 * 连整棵树一起卸载，紧接着 hook 的收尾把画面还给已经不存在的原容器，只能落到
 * `document.body`——用户看到的就是"点了画中画没弹出小窗，整页只剩一个影片画面"。
 *
 * 画面搬走期间它靠 `.player-viewport.pip-active .video-element` 的 visibility 规则兜底隐藏。
 */
export function PlayerVideoElement({
  currentVideoSourceAspectRatio,
  isVideoSideways,
  normalizedVideoRotation,
  selectedSubtitle,
  subtitleStyle,
  useNativeSubtitleOverlay = false,
  videoRef,
  onActiveCueLinesChange,
  onClick,
  onDurationChange,
  onEnded,
  onError,
  onPause,
  onPlay,
  onTimeUpdate,
}: PlayerVideoElementProps) {
  const trackRef = useRef<HTMLTrackElement | null>(null);
  const activeSubtitleTrack = selectedSubtitle && isSubtitleTrackReady(selectedSubtitle) ? selectedSubtitle : null;
  const preferredTrackMode: TextTrackMode = useNativeSubtitleOverlay ? "showing" : "hidden";

  useEffect(() => {
    const trackElement = trackRef.current;
    const track = trackElement?.track;
    if (!activeSubtitleTrack || !track) {
      onActiveCueLinesChange?.([]);
      return undefined;
    }
    const videoElement = trackElement.parentElement as HTMLVideoElement | null;
    if (videoElement?.textTracks) {
      for (let index = 0; index < videoElement.textTracks.length; index += 1) {
        const candidate = videoElement.textTracks[index];
        if (candidate !== track && candidate.mode !== "disabled") {
          candidate.mode = "disabled";
        }
      }
    }
    track.mode = preferredTrackMode;
    const syncActiveCues = () => {
      onActiveCueLinesChange?.(extractActiveCueLines(track.activeCues));
    };
    syncActiveCues();
    track.addEventListener("cuechange", syncActiveCues);
    return () => {
      track.removeEventListener("cuechange", syncActiveCues);
      onActiveCueLinesChange?.([]);
    };
  }, [activeSubtitleTrack?.id, activeSubtitleTrack?.url, onActiveCueLinesChange, preferredTrackMode]);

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
      {activeSubtitleTrack ? (
        <track
          ref={trackRef}
          key={`${activeSubtitleTrack.id}-${activeSubtitleTrack.url}`}
          src={activeSubtitleTrack.url}
          kind="subtitles"
          label={activeSubtitleTrack.name}
          default={useNativeSubtitleOverlay}
          onLoad={(event) => {
            const track = event.currentTarget.track;
            track.mode = preferredTrackMode;
            onActiveCueLinesChange?.(extractActiveCueLines(track.activeCues));
          }}
        />
      ) : null}
    </video>
  );
}
