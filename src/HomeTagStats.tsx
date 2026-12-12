type HomeTagStat = {
  key: string;
  label: string;
  videoCount: number;
};

type HomeTagStatsProps = {
  coverage: number;
  taggedVideos: number;
  tags: HomeTagStat[];
  totalTags: number;
  onSelectTag: (tag: { key: string; label: string }) => void;
  onSearchTags: () => void;
  /** 打开标签管理（重命名 / 删除）：删除是软删除，只影响显示。 */
  onManageTags: () => void;
};

export function HomeTagStats({
  coverage,
  taggedVideos,
  tags,
  totalTags,
  onSelectTag,
  onSearchTags,
  onManageTags,
}: HomeTagStatsProps) {
  const maxVideoCount = tags[0]?.videoCount ?? 0;
  const coveragePercent = Math.round(coverage * 100);

  return (
    <section className="home-section home-tag-stats-card">
      <div className="home-section-header">
        <h2>标签统计</h2>
        <div className="home-tag-stats-header-actions">
          <span>{totalTags} 个</span>
          <button
            className="text-button home-tag-stats-manage"
            type="button"
            onClick={onManageTags}
            title="重命名或删除标签（删除只影响显示，影片数据不动）"
          >
            管理
          </button>
          <button className="text-button home-tag-stats-search" type="button" onClick={onSearchTags}>
            搜索
          </button>
        </div>
      </div>
      <div className="home-tag-stats-summary" aria-label="标签使用概况">
        <div>
          <span>已标注视频</span>
          <strong>{taggedVideos}<small>部</small></strong>
        </div>
        <div>
          <span>标签覆盖率</span>
          <strong>{coveragePercent}<small>%</small></strong>
        </div>
      </div>
      {tags.length ? (
        <>
          <div className="home-tag-ranking-header" aria-hidden="true">
            <span>常用标签（点击筛选）</span>
            <span>覆盖 / 占比</span>
          </div>
          <div className="home-tag-ranking" role="list" aria-label="常用标签排行">
            {tags.map((tag, index) => {
              const taggedVideoPercent = taggedVideos
                ? Math.round((tag.videoCount / taggedVideos) * 100)
                : 0;
              const relativeWidth = maxVideoCount
                ? (tag.videoCount / maxVideoCount) * 100
                : 0;

              return (
                <button
                  className="home-tag-ranking-row home-tag-ranking-button"
                  key={tag.key}
                  role="listitem"
                  type="button"
                  onClick={() => onSelectTag({ key: tag.key, label: tag.label })}
                  title={`在片库中筛选“${tag.label}”`}
                  aria-label={`${tag.label}，覆盖 ${tag.videoCount} 部视频，占已标注视频 ${taggedVideoPercent}%，点击在片库中筛选`}
                >
                  <span className="home-tag-ranking-index">{String(index + 1).padStart(2, "0")}</span>
                  <div className="home-tag-ranking-detail">
                    <div className="home-tag-ranking-copy">
                      <span className="home-tag-ranking-label" title={tag.label}>{tag.label}</span>
                      <span className="home-tag-ranking-value">
                        <strong>{tag.videoCount}</strong>
                        <small>部 · {taggedVideoPercent}%</small>
                      </span>
                    </div>
                    <span className="home-tag-ranking-meter" aria-hidden="true">
                      <span style={{ width: `${relativeWidth}%` }} />
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </>
      ) : (
        <div className="home-tag-stats-empty">媒体库暂无标签</div>
      )}
    </section>
  );
}
