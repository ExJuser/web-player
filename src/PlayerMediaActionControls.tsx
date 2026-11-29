import { MessageSquare, Star, Subtitles, Tags, Wrench } from "lucide-react";
import { useRef } from "react";

import { ControlSelect } from "./ControlSelect";
import { formatVideoScore } from "./videoScore";

type PlayerMediaActionControlsProps = {
  currentVideoScore: number | null | undefined;
  hasCurrentVideo: boolean;
  hasSelectedSubtitle: boolean;
  isAiPanelOpen: boolean;
  selectedSubtitleId: string;
  subtitleControlOptions: Array<{ value: string; label: string }>;
  videoTagCount: number;
  onChangeSubtitle: (subtitleId: string) => void;
  onOpenAiPanel: () => void;
  onOpenCommentDialog: () => void;
  onOpenTagDialog: () => void;
};

export function PlayerMediaActionControls({
  currentVideoScore,
  hasCurrentVideo,
  hasSelectedSubtitle,
  isAiPanelOpen,
  selectedSubtitleId,
  subtitleControlOptions,
  videoTagCount,
  onChangeSubtitle,
  onOpenAiPanel,
  onOpenCommentDialog,
  onOpenTagDialog,
}: PlayerMediaActionControlsProps) {
  const toolMenuRef = useRef<HTMLDetailsElement>(null);
  const hasRating = typeof currentVideoScore === "number";
  const runToolAction = (action: () => void) => {
    toolMenuRef.current?.removeAttribute("open");
    action();
  };

  return (
    <>
      <ControlSelect
        label={<Subtitles size={18} aria-hidden="true" />}
        ariaLabel="字幕"
        value={selectedSubtitleId}
        options={subtitleControlOptions}
        onChange={onChangeSubtitle}
        className="subtitle-control"
        disabled={!hasCurrentVideo}
      />

      {/* AI 与影片工具、评分曾经按媒体模式二选一渲染；模式移除后统一展示，
          否则「AI 字幕问答 / 无剧透回顾」会失去播放器里唯一的入口。 */}
      <button
        className={`icon-button ${isAiPanelOpen ? "active" : ""}`}
        type="button"
        onClick={onOpenAiPanel}
        disabled={!hasSelectedSubtitle}
        title={hasSelectedSubtitle ? "字幕总结和问答" : "请先选择字幕"}
      >
        AI
      </button>
      {/* 评分只读展示（Amane 刮削写入的站点评分）；点这个按钮打开的是备注弹窗。 */}
      <button
        className={`player-rating-action ${hasRating ? "active" : ""}`}
        type="button"
        onClick={onOpenCommentDialog}
        disabled={!hasCurrentVideo}
        title={hasRating ? `站点评分 ${formatVideoScore(currentVideoScore)} / 10 · 编辑备注` : "编辑影片备注"}
      >
        {hasRating
          ? <Star size={16} fill="currentColor" aria-hidden="true" />
          : <MessageSquare size={16} aria-hidden="true" />}
        <span>{hasRating ? `站点评分 ${formatVideoScore(currentVideoScore)}` : "备注"}</span>
      </button>
      <details className="player-tool-menu" data-dismiss-on-outside ref={toolMenuRef}>
        <summary aria-label="打开影片工具">
          <Wrench size={16} aria-hidden="true" />
          <span>影片工具</span>
        </summary>
        <div className="player-tool-menu-popover" role="group" aria-label="影片工具">
          <button
            className={videoTagCount ? "active" : ""}
            type="button"
            onClick={() => runToolAction(onOpenTagDialog)}
            disabled={!hasCurrentVideo}
          >
            <Tags size={17} aria-hidden="true" />
            <span><strong>管理标签</strong><small>{videoTagCount ? `${videoTagCount} 个标签` : "整理影片信息"}</small></span>
          </button>
        </div>
      </details>
    </>
  );
}
