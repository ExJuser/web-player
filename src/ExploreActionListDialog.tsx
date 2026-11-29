import { X } from "lucide-react";

import { HomeCardThumbnail } from "./HomeVideoCards";
import { ModalDialog } from "./ModalDialog";
import type { ExploreActionVideoEntry } from "./exploreActions";
import type { HomeVideoCard, VideoItem } from "./playerTypes";
import { formatVideoScore } from "./videoScore";

export type ExploreActionListMode = "continue" | "rewatch";

type ExploreActionListDialogProps = {
  mode: ExploreActionListMode | null;
  entries: ExploreActionVideoEntry[];
  totalCount: number;
  createCard: (video: VideoItem) => HomeVideoCard;
  formatDuration: (seconds: number) => string;
  formatRelativeTime: (timestamp: number) => string;
  onClose: () => void;
  onOpenVideo: (video: VideoItem) => void;
  onThumbnailError: (videoId: string) => void;
  ratings: Record<string, number>;
};

function displayVideoName(name: string) {
  const extensionIndex = name.lastIndexOf(".");
  return extensionIndex > 0 ? name.slice(0, extensionIndex) : name;
}

function progressPercent(entry: ExploreActionVideoEntry) {
  if (!(entry.progress.duration > 0)) return null;
  return Math.min(100, Math.max(1, Math.round((entry.progress.currentTime / entry.progress.duration) * 100)));
}

/**
 * 首屏动作卡只给一部代表；这个弹窗把"全部没看完"和"全部可重温"完整列出来。
 * 弹窗只负责选择和打开，排序/过滤口径仍在 exploreActions 里，避免两处逻辑打架。
 */
export function ExploreActionListDialog({
  mode,
  entries,
  totalCount,
  createCard,
  formatDuration,
  formatRelativeTime,
  onClose,
  onOpenVideo,
  onThumbnailError,
  ratings,
}: ExploreActionListDialogProps) {
  const isContinue = mode === "continue";
  const title = isContinue ? "继续观看" : "重温";
  const description = isContinue
    ? "所有留下未完成进度的影片，按最近观看排序。"
    : "所有看完超过 30 天、且没有明确差评的影片，评分高的排在前面。";

  return (
    <ModalDialog
      open={Boolean(mode)}
      labelledBy="explore-action-list-title"
      describedBy="explore-action-list-description"
      onClose={onClose}
      className="explore-action-list-dialog"
    >
      <header className="explore-action-list-header">
        <div>
          <span className="explore-action-list-eyebrow">{isContinue ? "Continue" : "Rewatch"}</span>
          <h2 id="explore-action-list-title">{title} · {totalCount} 部</h2>
          <p id="explore-action-list-description">{description}</p>
          {entries.length < totalCount ? (
            <p className="explore-action-list-cap">列表最多显示前 50 条，共 {totalCount} 部。</p>
          ) : null}
        </div>
        <button className="dialog-close" type="button" aria-label="关闭" onClick={onClose}>
          <X size={18} />
        </button>
      </header>

      <div className="explore-action-list-body">
        {entries.length ? entries.map((entry, index) => {
          const percent = progressPercent(entry);
          const rating = ratings[entry.video.id];
          const meta = isContinue
            ? `${percent !== null ? `已看 ${percent}% · ` : ""}${formatDuration(entry.progress.currentTime)} / ${formatDuration(entry.progress.duration)}`
            : `看完超过 30 天 · ${formatRelativeTime(entry.progress.updatedAt)}${typeof rating === "number" ? ` · 评分 ${formatVideoScore(rating)}` : ""}`;
          return (
            <button
              className="explore-action-list-row"
              key={entry.video.id}
              type="button"
              onClick={() => { onOpenVideo(entry.video); onClose(); }}
              title={entry.video.relativePath || entry.video.name}
            >
              <span className="explore-action-list-thumb">
                <HomeCardThumbnail
                  card={createCard(entry.video)}
                  fallbackIndex={index}
                  onThumbnailError={onThumbnailError}
                />
              </span>
              <span className="explore-action-list-copy">
                <strong>{displayVideoName(entry.video.name)}</strong>
                <small>{meta}</small>
              </span>
              <span className="explore-action-list-value">{isContinue ? "继续" : "重温"}</span>
            </button>
          );
        }) : (
          <div className="explore-action-list-empty">
            {isContinue ? "没有留下未完成进度的影片。" : "还没有看完超过 30 天的影片。"}
          </div>
        )}
      </div>
    </ModalDialog>
  );
}
