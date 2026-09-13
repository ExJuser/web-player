import type { CSSProperties, FocusEventHandler, MouseEventHandler, PointerEventHandler, ReactNode, Ref } from "react";

import { PlayerMediaActionControls } from "./PlayerMediaActionControls";
import { PlayerOptionControls } from "./PlayerOptionControls";
import { PlayerPlaybackControls } from "./PlayerPlaybackControls";
import { PlayerTimelineControls } from "./PlayerTimelineControls";
import type { TimelineHeatStrip, TimelineMarker } from "./timelineMarkers";
import { PlayerViewControls } from "./PlayerViewControls";
import { SpecialStatsControl } from "./SpecialStatsControl";
import { usePlaybackSnapshot, type PlaybackRuntimeApi } from "./playbackRuntime";
import { createPlaybackHistoryGradient } from "./playbackHistory";
import type { HomeMediaMode } from "./playerUiState";
import type { PlaybackHistory, PlaybackMode, SubtitleStylePreferences, VideoEditSegment, VideoHighlightSegment } from "./playerTypes";

type PlaybackSourceChoice = "compatible" | "original";

type TimelinePreviewState = {
  time: number;
  left: number;
  isVisible: boolean;
  isDragging: boolean;
  imageUrl: string;
  isLoadingFrame: boolean;
};

type SpecialVideoStats = {
  emissionCount: number;
  lastEmissionLabel: string;
  playCount: number;
  playIntensity: number | null;
};

