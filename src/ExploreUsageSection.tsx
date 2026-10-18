import { Compass } from "lucide-react";

import type { ExploreUsageSummary } from "./exploreUsage";

/**
 * 探索概览里的"本周探索"小结。
 *
 * 这不是给用户看的报表，而是让"演员视图到底有没有被用"有一个可验证的数字：
 * 打开档案、从档案播放、随机探索、批量归位四件事，都是这几轮改动直接影响的动作。
 * 全为 0 时不渲染，避免空数据占首屏。
 */
export function ExploreUsageSection({ summary }: { summary: ExploreUsageSummary }) {
  if (!summary.hasActivity) return null;
  const metrics = [
    { label: "打开档案", value: summary.viewOpened },
    { label: "从档案播放", value: summary.videoOpened },
    { label: "随机探索", value: summary.randomOpened },
    { label: "批量归位", value: summary.batchVideos },
  ];
  return (
    <section className="explore-usage" aria-label="本周探索使用">
      <div className="explore-usage-heading">
        <span className="explore-usage-eyebrow"><Compass size={14} aria-hidden="true" />本周探索</span>
        <small>只在本机计数、不上传；清除缓存里的「探索使用统计」会归零。</small>
      </div>
      <dl className="explore-usage-metrics">
        {metrics.map((metric) => (
          <div key={metric.label}>
            <dt>{metric.label}</dt>
            <dd>{metric.value}</dd>
          </div>
        ))}
      </dl>
      {summary.shuffleCount || summary.batchAssignments ? (
        <p className="explore-usage-footnote">
          {summary.shuffleCount ? `换一批 ${summary.shuffleCount} 次` : ""}
          {summary.shuffleCount && summary.batchAssignments ? " · " : ""}
          {summary.batchAssignments ? `批量指定 ${summary.batchAssignments} 次` : ""}
          {summary.activeDays ? ` · 活跃 ${summary.activeDays} 天` : ""}
        </p>
      ) : null}
    </section>
  );
}
