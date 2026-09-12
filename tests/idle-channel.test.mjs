import assert from "node:assert/strict";
import test from "node:test";
import { importTsModule } from "./importTsModule.mjs";
import { createIdleCastQueue, validateIdleQueue } from "../server/casting/idleCastQueue.mjs";
import { createRecommendationFeedService, videoFingerprint } from "../server/recommendationFeed.mjs";

const { appendIdleItems, collectIdleQueue, idlePrefetchPageLimit, idleQueueTarget, idleSegmentKey, remainingIdleSeconds, readIdleHistory, saveIdleHistory } = await importTsModule(new URL("../src/idleChannelQueue.ts", import.meta.url));
const item = (videoId, startTime = 10, endTime = 20) => ({ id: videoId, videoId, startTime, endTime, duration: 100, source: "manual", rootId: "root", relativePath: `${videoId}.mp4`, title: videoId });

test("idle queue removes fallbacks, invalid windows and sequence-ID duplicates, preserving real durations", () => {
  const queue = appendIdleItems([], [item("a"), { ...item("a"), id: "a@next" }, { ...item("b"), source: "fallback" }, item("invalid", 30, 10), item("c", 90, 120)]);
  assert.equal(queue.length, 2);
  assert.equal(queue[1].endTime, 100);
  assert.equal(remainingIdleSeconds(queue, 0, 15), 15);
  assert.equal(remainingIdleSeconds(queue, 1, 99), 1);
  assert.notEqual(idleSegmentKey(item("a")), idleSegmentKey(item("a", 40, 50)));
  assert.equal(appendIdleItems(queue, [item("d")], 2).length, 2);
});

test("same-day idle history merges keys and naturally expires without changing player data", () => {
  let stored = null;
  globalThis.localStorage = { getItem: () => stored, setItem: (_key, value) => { stored = value; } };
  try {
    saveIdleHistory(["a", "a"]); saveIdleHistory(["b"]);
    assert.deepEqual([...readIdleHistory()], ["a", "b"]);
    stored = JSON.stringify({ day: "2000-01-01", keys: ["old"] });
    assert.equal(readIdleHistory().size, 0);
  } finally { delete globalThis.localStorage; }
});

test("TV owns segment advancement and repeat rounds without a browser polling it", async () => {
  const loads = [];
  let time = 0;
  let beats = 0;
  const queue = createIdleCastQueue({ items: [item("a"), item("b", 30, 40)], now: () => time,
    load: async (value) => { loads.push(value.videoId); }, pause: async () => {}, heartbeat: () => { beats++; } });
  time = 1000;
  await queue.tick({ state: "casting", currentTime: 19.95, duration: 100 });
  assert.deepEqual(loads, ["b"]);
  time = 2000;
  await queue.tick({ state: "casting", currentTime: 40, duration: 100 });
  assert.deepEqual(loads, ["b", "a"]);
  assert.equal(queue.state.round, 2);
  assert.equal(queue.state.completedKeys.length, 2);
  assert.equal(beats, 2);
  await queue.command("pause");
  time = 60000;
  await queue.tick({ state: "paused", currentTime: 12, duration: 100 });
  assert.equal(queue.state.failureCount, 0);
  await queue.command("play");
  await queue.command("idleSkip");
  assert.equal(queue.state.index, 1);
});

test("TV watchdog pauses after three failures; retry recovers and invalid durations skip", async () => {
  let time = 0;
  let pauses = 0;
  const queue = createIdleCastQueue({ items: [item("a"), item("b")], now: () => time, load: async () => {}, pause: async () => { pauses++; } });
  for (let i = 0; i < 3; i++) { time += 21000; await queue.tick({ state: "casting", currentTime: 10, duration: 100 }); }
  assert.equal(queue.state.paused, true);
  assert.equal(queue.state.failureCount, 3);
  assert.equal(pauses, 1);
  await queue.command("idleRetry");
  assert.equal(queue.state.paused, false);
  await queue.tick({ state: "casting", currentTime: 0, duration: 5 });
  assert.match(queue.state.failures.at(-1).reason, /超出范围/);
});

test("TV queue rejects malformed input and bounds total work", () => {
  assert.equal(validateIdleQueue(undefined), null);
  assert.throws(() => validateIdleQueue([]));
  assert.throws(() => validateIdleQueue([item("a", -1)]));
  assert.throws(() => validateIdleQueue(Array.from({ length: 121 }, () => item("a"))));
  assert.equal(validateIdleQueue([item("a")])[0].sourceChoice, "original");
});

