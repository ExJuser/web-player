import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  fetchJavdbReviews,
  normalizeJavdbAvidKey,
  normalizeJavdbCookie,
  parseJavdbDetailSummary,
  parseJavdbReviewsHtml,
  parseJavdbSearchMovieId,
} from "../server/javdbReviewsService.mjs";
import { LocalDataSqliteStore } from "../server/sqliteStorage.mjs";

test("normalizeJavdbCookie 兼容裸值、引号与完整键值对", () => {
  assert.equal(normalizeJavdbCookie(""), "");
  assert.equal(normalizeJavdbCookie("abc123"), "_jdb_session=abc123");
  assert.equal(normalizeJavdbCookie('"_jdb_session=abc123"'), "_jdb_session=abc123");
  assert.equal(normalizeJavdbCookie("_jdb_session=abc123; locale=zh"), "_jdb_session=abc123; locale=zh");
});

test("parseJavdbSearchMovieId 优先精确匹配番号，parseJavdbDetailSummary 解析评分与人数", () => {
  const searchHtml = `
    <div class="item">
      <a href="/v/other1" class="box"><div class="video-title"><strong>SONE-1000</strong> other</div></a>
    </div>
    <div class="item">
      <a href="/v/derqpa" class="box"><div class="video-title"><strong>SONE-100</strong> target</div></a>
    </div>
  `;
  assert.equal(parseJavdbSearchMovieId(searchHtml, "sone_100"), "derqpa");
  assert.equal(normalizeJavdbAvidKey("sone-100"), "SONE100");

  const detailHtml = `<span class="score-stars"><i class="icon-star"></i></span> 4.25分, 由874人評價`;
  assert.deepEqual(parseJavdbDetailSummary(detailHtml), { rating: 8.5, votes: 874 });
});

test("parseJavdbReviewsHtml 提取短评、星级、点赞、日期并按点赞降序", () => {
  const html = `
    <dl class="review-items">
      <dt class="review-item" id="review-item-1">
        <div class="review-title">
          <span class="likes-count">4</span>
          <span class="score-stars"><i class="icon-star"></i><i class="icon-star"></i><i class="icon-star"></i><i class="icon-star gray"></i><i class="icon-star gray"></i></span>
          <span class="time">2024-03-08</span>
        </div>
        <div class="content"><p>這是一條普通短評</p></div>
      </dt>
      <dt class="review-item" id="review-item-2">
        <div class="review-title">
          <span class="likes-count">15</span>
          <span class="score-stars"><i class="icon-star"></i><i class="icon-star"></i><i class="icon-star"></i><i class="icon-star"></i><i class="icon-star"></i></span>
          <span class="time">2024-02-13</span>
        </div>
        <div class="content"><p>高贊短評 &amp; 劇透</p></div>
      </dt>
    </dl>
    <nav class="pagination"><a class="pagination-next" href="?page=2">下一頁</a></nav>
  `;
  const parsed = parseJavdbReviewsHtml(html, { convertToSimplified: true });
  assert.equal(parsed.hasMore, true);
  assert.equal(parsed.reviews.length, 2);
  assert.equal(parsed.reviews[0].id, "2");
  assert.equal(parsed.reviews[0].likes, 15);
  assert.equal(parsed.reviews[0].stars, 5);
  assert.equal(parsed.reviews[0].date, "2024-02-13");
  assert.equal(parsed.reviews[0].content, "高赞短评 & 剧透");
  assert.equal(parsed.reviews[1].stars, 3);
  assert.equal(parsed.reviews[1].content, "这是一条普通短评");
});

test("fetchJavdbReviews 正确处理缺少 Cookie、登录态失效与正常返回", async () => {
  const missing = await fetchJavdbReviews({ avid: "SONE-100", cookie: "" });
  assert.equal(missing.status, "missing_cookie");

  const expiredFetch = async (url) => {
    if (String(url).includes("/search?")) {
      return {
        ok: true,
        url,
        text: async () => `<a href="/v/derqpa" class="box"><strong>SONE-100</strong></a>`,
      };
    }
    if (String(url).includes("/reviews/")) {
      return {
        ok: true,
        url: "https://javdb.com/login",
        text: async () => "<title>登入</title>",
      };
    }
    return { ok: true, url, text: async () => "" };
  };
  const expired = await fetchJavdbReviews({ avid: "SONE-100", cookie: "expired", fetchImpl: expiredFetch });
  assert.equal(expired.status, "login_required");

  const okFetch = async (url) => {
    if (String(url).includes("/search?")) {
      return {
        ok: true,
        url,
        text: async () => `<a href="/v/derqpa" class="box"><strong>SONE-100</strong></a>`,
      };
    }
    if (String(url).includes("/reviews/")) {
      return {
        ok: true,
        url,
        text: async () => `
          <dt class="review-item" id="review-item-99">
            <span class="likes-count">12</span>
            <span class="time">2025-01-01</span>
            <div class="content"><p>值得一看</p></div>
          </dt>
        `,
      };
    }
    return {
      ok: true,
      url,
      text: async () => `<span class="score-stars"></span> 4.4分, 由500人評價`,
    };
  };
  const ok = await fetchJavdbReviews({ avid: "SONE-100", cookie: "valid", fetchImpl: okFetch });
  assert.equal(ok.status, "ok");
  assert.equal(ok.movieId, "derqpa");
  assert.equal(ok.rating, 8.8);
  assert.equal(ok.votes, 500);
  assert.equal(ok.reviews.length, 1);
  assert.equal(ok.reviews[0].content, "值得一看");
});

test("LocalDataSqliteStore 可以读写 javdb_reviews_cache", async () => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "lwp-javdb-cache-"));
  const store = new LocalDataSqliteStore({
    dataRoot: tempDir,
    librariesRoot: path.join(tempDir, "libraries"),
    photoAlbumsRoot: path.join(tempDir, "photo-albums"),
    indexPath: path.join(tempDir, "index.json"),
    globalDataPath: path.join(tempDir, "global.json"),
  });
  await store.initialize();
  try {
    assert.equal(store.loadJavdbReviewsCache("SONE100"), null);
    store.saveJavdbReviewsCache(
      "SONE100",
      {
        status: "ok",
        avid: "SONE-100",
        detailUrl: "https://javdb.com/v/derqpa",
        rating: 8.5,
        votes: 874,
        reviews: [{ id: "1", content: "不错", stars: 4, likes: 10, date: "2025-01-01" }],
        hasMore: false,
      },
      1234567890,
    );
    const loaded = store.loadJavdbReviewsCache("SONE100");
    assert.equal(loaded.status, "ok");
    assert.equal(loaded.updatedAt, 1234567890);
    assert.equal(loaded.reviews.length, 1);
  } finally {
    store.db?.close?.();
    await rm(tempDir, { recursive: true, force: true });
  }
});