type PlayerControlBarProps = {
  canPlayNext: boolean;
  canPlayPrevious: boolean;
  canRecordEmission: boolean;
  canChangePlaybackRate: boolean;
  canChangeVolume: boolean;
  canUseEmbeddedSubtitles: boolean;
  canRestoreWithLada: boolean;
  canGenerateMontage: boolean;
  isHighlightAnalysisLoading: boolean;
  canAnalyzeHighlights: boolean;
  controlBarRef: Ref<HTMLDivElement>;
  castControl: ReactNode;
  currentVideoHasCompatibleMedia: boolean;
  compatibleMediaAction: { visible: boolean; disabled: boolean; canCreate: boolean; label: string };
  isCompatibleMediaBusy: boolean;
  isCompatibleMediaRepair: boolean;
  currentVideoHighlights: VideoHighlightSegment[];
  currentVideoHistory?: PlaybackHistory;
  currentVideoEditSegments: VideoEditSegment[];
  currentVideoRating: number | null | undefined;
  currentVideoSpecialStats: SpecialVideoStats;
  currentVideoSourceChoice: PlaybackSourceChoice;
  currentVideoTagsCount: number;
  danmakuEnabled: boolean;
  effectivePlaybackRate: number;
  hasCurrentVideo: boolean;
  hasSelectedSubtitle: boolean;
  holdPlaybackRate: number;
  holdRateOptions: Array<{ value: number; label: string }>;
  homeMediaMode: HomeMediaMode;
  isAiPanelOpen: boolean;
  isCinemaMode: boolean;
  isCasting: boolean;
  isDeletingCompatibleMedia: boolean;
  isEmbeddedSubtitleLoading: boolean;
  isEditSegmentMarkDisabled: boolean;
  isEditSegmentMarkPending: boolean;
  editSegmentPendingStartTime: number | null;
  isHighEnergyMarkDisabled: boolean;
  isHighEnergyMarkPending: boolean;
  highEnergyPendingStartTime: number | null;
  isMuted: boolean;
  /** 画面是否正在定制画中画小窗里；它不影响原生 `document.pictureInPictureElement`。 */
  isDocumentPictureInPicture: boolean;
  isPrivacyMode: boolean;
  isSeriesMode: boolean;
  ladaDisabledReason: string;
  normalizedVideoRotation: number;
  montageDisabledReason: string;
  playbackMode: PlaybackMode;
  playbackModeOptions: Array<{ value: PlaybackMode; label: string }>;
  playbackRateOptions: Array<{ value: number; label: string }>;
  playbackRuntime: PlaybackRuntimeApi;
  seekStep: number;
  seekStepOptions: Array<{ value: number; label: string }>;
  selectedSubtitleId: string;
  showPlaybackMode: boolean;
  startFromHighEnergy: boolean;
  subtitleControlOptions: Array<{ value: string; label: string }>;
  subtitleStyle: SubtitleStylePreferences;
  timelinePreview: TimelinePreviewState;
  timelineRef: Ref<HTMLInputElement>;
  volume: number;
  formatTime: (time: number) => string;
  onChangeHoldPlaybackRate: (rate: number) => void;
  onChangePlaybackMode: (mode: PlaybackMode) => void;
  onChangePlaybackRate: (rate: number) => void;
  onChangeSeekStep: (step: number) => void;
  onChangeSourceChoice: (choice: PlaybackSourceChoice) => void;
  onChangeSubtitle: (subtitleId: string) => void;
  onChangeSubtitleStyle: (style: SubtitleStylePreferences) => void;
  onChangeVolume: (volume: number) => void;
  onDeleteCompatibleMedia: () => void;
  onCreateCompatibleMedia: () => void;
  onEditHighlight: (highlight: VideoHighlightSegment) => void;
  onHideTimelinePreview: () => void;
  onGenerateMontage: () => void;
  onAnalyzeHighlights: () => void;
  onKeepControlsVisible: () => void;
  onMarkHighEnergySegment: () => void;
  onMarkEditSegment: () => void;
  onOpenAiPanel: () => void;
  onOpenDanmakuDialog: () => void;
  onOpenRatingDialog: () => void;
  onOpenLadaRestoration: () => void;
  onOpenTagDialog: () => void;
  onPlayNext: () => void;
  onPlayPrevious: () => void;
  onProbeEmbeddedSubtitles: () => void;
  onRecordEmission: () => void;
  onRemoveHighlight: (highlightId: string) => void;
  onRemoveEditSegment: (segmentId: string) => void;
  onReturnFocusToPlayer: () => void;
  onRotateVideo: () => void;
  onScheduleControlsHide: () => void;
  onSeek: (time: number) => void;
  onStopTimelineDragPreview: () => void;
  onToggleCinemaMode: () => void;
  onToggleFullscreen: () => void;
  onToggleMute: () => void;
  onToggleMultiView: () => void;
  onTogglePictureInPicture: () => void;
  onTogglePlay: () => void;
  onTogglePrivacyMode: () => void;
  onToggleShortcutDialog: () => void;
  onToggleStartFromHighEnergy: () => void;
  onUpdateTimelinePreview: (clientX: number, isDragging: boolean) => void;
  onUpdateTimelinePreviewFromTime: (time: number, isDragging: boolean) => void;
  /** 时间轴工作台：AI 摘要锚点（时间由字幕推断） */
  aiAnchorMarkers: TimelineMarker[];
  /** 时间轴工作台：弹幕热区（固定桶数降采样） */
  danmakuHeatStrip: TimelineHeatStrip;
  danmakuHeatGradient: string;
  onAdjustHighlightRange: (highlightId: string, range: { start: number; end: number }) => void;
  onAdjustEditSegmentRange: (segmentId: string, range: { start: number; end: number }) => void;
};

