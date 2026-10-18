import { FolderPlus, Shuffle } from "lucide-react";

type ExploreOverviewEmptyStateProps = {
  videoCount: number;
  isScanning?: boolean;
  onDrawUnwatched: () => void;
  onAddMediaLibrary?: () => void;
};

/**
 * 探索概览第一次打开时的空状态。
 *
 * 旧实现里没有观看记录时只剩一个空日历；新用户看不到"以后会得到什么"，
 * 也没有可点的下一步。这里直接给出抽一部或添加媒体库两个出口。
 */
export function ExploreOverviewEmptyState({
  videoCount,
  isScanning = false,
  onDrawUnwatched,
  onAddMediaLibrary,
}: ExploreOverviewEmptyStateProps) {
  const isEmptyLibraryScanning = isScanning && videoCount === 0;
  return (
    <section className="explore-overview-empty" aria-labelledby="explore-overview-empty-title">
      <span className="explore-overview-eyebrow">Start here</span>
      <h2 id="explore-overview-empty-title">{isEmptyLibraryScanning ? "正在扫描媒体库" : "观影档案还是空的"}</h2>
      <p>
        {isEmptyLibraryScanning
          ? "扫描完成后，这里会出现从片库抽一部的入口。"
          : "看过的影片会按日期沉淀在这里：观看时长、完成情况和高频标签都会逐渐长出来。先从一部开始。"}
      </p>
      <div className="explore-overview-empty-actions">
        {isEmptyLibraryScanning ? <span className="explore-empty-hint">正在扫描，请稍等…</span> : null}
        {!isEmptyLibraryScanning && videoCount > 0 ? (
          <button className="explore-empty-primary" type="button" onClick={onDrawUnwatched}>
            <Shuffle size={16} aria-hidden="true" />从片库抽一部
          </button>
        ) : null}
        {!isEmptyLibraryScanning && videoCount === 0 && onAddMediaLibrary ? (
          <button className="explore-empty-primary" type="button" onClick={onAddMediaLibrary}>
            <FolderPlus size={16} aria-hidden="true" />添加媒体库
          </button>
        ) : null}
        {!isEmptyLibraryScanning ? (
          <span className="explore-empty-hint">
            {videoCount > 0 ? `片库共 ${videoCount} 部影片` : "还没有扫描到影片"}
          </span>
        ) : null}
      </div>
    </section>
  );
}
