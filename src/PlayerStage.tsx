import { Cast, FileWarning, PictureInPicture2 } from "lucide-react";
import { useMemo, type Ref, type SyntheticEvent } from "react";

import { AutoNextPromptCard } from "./AutoNextPromptCard";
import { PlayerDanmakuLayer } from "./PlayerDanmakuLayer";
import { PlayerFeedbackOverlays } from "./PlayerFeedbackOverlays";
import { PlayerStageNotice } from "./PlayerStageNotice";
import { PlayerStagePlaceholders } from "./PlayerStagePlaceholders";
import { PlayerVideoElement } from "./PlayerVideoElement";
import { describeCastNotice, describePictureInPictureNotice, type PlayerStageNoticeContent } from "./playerStageNotices";
import { describePictureInPictureModeLabel } from "./documentPipWindow";
import { RocketLaunchEffect } from "./RocketLaunchEffect";
import { TimelinePreviewTargets } from "./TimelinePreviewTargets";
import { getActiveDanmakuComments } from "./danmakuPresentationUtils";
import { usePlaybackSnapshot, type PlaybackRuntimeApi } from "./playbackRuntime";
import type { AutoNextPrompt, DanmakuComment, DanmakuPreferences, SubtitleItem, SubtitleStylePreferences } from "./playerTypes";
import type { PlayerOverlayFeedback } from "./usePlayerFeedbackController";

type DoubleClickFeedback = {
  side: "left" | "center" | "right";
  text: string;
};

type PlayerStageProps = {
  autoNextPrompt: AutoNextPrompt | null;
  castDeviceName: string;
  currentVideoName: string;
  currentVideoSourceAspectRatio: number;
  danmakuComments: DanmakuComment[];
  danmakuLaneCount: number;
  danmakuLaneLineHeight: number;
  danmakuLayerRef: Ref<HTMLDivElement>;
  danmakuPreferences: DanmakuPreferences;
  doubleClickFeedback: DoubleClickFeedback | null;
  hasCurrentVideo: boolean;
  isCasting: boolean;
  isDanmakuAvailable: boolean;
  /**
   * 画面正被定制画中画小窗拿着：提示卡按"定制小窗"口径写，并且要让 `<video>` 继续留在
   * React 树里（详见 `PlayerVideoElement` 里为什么不能换成占位节点）。
   */
  isDocumentPictureInPicture: boolean;
  isPictureInPicture: boolean;
  isPrivacyMode: boolean;
  isVideoSideways: boolean;
  launchEffectKey: number;
  message: string;
  normalizedVideoRotation: number;
  playerOverlayFeedback: PlayerOverlayFeedback | null;
  previewCanvasRef: Ref<HTMLCanvasElement>;
  previewVideoRef: Ref<HTMLVideoElement>;
  playbackRuntime: PlaybackRuntimeApi;
  selectedSubtitle: SubtitleItem | null;
  subtitleStyle: SubtitleStylePreferences;
  /** 文件格式浏览器播不了时的画面区提示；为 null 表示不显示（详见 `describeUnplayableMediaNotice`）。 */
  unplayableMediaNotice: PlayerStageNoticeContent | null;
  /** 画面元素真的报错时的提示（解码失败 / 读不到数据）；容器层面的 `unplayableMediaNotice` 优先。 */
  mediaErrorNotice: PlayerStageNoticeContent | null;
  videoRef: Ref<HTMLVideoElement>;
  formatDanmakuLaneTop: (lane: number, laneCount: number, displayArea: DanmakuPreferences["displayArea"]) => string;
  getDanmakuLane: (comment: DanmakuComment, laneCount: number) => number;
  onAutoNextCancel: () => void;
  onAutoNextConfirm: (videoId: string) => void;
  onDurationChange: (event: SyntheticEvent<HTMLVideoElement>) => void;
  onEnded: () => void;
  onExitPictureInPicture: () => void;
  onPause: () => void;
  onPlay: () => void;
  onTimeUpdate: () => void;
  onTogglePlay: () => void;
  /** 画面元素自己报错，交给 App 记状态并决定提示口径。 */
  onVideoError: (event: SyntheticEvent<HTMLVideoElement>) => void;
  /** 画面区提示卡上的"生成兼容 MP4"。 */
  onCreateCompatibleMedia: () => void;
};

