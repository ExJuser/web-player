import { fetchLocalJson } from "./localApiClient";
import type { HomeMediaMode } from "./playerTypes";

export type RecommendationFeedSeriesItem = {
  videoId: string;
  title: string;
  relativePath?: string;
  mediaRootId?: string;
  playbackUrl?: string;
  thumbnailUrl?: string;
  duration?: number;
};

export type RecommendationFeedItem = {
  id: string;
  videoId: string;
  title: string;
  relativePath: string;
  mediaRootId?: string;
  playbackUrl: string;
  thumbnailUrl?: string;
  startTime: number;
  endTime: number;
  duration: number;
  source: "manual" | "signals" | "behavior" | "fallback";
  reasons: string[];
  /** 该影片可用片段总数与本次轮换到的序号（从 0 开始），用于说明"同一部片换了另一段"。 */
  segmentCount?: number;
  segmentIndex?: number;
  tags: string[];
  rating?: number;
  isFavorite?: boolean;
  viewState?: "untouched" | "partial" | "completed";
  progressCurrentTime?: number;
  progressDuration?: number;
  stats?: { playCount: number; totalPlayedSeconds: number };
  series?: RecommendationFeedSeriesItem[];
};

/**
 * "看原片/同系列"跳转所需的最小可播放信息。推荐流来自服务端实时扫描，
 * 目标影片可能不在前端已加载的本地媒体库中（例如只通过浏览器授权了部分媒体根，
 * 或本地缓存早于文件变动），前端据此补充一个可播放条目后再打开。
 */
export type RecommendationOpenVideo = {
  videoId: string;
  title: string;
  relativePath: string;
  mediaRootId?: string;
  playbackUrl: string;
  thumbnailUrl?: string;
  duration: number;
};

export type RecommendationFeedResponse = {
  version: number;
  mode: HomeMediaMode;
  items: RecommendationFeedItem[];
  nextCursor: string | null;
  analysis: {
    /** 已按当前分析器口径产出片段池的影片数。 */
    analyzed: number;
    /** 仍是旧分析口径、需要重新分析才能拿到片段池的影片数。 */
    outdated: number;
    /** 分析失败并处于退避重试中的影片数。 */
    failed: number;
    /** 所在目录服务端读不到（浏览器授权目录未绑定本机路径）、重试也不会成功的影片数。 */
    unavailable: number;
    queued: number;
    analyzing: boolean;
    active: Array<{ title: string; startedAt: number }>;
  };
};

export type RecommendationAnalysisState = RecommendationFeedResponse["analysis"];

export function loadRecommendationFeed(mode: HomeMediaMode, cursor?: string | null, sessionSeed?: string) {
  const params = new URLSearchParams({ mode, limit: "8" });
  if (cursor) params.set("cursor", cursor);
  if (sessionSeed) params.set("seed", sessionSeed);
  return fetchLocalJson<RecommendationFeedResponse>(`/api/recommendations/feed?${params}`);
}

export function loadRecommendationFeedStatus() {
  return fetchLocalJson<RecommendationAnalysisState>("/api/recommendations/status");
}

/** 手动重试分析失败的影片：清掉失败标记并立刻重新排队。 */
export function retryRecommendationFailures() {
  return fetchLocalJson<{ ok: true; cleared: number }>("/api/recommendations/retry-failed", { method: "POST" });
}

export function sendRecommendationFeedback(
  videoId: string,
  action: "skip" | "complete" | "replay" | "dismiss",
  startTime?: number,
  extra?: { scope?: "video" | "tags"; tags?: string[] },
) {
  return fetchLocalJson<{ ok: true }>("/api/recommendations/feedback", {
    method: "POST",
    body: JSON.stringify({
      videoId,
      action,
      ...(startTime !== undefined ? { startTime } : {}),
      ...(extra?.scope ? { scope: extra.scope } : {}),
      ...(extra?.tags?.length ? { tags: extra.tags } : {}),
    }),
  });
}
