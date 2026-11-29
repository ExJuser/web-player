import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const score = await importTsModule(new URL("../src/videoScore.ts", import.meta.url));

/**
 * 评分的唯一口径：Amane 刮削写进 NFO 的站点评分。
 *
 * - 数据只来自 `VideoNfoMetadata.rating` / `criticRating`，前端不另存"我的评分"；
 * - 站点评分原生是 5 分制（实测 3.62–4.71），界面按 10 分制显示：`4.42 → 8.8`；
 * - `<= 5` 视为 5 分制，`> 5` 视为已经是 10 分制（同一来源的两种写法）。
 */

test("换成 10 分制：5 分制值翻倍，10 分制值原样保留", () => {
  assert.equal(score.maxVideoScore, 10);
  assert.equal(score.getVideoScore({ rating: 4.42 }), 8.8);
  assert.equal(score.getVideoScore({ rating: 5 }), 10);
  // > 5 已经是 10 分制写法，不能再乘 2。
  assert.equal(score.getVideoScore({ rating: 8.8 }), 8.8);
  assert.equal(score.getVideoScore({ rating: 10 }), 10);
  assert.equal(score.getVideoScore({ rating: 6 }), 6);
});

test("rating 缺失时才用 criticrating / 10 兜底", () => {
  // 44 → 4.4 分（5 分制） → 8.8（10 分制）
  assert.equal(score.getVideoScore({ criticRating: 44 }), 8.8);
  assert.equal(score.getVideoScore({ criticRating: 50 }), 10);
  // 超过 50 的写法按 5 分制上限夹住，不会算出比 10 分更高的分。
  assert.equal(score.getVideoScore({ criticRating: 88 }), 10);
  // rating 是 0 视为"没刮到"：刮削把 0 当未评分写入时不能让 0 压住真实分数，继续用 criticrating。
  assert.equal(score.getVideoScore({ rating: 0, criticRating: 44 }), 8.8);
  assert.equal(score.getVideoScore({ rating: 0 }), undefined);
  assert.equal(score.getVideoScore({ rating: 4.42, criticRating: 44 }), 8.8);
});

test("没有评分、非法评分与缺 metadata 时返回 undefined，不冒充 0 分", () => {
  assert.equal(score.getVideoScore(undefined), undefined);
  assert.equal(score.getVideoScore({}), undefined);
  assert.equal(score.getVideoScore({ rating: Number.NaN }), undefined);
  assert.equal(score.getVideoScore({ rating: Number.POSITIVE_INFINITY }), undefined);
  assert.equal(score.getVideoScore({ rating: -1 }), undefined);
  assert.equal(score.getVideoScore({ criticRating: -44 }), undefined);
});

test("buildVideoScoreStore 只收有评分的影片", () => {
  const store = score.buildVideoScoreStore([
    { id: "a", nfoMetadata: { rating: 4.42 } },
    { id: "b" },
    { id: "c", nfoMetadata: { criticRating: 44 } },
  ]);
  assert.deepEqual(store, { a: 8.8, c: 8.8 });
  assert.equal("b" in store, false, "没刮到评分的影片不进表，否则会被当成 0 分参与筛选与排序");
});

test("格式化统一成一位小数，没有评分时不产出 'undefined' 文案", () => {
  assert.equal(score.formatVideoScore(8.84), "8.8");
  assert.equal(score.formatVideoScore(8), "8.0");
  assert.equal(score.formatVideoScore(10), "10.0");
  // 无评分时调用方自己决定显示什么，这里不能吐出字符串 "undefined"。
  assert.equal(Boolean(score.formatVideoScore(undefined)), false);
  assert.equal(Boolean(score.formatVideoScore(Number.NaN)), false);

  assert.equal(score.formatVideoScoreLabel(8.8), "评分 8.8/10");
  assert.equal(score.formatVideoScoreLabel(10), "评分 10.0/10");
  assert.equal(score.formatVideoScoreLabel(undefined), null);
});