export function PlayerControlBar({
  canPlayNext,
  canPlayPrevious,
  canRecordEmission,
  canChangePlaybackRate,
  canChangeVolume,
  canUseEmbeddedSubtitles,
  canRestoreWithLada,
  canGenerateMontage,
  controlBarRef,
  castControl,
  currentVideoHasCompatibleMedia,
  compatibleMediaAction,
  isCompatibleMediaBusy,
  isCompatibleMediaRepair,
  currentVideoHighlights,
  currentVideoHistory,
  currentVideoEditSegments,
  currentVideoRating,
  currentVideoSpecialStats,
  currentVideoSourceChoice,
  currentVideoTagsCount,
  danmakuEnabled,
  effectivePlaybackRate,
  hasCurrentVideo,
  hasSelectedSubtitle,
  holdPlaybackRate,
  holdRateOptions,
  homeMediaMode,
  isAiPanelOpen,
  isCinemaMode,
  isCasting,
  isDeletingCompatibleMedia,
  isEmbeddedSubtitleLoading,
  isHighlightAnalysisLoading,
  canAnalyzeHighlights,
  isEditSegmentMarkDisabled,
  isEditSegmentMarkPending,
  editSegmentPendingStartTime,
  isHighEnergyMarkDisabled,
  isHighEnergyMarkPending,
  highEnergyPendingStartTime,
  isMuted,
  isDocumentPictureInPicture,
  isPrivacyMode,
  isSeriesMode,
  ladaDisabledReason,
  normalizedVideoRotation,
  montageDisabledReason,
  playbackMode,
  playbackModeOptions,
  playbackRateOptions,
  playbackRuntime,
  seekStep,
  seekStepOptions,
  selectedSubtitleId,
  showPlaybackMode,
  startFromHighEnergy,
  subtitleControlOptions,
  subtitleStyle,
  timelinePreview,
  timelineRef,
  volume,
  formatTime,
  onChangeHoldPlaybackRate,
  onChangePlaybackMode,
  onChangePlaybackRate,
  onChangeSeekStep,
  onChangeSourceChoice,
  onChangeSubtitle,
  onChangeSubtitleStyle,
  onChangeVolume,
  onDeleteCompatibleMedia,
  onCreateCompatibleMedia,
  onEditHighlight,
  onHideTimelinePreview,
  onGenerateMontage,
  onAnalyzeHighlights,
  onKeepControlsVisible,
  onMarkHighEnergySegment,
  onMarkEditSegment,
  onOpenAiPanel,
  onOpenDanmakuDialog,
  onOpenRatingDialog,
  onOpenLadaRestoration,
  onOpenTagDialog,
  onPlayNext,
  onPlayPrevious,
  onProbeEmbeddedSubtitles,
  onRecordEmission,
  onRemoveHighlight,
  onRemoveEditSegment,
  onReturnFocusToPlayer,
  onRotateVideo,
  onScheduleControlsHide,
  onSeek,
  onStopTimelineDragPreview,
  onToggleCinemaMode,
  onToggleFullscreen,
  onToggleMute,
  onToggleMultiView,
  onTogglePictureInPicture,
  onTogglePlay,
  onTogglePrivacyMode,
  onToggleShortcutDialog,
  onToggleStartFromHighEnergy,
  onUpdateTimelinePreview,
  onUpdateTimelinePreviewFromTime,
  aiAnchorMarkers,
  danmakuHeatStrip,
  danmakuHeatGradient,
  onAdjustHighlightRange,
  onAdjustEditSegmentRange,
}: PlayerControlBarProps) {
  const { currentTime, duration, isPlaying } = usePlaybackSnapshot(playbackRuntime);
  const progressPercent = duration ? Math.min(100, (currentTime / duration) * 100) : 0;
  const visibleHistory = isPrivacyMode ? undefined : currentVideoHistory;
  const historyGradient = createPlaybackHistoryGradient(visibleHistory, duration);
  const handleMouseMove: MouseEventHandler<HTMLDivElement> = (event) => {
    event.stopPropagation();
    onKeepControlsVisible();
  };
  const handleFocus: FocusEventHandler<HTMLDivElement> = () => onKeepControlsVisible();
  const handleMouseLeave: MouseEventHandler<HTMLDivElement> = (event) => {
    if (event.currentTarget.querySelector('details[open], [aria-expanded="true"]')) {
      onKeepControlsVisible();
      return;
    }
    onScheduleControlsHide();
  };
  const handlePointerUp: PointerEventHandler<HTMLDivElement> = (event) => {
    if (event.pointerType !== "mouse") onScheduleControlsHide();
  };

  return (
    <div
      ref={controlBarRef}
      className="control-bar"
      onFocus={handleFocus}
      onMouseEnter={onKeepControlsVisible}
      onMouseLeave={handleMouseLeave}
      onMouseMove={handleMouseMove}
      onPointerDown={onKeepControlsVisible}
      onPointerUp={handlePointerUp}
    >
      <div
        className="control-progress-rail"
        aria-hidden="true"
        style={{ "--history-gradient": historyGradient } as CSSProperties}
      >
        <span style={{ width: `${progressPercent}%` }} />
      </div>
      <PlayerTimelineControls
        currentTime={currentTime}
        duration={duration}
        formatTime={formatTime}
        hasCurrentVideo={hasCurrentVideo}
        highlights={currentVideoHighlights}
        history={visibleHistory}
        editSegments={currentVideoEditSegments}
        editSegmentPendingStartTime={editSegmentPendingStartTime}
        isEditSegmentMarkDisabled={isEditSegmentMarkDisabled || !duration}
        isEditSegmentMarkPending={isEditSegmentMarkPending}
        isPrivacyMode={isPrivacyMode}
        isHighEnergyMarkDisabled={isHighEnergyMarkDisabled || !duration}
        isHighEnergyMarkPending={isHighEnergyMarkPending}
        highEnergyPendingStartTime={highEnergyPendingStartTime}
        showEditSegmentControls={homeMediaMode === "special"}
        progressPercent={progressPercent}
        timelinePreview={timelinePreview}
        timelineRef={timelineRef}
        aiAnchorMarkers={aiAnchorMarkers}
        danmakuHeatStrip={danmakuHeatStrip}
        danmakuHeatGradient={danmakuHeatGradient}
        onHideTimelinePreview={onHideTimelinePreview}
        onMarkEditSegment={onMarkEditSegment}
        onMarkHighEnergySegment={onMarkHighEnergySegment}
        onEditHighlight={onEditHighlight}
        onRemoveHighlight={onRemoveHighlight}
        onRemoveEditSegment={onRemoveEditSegment}
        onReturnFocusToPlayer={onReturnFocusToPlayer}
        onSeek={onSeek}
        onStopTimelineDragPreview={onStopTimelineDragPreview}
        onUpdateTimelinePreview={onUpdateTimelinePreview}
        onUpdateTimelinePreviewFromTime={onUpdateTimelinePreviewFromTime}
        onAdjustHighlightRange={onAdjustHighlightRange}
        onAdjustEditSegmentRange={onAdjustEditSegmentRange}
      />

      <div className="control-row">
        <div className="control-primary-playback">
          <PlayerPlaybackControls
            canPlayNext={canPlayNext}
            canPlayPrevious={canPlayPrevious}
            canChangePlaybackRate={canChangePlaybackRate}
            canChangeVolume={canChangeVolume}
            hasCurrentVideo={hasCurrentVideo}
            isMuted={isMuted}
            isPlaying={isPlaying}
            playbackRate={effectivePlaybackRate}
            playbackRateOptions={playbackRateOptions}
            volume={volume}
            onChangePlaybackRate={onChangePlaybackRate}
            onChangeVolume={onChangeVolume}
            onPlayNext={onPlayNext}
            onPlayPrevious={onPlayPrevious}
            onToggleMute={onToggleMute}
            onTogglePlay={onTogglePlay}
          />
        </div>

        <div className="control-secondary-strip">
          <PlayerOptionControls
            hasCompatibleMedia={currentVideoHasCompatibleMedia}
            compatibleMediaAction={compatibleMediaAction}
            isCompatibleMediaBusy={isCompatibleMediaBusy}
            isCompatibleMediaRepair={isCompatibleMediaRepair}
            hasCurrentVideo={hasCurrentVideo}
            holdPlaybackRate={holdPlaybackRate}
            holdRateOptions={holdRateOptions}
            isDeletingCompatibleMedia={isDeletingCompatibleMedia}
            playbackMode={playbackMode}
            playbackModeOptions={playbackModeOptions}
            seekStep={seekStep}
            seekStepOptions={seekStepOptions}
            showPlaybackMode={showPlaybackMode}
            sourceChoice={currentVideoSourceChoice}
            subtitleStyle={subtitleStyle}
            onChangeHoldPlaybackRate={onChangeHoldPlaybackRate}
            onChangePlaybackMode={onChangePlaybackMode}
            onChangeSeekStep={onChangeSeekStep}
            onChangeSourceChoice={onChangeSourceChoice}
            onChangeSubtitleStyle={onChangeSubtitleStyle}
            onDeleteCompatibleMedia={onDeleteCompatibleMedia}
            onCreateCompatibleMedia={onCreateCompatibleMedia}
          />

          <PlayerMediaActionControls
            canUseEmbeddedSubtitles={canUseEmbeddedSubtitles}
            canRestoreWithLada={canRestoreWithLada}
            currentVideoRating={currentVideoRating}
            hasCurrentVideo={hasCurrentVideo}
            hasSelectedSubtitle={hasSelectedSubtitle}
            homeMediaMode={homeMediaMode}
            isAiPanelOpen={isAiPanelOpen}
            isDanmakuActive={danmakuEnabled}
            isEmbeddedSubtitleLoading={isEmbeddedSubtitleLoading}
            canGenerateMontage={canGenerateMontage}
            isHighlightAnalysisLoading={isHighlightAnalysisLoading}
            canAnalyzeHighlights={canAnalyzeHighlights}
            isSeriesMode={isSeriesMode}
            ladaDisabledReason={ladaDisabledReason}
            montageDisabledReason={montageDisabledReason}
            selectedSubtitleId={selectedSubtitleId}
            subtitleControlOptions={subtitleControlOptions}
            videoTagCount={currentVideoTagsCount}
            onChangeSubtitle={onChangeSubtitle}
            onGenerateMontage={onGenerateMontage}
            onAnalyzeHighlights={onAnalyzeHighlights}
            onOpenAiPanel={onOpenAiPanel}
            onOpenDanmakuDialog={onOpenDanmakuDialog}
            onOpenRatingDialog={onOpenRatingDialog}
            onOpenLadaRestoration={onOpenLadaRestoration}
            onOpenTagDialog={onOpenTagDialog}
            onProbeEmbeddedSubtitles={onProbeEmbeddedSubtitles}
          />
        </div>
        <span className="control-spacer" />

        <div className="control-primary-view">
          <PlayerViewControls
            castControl={castControl}
            hasCurrentVideo={hasCurrentVideo}
            isCinemaMode={isCinemaMode}
            isCasting={isCasting}
            isDocumentPictureInPicture={isDocumentPictureInPicture}
            isPrivacyMode={isPrivacyMode}
            normalizedVideoRotation={normalizedVideoRotation}
            showStartFromHighEnergy={homeMediaMode === "special"}
            startFromHighEnergy={startFromHighEnergy}
            onRotateVideo={onRotateVideo}
            onToggleCinemaMode={onToggleCinemaMode}
            onToggleFullscreen={onToggleFullscreen}
            onToggleMultiView={onToggleMultiView}
            onTogglePictureInPicture={onTogglePictureInPicture}
            onTogglePrivacyMode={onTogglePrivacyMode}
            onToggleShortcutDialog={onToggleShortcutDialog}
            onToggleStartFromHighEnergy={onToggleStartFromHighEnergy}
          />
        </div>

        {canRecordEmission ? (
          <SpecialStatsControl disabled={!hasCurrentVideo} stats={currentVideoSpecialStats} onRecordEmission={onRecordEmission} />
        ) : null}
      </div>
    </div>
  );
}
