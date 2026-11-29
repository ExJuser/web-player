import type { VideoItem, VideoScoreStore } from "./playerTypes";

/**
 * 影片评分的唯一口径：Amane 刮削写进 NFO 的站点评分（javdb）。
 *
 * - 数据只有一份来源：`<rating>` 原值在 `VideoNfoMetadata.rating`，`<criticrating>` 在
 *   `VideoNfoMetadata.criticRating`，由 `actorNfoCore.mjs` 解析、`playerStorage` 校验后随影片走；
 *   前端不另存评分，也不存在"我的评分"。
 * - 站点评分是 0–5 制（实测 3.62–4.71），界面沿用的 0–10 口径在这里换算：`4.42 → 8.8`。
 *   `<= 5` 视为 5 分制，`> 5` 视为已经是 10 分制（两种写法都是同一来源的不同写法）。
 */
export const maxVideoScore = 10;

function normalizeFivePointValue(value: number | undefined) {
  // 0 视为"没刮到"：刮削把 0 当未评分写入时，不能让 0 压住 `<criticrating>` 的真实分数。
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return undefined;
  if (value <= 5) return value;
  return Math.min(maxVideoScore, value) / 2;
}

export function getVideoScore(nfoMetadata?: VideoItem["nfoMetadata"]): number | undefined {
  if (!nfoMetadata) return undefined;
  const fromRating = normalizeFivePointValue(nfoMetadata.rating);
  // `<criticrating>` 是同一分数的 0–50 写法（44 = 4.4 分）。
  const fromCriticRating =
    fromRating === undefined && typeof nfoMetadata.criticRating === "number" && Number.isFinite(nfoMetadata.criticRating) && nfoMetadata.criticRating > 0
      ? Math.min(5, nfoMetadata.criticRating / 10)
      : undefined;
  const fivePointScore = fromRating ?? fromCriticRating;
  if (fivePointScore === undefined) return undefined;
  return Math.round(fivePointScore * 2 * 10) / 10;
}

/** 影片 id → 0–10 评分；没刮到评分的影片不进表（不冒充 0 分）。 */
export function buildVideoScoreStore(videos: readonly VideoItem[]): VideoScoreStore {
  const store: VideoScoreStore = {};
  videos.forEach((video) => {
    const score = getVideoScore(video.nfoMetadata);
    if (score !== undefined) store[video.id] = score;
  });
  return store;
}

/** 统一显示成一位小数（`8.8`），避免 8.84 / 8.8 两个写法并存。 */
export function formatVideoScore(score: number | undefined) {
  return typeof score === "number" && Number.isFinite(score) ? score.toFixed(1) : undefined;
}

/** 卡片/详情里的评分文案；无评分时返回 null，由调用方决定显示"暂无评分"。 */
export function formatVideoScoreLabel(score: number | undefined) {
  const formatted = formatVideoScore(score);
  return formatted ? `评分 ${formatted}/${maxVideoScore}` : null;
}
