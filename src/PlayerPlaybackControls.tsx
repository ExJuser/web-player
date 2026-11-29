import { Pause, Play, SkipBack, SkipForward } from "lucide-react";

import { PlayerVolumePopover } from "./PlayerVolumePopover";

type PlayerPlaybackControlsProps = {
  canPlayNext: boolean;
  canPlayPrevious: boolean;
  canChangeVolume: boolean;
  hasCurrentVideo: boolean;
  isMuted: boolean;
  isPlaying: boolean;
  volume: number;
  onChangeVolume: (volume: number) => void;
  onPlayNext: () => void;
  onPlayPrevious: () => void;
  onToggleMute: () => void;
  onTogglePlay: () => void;
};

/**
 * 播放分区的三个传动键（上集 / 播放暂停 / 下集）与音量。
 * 倍速属于"播放设置"，跟着齿轮和字幕一起放在设置区，不占传动键的横向空间。
 *
 * 音量在底栏只剩一个喇叭：滑轨搬进竖向上浮面板（见 PlayerVolumePopover），
 * 原来那条常驻横向滑轨连同它的自绘轨道一起退场——底栏这一格终于只占一个图标宽。
 */
export function PlayerPlaybackControls({
  canPlayNext,
  canPlayPrevious,
  canChangeVolume,
  hasCurrentVideo,
  isMuted,
  isPlaying,
  volume,
  onChangeVolume,
  onPlayNext,
  onPlayPrevious,
  onToggleMute,
  onTogglePlay,
}: PlayerPlaybackControlsProps) {
  return (
    <>
      <button className="icon-button skip-action" type="button" onClick={onPlayPrevious} disabled={!canPlayPrevious} title="上一集" aria-label="上一集">
        <SkipBack size={20} />
      </button>
      <button className="icon-button play-toggle" type="button" onClick={onTogglePlay} disabled={!hasCurrentVideo} title="播放/暂停" aria-label="播放/暂停">
        {isPlaying ? <Pause size={20} /> : <Play size={20} />}
      </button>
      <button className="icon-button skip-action" type="button" onClick={onPlayNext} disabled={!canPlayNext} title="下一集" aria-label="下一集">
        <SkipForward size={20} />
      </button>

      <PlayerVolumePopover
        canChangeVolume={canChangeVolume}
        hasCurrentVideo={hasCurrentVideo}
        isMuted={isMuted}
        volume={volume}
        onChangeVolume={onChangeVolume}
        onToggleMute={onToggleMute}
      />
    </>
  );
}
