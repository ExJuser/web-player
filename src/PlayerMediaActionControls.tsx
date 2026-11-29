import { ControlSelect } from "./ControlSelect";

type PlayerMediaActionControlsProps = {
  hasCurrentVideo: boolean;
  selectedSubtitleId: string;
  subtitleControlOptions: Array<{ value: string; label: string }>;
  onChangeSubtitle: (subtitleId: string) => void;
};

/**
 * 字幕图标自己画，不直接用 lucide 的 Subtitles。
 *
 * 底栏按钮悬停时按语义各自动一下（齿轮转、全屏撑开、画中画缩进去），字幕的表达是
 * "两行字上下错开"——lucide 那枚图标把两行字幕并成一条 path，切不开也就动不了。
 * 这里用同样的 18px/24 网格重画一遍：圆角外框 + 两行各两条线，行各带一个类名，
 * 悬停时由样式表把上排往上、下排往下各挪半像素。图标本身与 lucide 那枚视觉一致。
 */
function SubtitleGlyph() {
  return (
    <svg
      className="subtitle-glyph"
      width={18}
      height={18}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <rect x="3" y="5" width="18" height="14" rx="2.5" />
      <path className="subtitle-glyph-row subtitle-glyph-row-top" d="M7 10h4M13 10h4" />
      <path className="subtitle-glyph-row subtitle-glyph-row-bottom" d="M7 14.5h5M15 14.5h2" />
    </svg>
  );
}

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
      label={<SubtitleGlyph />}
      ariaLabel="字幕"
      value={selectedSubtitleId}
      options={subtitleControlOptions}
      onChange={onChangeSubtitle}
      className="subtitle-control"
      disabled={!hasCurrentVideo}
    />
  );
}
