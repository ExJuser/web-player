import { ChevronRight, Clock3, Film, FolderClock, HardDrive, Heart } from "lucide-react";

type LibraryStats = {
  completed: number;
  favorites: number;
  knownDurationVideos: number;
  latestAddedAt: number | null;
  recentlyAdded: number;
  total: number;
  totalBytes: number;
  totalDurationSeconds: number;
  unfinished: number;
  unstarted: number;
};

type HomeLibraryStatsCardProps = {
  stats: LibraryStats;
  formatDuration: (seconds: number) => string;
  formatFileSize: (bytes: number) => string;
  formatModifiedTime: (time: number) => string;
  /** 打开片库页：首页统计卡是"我有什么"最自然的入口。 */
  onBrowseLibrary?: () => void;
};

export function HomeLibraryStatsCard({
  stats,
  formatDuration,
  formatFileSize,
  formatModifiedTime,
  onBrowseLibrary,
}: HomeLibraryStatsCardProps) {
  const segments = [
    { key: "unstarted", label: "未开始", value: stats.unstarted },
    { key: "unfinished", label: "观看中", value: stats.unfinished },
    { key: "completed", label: "已完成", value: stats.completed },
  ] as const;

  return (
    <section className="home-section home-library-stats-card">
      <div className="home-section-header home-library-stats-header">
        <div className="home-library-stats-identity">
          <span className="home-library-stats-mark" aria-hidden="true"><Film size={19} /></span>
          <div>
            <h2>影片库</h2>
            <p>{stats.latestAddedAt ? `最近入库 ${formatModifiedTime(stats.latestAddedAt)}` : "暂无入库时间"}</p>
          </div>
        </div>
        {onBrowseLibrary ? (
          <button className="home-library-stats-browse" type="button" onClick={onBrowseLibrary}>
            浏览全部<ChevronRight size={14} aria-hidden="true" />
          </button>
        ) : null}
      </div>

      <div className="home-library-stats-total">
        <div className="home-library-stats-count">
          <strong>{stats.total.toLocaleString()}</strong>
          <span>部影片</span>
        </div>
        <div className="home-library-stats-meta">
          <span><HardDrive size={12} />{formatFileSize(stats.totalBytes)}</span>
          <i aria-hidden="true" />
          <span>{stats.knownDurationVideos} 部可统计时长</span>
        </div>
      </div>

      <div className="home-library-composition" aria-label="观看状态构成">
        <div className="home-library-composition-track" aria-hidden="true">
          {segments.map((segment) => (
            <i
              className={segment.key}
              key={segment.key}
              style={{ width: `${stats.total ? (segment.value / stats.total) * 100 : 0}%` }}
            />
          ))}
        </div>
        <div className="home-library-composition-legend">
          {segments.map((segment) => (
            <span className={segment.key} key={segment.key}><small>{segment.label}</small><strong>{segment.value}</strong></span>
          ))}
        </div>
      </div>

      <dl className="home-library-stats-summary">
        <div><dt><Clock3 size={13} />总片长</dt><dd>{formatDuration(stats.totalDurationSeconds)}</dd></div>
        <div><dt><FolderClock size={13} />近 7 天</dt><dd className="is-recent">+{stats.recentlyAdded}</dd></div>
        <div><dt><Heart size={13} />收藏</dt><dd>{stats.favorites}</dd></div>
      </dl>
    </section>
  );
}
