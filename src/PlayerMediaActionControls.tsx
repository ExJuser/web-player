import { Brain, Scissors, Sparkles, Star, Subtitles, Tags, Wrench } from "lucide-react";
import { useRef } from "react";

import { ControlSelect } from "./ControlSelect";
import type { HomeMediaMode } from "./playerUiState";
import type { HighlightBatchStatus } from "./recommendationFeedClient";

type PlayerMediaActionControlsProps = {
  canUseEmbeddedSubtitles: boolean;
  canRestoreWithLada: boolean;
  currentVideoRating: number | null | undefined;
  hasCurrentVideo: boolean;
  hasSelectedSubtitle: boolean;
  homeMediaMode: HomeMediaMode;
  isAiPanelOpen: boolean;
  isDanmakuActive: boolean;
  isEmbeddedSubtitleLoading: boolean;
  canGenerateMontage: boolean;
  isHighlightAnalysisLoading: boolean;
  canAnalyzeHighlights: boolean;
  canAnalyzeHighlightBatch: boolean;
  highlightBatchStatus: HighlightBatchStatus | null;
  isSeriesMode: boolean;
  ladaDisabledReason: string;
  montageDisabledReason: string;
  selectedSubtitleId: string;
  subtitleControlOptions: Array<{ value: string; label: string }>;
  videoTagCount: number;
  onChangeSubtitle: (subtitleId: string) => void;
  onGenerateMontage: () => void;
  onAnalyzeHighlights: () => void;
  onAnalyzeHighlightBatch: () => void;
  onOpenAiPanel: () => void;
  onOpenDanmakuDialog: () => void;
  onOpenRatingDialog: () => void;
  onOpenLadaRestoration: () => void;
  onOpenTagDialog: () => void;
  onProbeEmbeddedSubtitles: () => void;
};

export function PlayerMediaActionControls({
  canUseEmbeddedSubtitles,
  canRestoreWithLada,
  currentVideoRating,
  hasCurrentVideo,
  hasSelectedSubtitle,
  homeMediaMode,
  isAiPanelOpen,
  isDanmakuActive,
  isEmbeddedSubtitleLoading,
  canGenerateMontage,
  isHighlightAnalysisLoading,
  canAnalyzeHighlights,
  canAnalyzeHighlightBatch,
  highlightBatchStatus,
  isSeriesMode,
  ladaDisabledReason,
  montageDisabledReason,
  selectedSubtitleId,
  subtitleControlOptions,
  videoTagCount,
  onChangeSubtitle,
  onGenerateMontage,
  onAnalyzeHighlights,
  onAnalyzeHighlightBatch,
  onOpenAiPanel,
  onOpenDanmakuDialog,
  onOpenRatingDialog,
  onOpenLadaRestoration,
  onOpenTagDialog,
  onProbeEmbeddedSubtitles,
}: PlayerMediaActionControlsProps) {
  const toolMenuRef = useRef<HTMLDetailsElement>(null);
  const hasRating = typeof currentVideoRating === "number";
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

      {homeMediaMode !== "special" ? (
        <>
          <button
            className="icon-button"
            type="button"
            onClick={onProbeEmbeddedSubtitles}
            disabled={!canUseEmbeddedSubtitles || isEmbeddedSubtitleLoading}
            title={canUseEmbeddedSubtitles ? "检测内封字幕" : "需要在 config/app.json 配置媒体根路径，并安装 ffmpeg/ffprobe"}
          >
            CC
          </button>
          <button
            className={`icon-button ${isAiPanelOpen ? "active" : ""}`}
            type="button"
            onClick={onOpenAiPanel}
            disabled={!hasSelectedSubtitle}
            title={hasSelectedSubtitle ? "字幕总结和问答" : "请先选择字幕"}
          >
            AI
          </button>
        </>
      ) : null}
      {homeMediaMode === "anime" ? (
        <button
          className={`icon-button ${isDanmakuActive ? "active" : ""}`}
          type="button"
          onClick={onOpenDanmakuDialog}
          disabled={!hasCurrentVideo || !isSeriesMode}
          title={isSeriesMode ? "弹幕源和弹幕设置" : "弹幕只在追番模式的剧集播放中可用"}
        >
          弹
        </button>
      ) : null}
      {homeMediaMode === "special" ? (
        <>
          <button
            className={`player-rating-action ${hasRating ? "active" : ""}`}
            type="button"
            onClick={onOpenRatingDialog}
            disabled={!hasCurrentVideo}
          >
            <Star size={16} fill={hasRating ? "currentColor" : "none"} aria-hidden="true" />
            <span>{hasRating ? `评分 ${currentVideoRating} / 10` : "给影片评分"}</span>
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
            <button
              type="button"
              onClick={() => runToolAction(onAnalyzeHighlights)}
              disabled={!canAnalyzeHighlights || isHighlightAnalysisLoading}
              title={canAnalyzeHighlights ? "识别当前影片的多个高能片段" : "当前影片无法进行服务端分析"}
            >
              <Brain size={17} aria-hidden="true" />
              <span><strong>{isHighlightAnalysisLoading ? "正在识别高能" : "智能识别高能"}</strong><small>{isHighlightAnalysisLoading ? "分析完成后自动保存片段" : "扫描当前影片并标记多个高能片段"}</small></span>
            </button>
            <button
              type="button"
              onClick={() => runToolAction(onAnalyzeHighlightBatch)}
              disabled={!canAnalyzeHighlightBatch}
              title="扫描当前特殊媒体库的全部影片"
            >
              <Brain size={17} aria-hidden="true" />
              <span><strong>{highlightBatchStatus && ["queued", "running"].includes(highlightBatchStatus.status) ? `取消批量识别 ${highlightBatchStatus.completed}/${highlightBatchStatus.total}` : "批量识别高能"}</strong><small>扫描当前特殊媒体库的影片</small></span>
            </button>
            <button
              className="lada-restoration-button"
              type="button"
              onClick={() => runToolAction(onOpenLadaRestoration)}
              disabled={!canRestoreWithLada}
              title={canRestoreWithLada ? undefined : ladaDisabledReason}
            >
              <Sparkles size={17} aria-hidden="true" />
              <span><strong>创建修复版</strong><small>{canRestoreWithLada ? "使用 LADA 去除马赛克" : ladaDisabledReason}</small></span>
            </button>
            <button
              type="button"
              onClick={() => runToolAction(onGenerateMontage)}
              disabled={!canGenerateMontage}
              title={canGenerateMontage ? undefined : montageDisabledReason}
            >
              <Scissors size={17} aria-hidden="true" />
              <span><strong>生成剪辑版</strong><small>{canGenerateMontage ? "按已标记片段生成新文件" : montageDisabledReason}</small></span>
            </button>
            </div>
          </details>
        </>
      ) : null}
    </>
  );
}
