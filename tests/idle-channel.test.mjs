import assert from "node:assert/strict";
import test from "node:test";
import { importTsModule } from "./importTsModule.mjs";
import { createIdleCastQueue, validateIdleQueue } from "../server/casting/idleCastQueue.mjs";
import { createRecommendationFeedService, videoFingerprint } from "../server/recommendationFeed.mjs";

const { appendIdleItems, collectIdleQueue, idlePrefetchPageLimit, idleQueueTarget, idleSegmentKey, remainingIdleSeconds, readIdleHistory, saveIdleHistory } = await importTsModule(new URL("../src/idleChannelQueue.ts", import.meta.url));
const { buildIdleFilmMeta, describeIdleFilmMeta, idleFilmMetaActorLimit, idleFilmMetaTagLimit } = await importTsModule(new URL("../src/idleFilmMeta.ts", import.meta.url));
const { idleElapsedSeconds, idlePositionMoved } = await importTsModule(new URL("../src/idleChannelClock.ts", import.meta.url));
const { createActorAliasIndex } = await importTsModule(new URL("../src/actorUtils.ts", import.meta.url));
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

test("idle film meta keeps actor names out of tags and folds the overflow into +N", () => {
  // 真实数据里 actor 的 name 与 alias 都会以 normalizeActorKey 的结果作为 key（见 playerStorage.parseActorProfiles），
  // 所以别名同样能从标签里被识别出来。
  const profiles = {
    "actor:a": { id: "actor:a", name: "甲", aliases: [{ key: "甲", label: "甲" }, { key: "甲甲", label: "甲甲" }] },
    "actor:b": { id: "actor:b", name: "乙", aliases: [{ key: "乙", label: "乙" }] },
    "actor:c": { id: "actor:c", name: "丙", aliases: [{ key: "丙", label: "丙" }] },
    "actor:d": { id: "actor:d", name: "丁", aliases: [{ key: "丁", label: "丁" }] },
  };
  const meta = buildIdleFilmMeta({
    rating: 8.5,
    tags: ["甲", "甲甲", "标签一", "标签二", "标签三", "标签四", "标签一"],
    actorNames: ["甲", "乙", "丙", "丁", "未知演员"],
    actorAliasIndex: createActorAliasIndex(profiles),
    actorTagDefinitions: { "演员定义标签": { id: "x" } },
  });
  assert.equal(meta.rating, 8.5);
  assert.deepEqual(meta.actors, ["甲", "乙"]);
  assert.equal(meta.hiddenActorCount, 2, "丙/丁 折成 +N，未知演员不算演员");
  assert.deepEqual(meta.tags, ["标签一", "标签二", "标签三"]);
  assert.equal(meta.hiddenTagCount, 1);
  assert.match(describeIdleFilmMeta(meta), /评分 8\.5 · 演员 甲、乙 等 4 人 · 标签 标签一 · 标签二 · 标签三 等 4 个/);

  // 演员标签（人工定义的演员标签、演员别名）不算标签，同一个名字不能既当演员又当标签。
  assert.equal(buildIdleFilmMeta({ tags: ["演员定义标签"], actorNames: [], actorAliasIndex: new Map(), actorTagDefinitions: { "演员定义标签": { id: "x" } } }), null);
  assert.equal(buildIdleFilmMeta({ tags: ["  "], actorNames: [], actorAliasIndex: new Map(), actorTagDefinitions: {} }), null);
  const ratingOnly = buildIdleFilmMeta({ rating: 0, tags: [], actorNames: [], actorAliasIndex: new Map(), actorTagDefinitions: {} });
  assert.equal(ratingOnly, null, "什么都没有时不要留一个空壳");
  assert.equal(idleFilmMetaActorLimit, 2);
  assert.equal(idleFilmMetaTagLimit, 3);
});

test("idle clock is wall-clock based and the watchdog only needs the position to change", () => {
  // "已挂"按真实经过时间算：定时器晚到、缓冲、暂停都不影响显示值。
  assert.equal(idleElapsedSeconds(1000, 61000), 60);
  assert.equal(idleElapsedSeconds(1000, 1500), 0.5);
  assert.equal(idleElapsedSeconds(Number.NaN, 61000), 0);
  assert.equal(idleElapsedSeconds(61000, 1000), 0, "时钟倒退不能变成负时长");

  // 看门狗只要求"位置变了"：首次观察算动了；位置落后于片段起点（还在定位/缓冲）也算动了——
  // 旧口径是拿 currentTime 和片段 startTime 比，这种情况会让计时与看门狗一起失灵。
  assert.equal(idlePositionMoved(null, 0), true);
  assert.equal(idlePositionMoved(null, 600), true);
  assert.equal(idlePositionMoved(600, 0.5), true);
  assert.equal(idlePositionMoved(0, 0.02), false);
  assert.equal(idlePositionMoved(0, 0.1), true);
  assert.equal(idlePositionMoved(0.5, 0.5), false);
  assert.equal(idlePositionMoved(10, Number.NaN), false);
});

test("idle feed terminates, includes manual highlights alongside analyzed pool, and never runs analysis or writes exposure", async () => {
  const videos = ["a", "b"].map((id) => ({ id, mediaRootId: "root", name: `${id}.mp4`, relativePath: `${id}.mp4`, size: 1, lastModified: 1, url: `/media/${id}.mp4` }));
  const segment = { fingerprint: videoFingerprint(videos[0]), startTime: 10, endTime: 20, duration: 100, source: "signals", reasons: [], pool: [{ startTime: 10, endTime: 20, source: "signals", reasons: [], score: 1 }] };
  let probes = 0;
  let writes = 0;
  const service = createRecommendationFeedService({
    loadConfig: async () => ({}), loadPlayerStore: async () => ({ videoHighlights: { a: [{ id: "h1", startTime: 40, endTime: 50, updatedAt: 1 }] } }),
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