test("idle prefetch stops at the page limit and honestly pads with same-day repeats", async () => {
  // 每页 20 段都"当日看过"：不设上限就会一路翻到游标耗尽（几百部影片 = 几千个候选）。
  const history = new Set(Array.from({ length: 300 }, (_unused, index) => idleSegmentKey(item(`played-${index}`))));
  const pages = [];
  const result = await collectIdleQueue({
    history,
    fetchPage: async (cursor) => {
      const offset = Number(cursor) || 0;
      pages.push(offset);
      return { version: 1, mode: "anime", totalCandidates: 10000, analysis: null,
        items: Array.from({ length: 20 }, (_unused, index) => item(`played-${offset + index}`)),
        nextCursor: String(offset + 20) };
    },
  });
  assert.equal(pages.length, idlePrefetchPageLimit);
  assert.equal(result.pages, idlePrefetchPageLimit);
  assert.equal(result.stopped, false);
  assert.equal(result.capped, true, "触到上限必须如实标记");
  assert.equal(result.items.length, 0);
  assert.equal(result.chosen.length, idleQueueTarget, "新片段不足时用当日看过的片段补足队列");
  assert.equal(result.hasRepeats, true);
  assert.ok(result.chosen.every((entry) => entry.videoId.startsWith("played-")));
});

test("idle prefetch stops at the target without padding and reports real progress", async () => {
  const progress = [];
  const result = await collectIdleQueue({
    history: new Set(),
    fetchPage: async (cursor) => {
      const offset = Number(cursor) || 0;
      return { version: 1, mode: "anime", totalCandidates: 1000, analysis: null,
        items: Array.from({ length: 20 }, (_unused, index) => item(`fresh-${offset + index}`)),
        nextCursor: offset + 20 < 1000 ? String(offset + 20) : null };
    },
    onPage: (_page, value) => progress.push(value),
  });
  assert.equal(result.pages, idleQueueTarget / 20);
  assert.equal(result.capped, false);
  assert.equal(result.chosen.length, idleQueueTarget);
  assert.equal(result.hasRepeats, false, "全是新片段时不能谎报重复");
  assert.deepEqual(progress.at(-1), { done: idleQueueTarget, total: 1000, collected: idleQueueTarget });
});

test("idle prefetch stops on exhausted cursor without faking repeats, and is discardable", async () => {
  const exhausted = await collectIdleQueue({
    history: new Set(),
    fetchPage: async () => ({ version: 1, mode: "anime", totalCandidates: 5, analysis: null,
      items: Array.from({ length: 5 }, (_unused, index) => item(`only-${index}`)), nextCursor: null }),
  });
  assert.equal(exhausted.pages, 1);
  assert.equal(exhausted.capped, false);
  assert.equal(exhausted.chosen.length, 5);
  assert.equal(exhausted.hasRepeats, false);

  let calls = 0;
  const stopped = await collectIdleQueue({ history: new Set(), fetchPage: async () => { calls += 1; return null; } });
  assert.equal(calls, 1, "调用方作废后立即停止，不再继续翻页");
  assert.equal(stopped.stopped, true);
  assert.deepEqual(stopped.chosen, []);
});

test("idle feed terminates, includes manual edits alongside analyzed pool, and never runs analysis or writes exposure", async () => {
  const videos = ["a", "b"].map((id) => ({ id, mediaRootId: "root", name: `${id}.mp4`, relativePath: `${id}.mp4`, size: 1, lastModified: 1, url: `/media/${id}.mp4` }));
  const segment = { fingerprint: videoFingerprint(videos[0]), startTime: 10, endTime: 20, duration: 100, source: "signals", reasons: [], pool: [{ startTime: 10, endTime: 20, source: "signals", reasons: [], score: 1 }] };
  let probes = 0;
  let writes = 0;
  const service = createRecommendationFeedService({
    loadConfig: async () => ({}), loadPlayerStore: async () => ({ videoEditSegments: { a: [{ startTime: 40, endTime: 50 }] } }),
    loadRecommendationStore: async () => ({ loadRecommendationCache: () => ({ segments: { a: segment }, feedback: {} }), saveRecommendationSegment: () => { writes++; }, saveRecommendationFeedback: () => { writes++; } }),
    resolveMediaPath: () => "", resolveVideoPath: () => "", runProcess: async () => { probes++; return ""; },
    scanMediaRoots: async () => ({ roots: [{ root: { id: "root", label: "Anime" } }], videos, subtitles: [] }),
  });
  const response = await service.getFeed({ mode: "anime", purpose: "idle", limit: 20, seed: "idle-test" });
  assert.equal(response.nextCursor, null);
  assert.ok(response.items.some((entry) => entry.startTime === 40 && entry.source === "manual"));
  assert.ok(response.items.some((entry) => entry.source === "signals"));
  assert.equal(response.analysis.outdated, 1);
  assert.equal(response.analysis.analyzed, 1);
  assert.equal(response.analysis.queued, 0);
  assert.equal(probes, 0);
  assert.equal(writes, 0);
  assert.equal(segment.pool.length, 1, "读取不能写回缓存池");
});