export function PlayerStage({
  autoNextPrompt,
  castDeviceName,
  currentVideoName,
  currentVideoSourceAspectRatio,
  danmakuComments,
  danmakuLaneCount,
  danmakuLaneLineHeight,
  danmakuLayerRef,
  danmakuPreferences,
  doubleClickFeedback,
  hasCurrentVideo,
  isCasting,
  isDanmakuAvailable,
  isDocumentPictureInPicture,
  isPictureInPicture,
  isPrivacyMode,
  isVideoSideways,
  launchEffectKey,
  mediaErrorNotice,
  message,
  normalizedVideoRotation,
  playerOverlayFeedback,
  previewCanvasRef,
  previewVideoRef,
  playbackRuntime,
  selectedSubtitle,
  subtitleStyle,
  unplayableMediaNotice,
  videoRef,
  formatDanmakuLaneTop,
  getDanmakuLane,
  onAutoNextCancel,
  onAutoNextConfirm,
  onDurationChange,
  onEnded,
  onExitPictureInPicture,
  onPause,
  onPlay,
  onTimeUpdate,
  onTogglePlay,
  onVideoError,
  onCreateCompatibleMedia,
}: PlayerStageProps) {
  const { currentTime, isPlaying } = usePlaybackSnapshot(playbackRuntime);
  const activeDanmakuComments = useMemo(() => {
    if (!danmakuPreferences.enabled || !hasCurrentVideo || !danmakuComments.length || isPrivacyMode) return [];
    return getActiveDanmakuComments({
      comments: danmakuComments,
      currentTime,
      durationSeconds: danmakuPreferences.speed,
      displayLimit: Math.max(12, Math.round(90 * danmakuPreferences.density)),
    });
  }, [
    currentTime,
    danmakuComments,
    danmakuPreferences.density,
    danmakuPreferences.enabled,
    danmakuPreferences.speed,
    hasCurrentVideo,
    isPrivacyMode,
  ]);

  // 投屏与画中画是同一类"画面已经搬走"的状态：文案走同一套口径，只是图标与操作不同。
  const isDanmakuVisible = isDanmakuAvailable && danmakuPreferences.enabled && !isPrivacyMode;
  // 预判（容器不解封装）优先于实测报错，画面区永远只出现一张卡。
  const blockingMediaNotice = unplayableMediaNotice ?? mediaErrorNotice;
  const pictureInPictureNotice = isPictureInPicture && !isCasting
    ? describePictureInPictureNotice({
        videoName: currentVideoName,
        isPlaying,
        isDanmakuVisible,
        modeLabel: describePictureInPictureModeLabel(isDocumentPictureInPicture ? "document" : "native"),
      })
    : null;

  return (
    <>
      <div className={`player-viewport ${isCasting ? "casting" : ""} ${isPictureInPicture ? "pip-active" : ""}`}>
        {/* 画中画期间也要继续渲染这块画面：它已经在小窗的 document 里，此时若把它从 React
            树里摘掉，React 会对着一个不在本 document 的节点 removeChild（详见 PlayerVideoElement）。
            `currentVideo` 被清空时同样留着，等 hook 收掉小窗把画面还回来再卸载。 */}
        {hasCurrentVideo || isDocumentPictureInPicture ? (
          <PlayerVideoElement
            currentVideoSourceAspectRatio={currentVideoSourceAspectRatio}
            isVideoSideways={isVideoSideways}
            normalizedVideoRotation={normalizedVideoRotation}
            selectedSubtitle={selectedSubtitle}
            subtitleStyle={subtitleStyle}
            videoRef={videoRef}
            onClick={onTogglePlay}
            onPlay={onPlay}
            onPause={onPause}
            onTimeUpdate={onTimeUpdate}
            onDurationChange={onDurationChange}
            onEnded={onEnded}
            onError={onVideoError}
          />
        ) : null}

        {isCasting ? (
          <PlayerStageNotice
            variant="casting"
            icon={<Cast size={34} />}
            {...describeCastNotice({ deviceName: castDeviceName, videoName: currentVideoName })}
          />
        ) : null}

        {pictureInPictureNotice ? (
          <PlayerStageNotice
            variant="picture-in-picture"
            icon={<PictureInPicture2 size={34} />}
            {...pictureInPictureNotice}
            onAction={onExitPictureInPicture}
          />
        ) : null}

        {/* 画面看不见的原因与补救操作都放画面中央，只显示一张卡：
            "容器根本不解封装"是服务端 ffprobe 的预判，比"刚才播放报错了"更准确，优先它；
            没有任何预判、浏览器又真的解不开时才退到实测报错那条。 */}
        {blockingMediaNotice && !isCasting && !isPictureInPicture && !isPrivacyMode ? (
          <PlayerStageNotice
            variant="unplayable"
            icon={<FileWarning size={34} />}
            {...blockingMediaNotice}
            onAction={blockingMediaNotice.actionLabel ? onCreateCompatibleMedia : undefined}
          />
        ) : null}

        <PlayerStagePlaceholders isPrivacyMode={isPrivacyMode} message={message} showEmptyState={!hasCurrentVideo} />

        {isDanmakuAvailable && !isCasting && !isPictureInPicture ? (
          <PlayerDanmakuLayer
            comments={activeDanmakuComments}
            currentTime={currentTime}
            danmakuLaneCount={danmakuLaneCount}
            danmakuLaneLineHeight={danmakuLaneLineHeight}
            danmakuLayerRef={danmakuLayerRef}
            isPlaying={isPlaying}
            preferences={danmakuPreferences}
            getDanmakuLane={getDanmakuLane}
            formatDanmakuLaneTop={formatDanmakuLaneTop}
          />
        ) : null}

        {launchEffectKey ? <RocketLaunchEffect effectKey={launchEffectKey} /> : null}

        {hasCurrentVideo ? <TimelinePreviewTargets previewCanvasRef={previewCanvasRef} previewVideoRef={previewVideoRef} /> : null}
      </div>

      <PlayerFeedbackOverlays doubleClickFeedback={doubleClickFeedback} playerOverlayFeedback={playerOverlayFeedback} />

      {autoNextPrompt ? (
        <AutoNextPromptCard prompt={autoNextPrompt} onCancel={onAutoNextCancel} onConfirm={onAutoNextConfirm} />
      ) : null}
    </>
  );
}
