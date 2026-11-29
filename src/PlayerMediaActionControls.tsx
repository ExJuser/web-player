import { Subtitles } from "lucide-react";

import { ControlSelect } from "./ControlSelect";

type PlayerMediaActionControlsProps = {
  hasCurrentVideo: boolean;
  selectedSubtitleId: string;
  subtitleControlOptions: Array<{ value: string; label: string }>;
  onChangeSubtitle: (subtitleId: string) => void;
};

/**
 * 影片信息区只剩字幕选择：站点评分与影片工具芯片已从底栏移除
 * （评分随影片资料在侧栏/详情看，标签编辑并入右侧画面区，备注走命令面板 player.comment）。
 */
export function PlayerMediaActionControls({
  hasCurrentVideo,
  selectedSubtitleId,
  subtitleControlOptions,
  onChangeSubtitle,
}: PlayerMediaActionControlsProps) {
  return (
    <ControlSelect
      label={<Subtitles size={18} aria-hidden="true" />}
      ariaLabel="字幕"
      value={selectedSubtitleId}
      options={subtitleControlOptions}
      onChange={onChangeSubtitle}
      className="subtitle-control"
      disabled={!hasCurrentVideo}
    />
  );
}
