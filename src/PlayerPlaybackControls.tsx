import type { CSSProperties } from "react";
import { Pause, Play, SkipBack, SkipForward, Volume2, VolumeX } from "lucide-react";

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
 * 音量滑轨的已填充比例用 `--volume-fill` 交给样式表：range 原生轨在暗底上
 * 分不出当前音量，自绘轨需要这个比例。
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
  const volumeFill = `${Math.round(Math.min(Math.max(volume, 0), 1) * 100)}%`;

  return (
    <>
      <button className="icon-button" type="button" onClick={onPlayPrevious} disabled={!canPlayPrevious} title="上一集" aria-label="上一集">
        <SkipBack size={20} />
      </button>
      <button className="icon-button play-toggle" type="button" onClick={onTogglePlay} disabled={!hasCurrentVideo} title="播放/暂停" aria-label="播放/暂停">
        {isPlaying ? <Pause size={20} /> : <Play size={20} />}
      </button>
      <button className="icon-button" type="button" onClick={onPlayNext} disabled={!canPlayNext} title="下一集" aria-label="下一集">
        <SkipForward size={20} />
      </button>

      <label className="volume-control">
        <button
          aria-label={isMuted ? "取消静音" : "静音"}
          className="volume-toggle"
          type="button"
          onClick={onToggleMute}
          disabled={!hasCurrentVideo || !canChangeVolume}
          title={isMuted ? "取消静音" : "静音"}
        >
          {isMuted || volume === 0 ? <VolumeX size={18} /> : <Volume2 size={18} />}
        </button>
        <input
          aria-label="音量"
          type="range"
          min={0}
          max={1}
          step={0.01}
          value={volume}
          onChange={(event) => onChangeVolume(Number(event.target.value))}
          disabled={!hasCurrentVideo || !canChangeVolume}
          style={{ "--volume-fill": volumeFill } as CSSProperties}
        />
      </label>
    </>
  );
}
