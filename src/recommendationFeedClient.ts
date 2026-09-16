import { fetchLocalJson } from "./localApiClient";
import type { HomeMediaMode } from "./playerTypes";
import { normalizeTagKey } from "./tagUtils";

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

/**
 * 刷片片段分析状态。分析拆成两档：
 * - 打开刷片页只分析当前页的那几部（前台，只在已有其他 ffmpeg 任务时让路）；
 * - 全库升级是几百部影片的长尾任务，必须由用户显式发起，可暂停/继续/取消，播放中自动让路。
 */
export type RecommendationAnalysisState = {
  /** 已按当前分析器口径产出片段池的影片数（当前媒体模式内）。 */
  analyzed: number;
  /** 还需要（重新）分析才能拿到片段池的影片数，含从未分析过的影片。 */
  outdated: number;
  /** 分析失败并处于退避重试中的影片数。 */
  failed: number;
  /** 所在目录服务端读不到（浏览器授权目录未绑定本机路径）、重试也不会成功的影片数。 */
  unavailable: number;
  queued: number;
  analyzing: boolean;
  active: Array<{ title: string; startedAt: number }>;
  /** 用户手动暂停：队列与升级列表原地保留，恢复后继续。 */
  paused: boolean;
  /** 非空表示正在给播放或其他后台任务让路，界面必须说明原因，否则看起来像卡住了。 */
  yieldReason: "" | "playback" | "other-task" | "cast-enhancement";
  /** 正在进行的全库升级；没有显式发起过（或已跑完/取消）时为 null。 */
  upgrade: { mode: HomeMediaMode; total: number; done: number; startedAt: number } | null;
};

export type RecommendationFeedResponse = {
  version: number;
  mode: HomeMediaMode;
  items: RecommendationFeedItem[];
  nextCursor: string | null;
  analysis: RecommendationAnalysisState;
};

export type RecommendationAnalysisAction = "upgrade" | "pause" | "resume" | "cancel";

export function loadRecommendationFeed(mode: HomeMediaMode, cursor?: string | null, sessionSeed?: string) {
  const params = new URLSearchParams({ mode, limit: "8" });
  if (cursor) params.set("cursor", cursor);
  if (sessionSeed) params.set("seed", sessionSeed);
  return fetchLocalJson<RecommendationFeedResponse>(`/api/recommendations/feed?${params}`);
}

/**
 * 剔掉刷片/挂机条目里被标签管理软删除的标签。
 * 标签来自服务端库里的原始数据，而隐藏清单只存在客户端偏好里，
 * 所以两个取流入口（刷片页、挂机队列）都走这一个函数，
 * 否则同一个标签会在影片卡片上消失、却在刷片卡上又冒出来。
 */
export function stripHiddenFeedTags(
  items: RecommendationFeedItem[],
  hiddenTagKeys: ReadonlySet<string>,
): RecommendationFeedItem[] {
  if (!hiddenTagKeys.size || !items.length) return items;
  return items.map((item) => {
    const tags = item.tags ?? [];
    const visibleTags = tags.filter((tag) => !hiddenTagKeys.has(normalizeTagKey(tag)));
    return visibleTags.length === tags.length ? item : { ...item, tags: visibleTags };
  });
}

export function loadRecommendationFeedStatus(mode?: HomeMediaMode) {
  const query = mode ? `?mode=${encodeURIComponent(mode)}` : "";
  return fetchLocalJson<RecommendationAnalysisState>(`/api/recommendations/status${query}`);
}

/**
 * 显式控制刷片分析：
 * - upgrade：按当前媒体模式建立全库升级列表并开始分析；
 * - pause/resume：中断/继续正在跑的探针，队列原地保留；
 * - cancel：丢掉队列与升级列表（这些影片之后要重新发起升级才会被分析）。
 * 返回控制后的最新状态，客户端据此直接刷新界面，不必等下一次轮询。
 */
export function controlRecommendationAnalysis(action: RecommendationAnalysisAction, mode?: HomeMediaMode) {
  return fetchLocalJson<RecommendationAnalysisState>("/api/recommendations/analysis", {
    method: "POST",
    body: JSON.stringify({ action, ...(mode ? { mode } : {}) }),
  });
}

/** 手动重试分析失败的影片：清掉失败标记并立刻重新排队。 */
export function retryRecommendationFailures() {
  return fetchLocalJson<{ ok: true; cleared: number }>("/api/recommendations/retry-failed", { method: "POST" });
}

export type RecommendationBlockedState = {
  /** 标签级全局黑名单（"不感兴趣：这类标签"写入 settings 的那一份）。 */
  tags: string[];
  videoIds: string[];
};

/** 当前被"不感兴趣"屏蔽掉的标签与影片。 */
export function loadRecommendationBlocks() {
  return fetchLocalJson<RecommendationBlockedState>("/api/recommendations/blocks");
}

/** 撤销屏蔽：按标签或按影片恢复。 */
export function restoreRecommendationBlock(payload: { tags?: string[]; videoId?: string }) {
  return fetchLocalJson<{ ok: true; restoredTags: string[]; restoredVideoId: string | null }>(
    "/api/recommendations/restore",
    { method: "POST", body: JSON.stringify(payload) },
  );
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
