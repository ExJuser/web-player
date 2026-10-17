import assert from "node:assert/strict";
import test from "node:test";

import {
  buildHighlightPool,
  choosePoolEntry,
  createAnalysisWindows,
  createBehaviorWindows,
  createHighlightCandidates,
  createRecommendationFeedService,
  diversify,
  interleaveChannels,
  matchesRecommendationFeedFilter,
  mergeExplore,
  parseSubtitleCues,
  rankVideos,
  recallFresh,
  recallHot,
  recallRewatch,
  segmentFeedbackScore,
  selectHighlightWindows,
  selectSegmentPool,
  videoFingerprint,
} from "../server/recommendationFeed.mjs";

const makeVideo = (id, relativePath) => ({
  id,
  name: id,
  relativePath,
  size: 1,
  lastModified: 1,
});

/**
 * 真定时器等待：让路/中断类流程里跑的是真实 setTimeout 的假探针，
 * 光靠 setImmediate 自旋推不动定时器，会得出"什么都没发生"的假结论。
 */
async function waitFor(predicate, { attempts = 200, delayMs = 10 } = {}) {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (await predicate()) return true;
    await new Promise((resolve) => setTimeout(resolve, delayMs));
  }
  return Boolean(await predicate());
}

/** 真正"分析完成"的标志是拿到片段池：兜底行会先写入缓存，按缓存行数等待会提前放行。 */
const countAnalyzed = (recommendationCache) =>
  Object.values(recommendationCache.segments).filter((segment) => segment?.pool?.length).length;

test("parses SRT and hour-less VTT cues for local recommendation analysis", () => {
  const cues = parseSubtitleCues(`WEBVTT

00:02.500 --> 00:04.000
为什么会这样？

2
01:02:03,100 --> 01:02:05,400
原来这就是真相！`);

  assert.deepEqual(cues, [
    { startTime: 2.5, endTime: 4, text: "为什么会这样？" },
    { startTime: 3723.1, endTime: 3725.4, text: "原来这就是真相！" },
  ]);
});

test("blocked tags can be listed and restored instead of silently vanishing forever", async () => {
  const videos = [{
    id: "root:v",
    mediaRootId: "root",
    relativePath: "v.mp4",
    name: "v.mp4",
    size: 1,
    lastModified: 1,
    url: "/media/v.mp4",
  }];
  const settings = { recommendationDismissedTags: ["已屏蔽的标签", "另一个标签"] };
  const segments = {
    "root:v": {
      fingerprint: videoFingerprint(videos[0]),
      startTime: 100,
      endTime: 152,
      duration: 600,
      source: "signals",
      reasons: [],
      pool: [{ startTime: 100, endTime: 152, score: 1, source: "signals", reasons: [] }],
    },
  };
  const feedback = { "root:v": { dismissed: true, updatedAt: 1 } };
  const service = createRecommendationFeedService({
    loadConfig: async () => ({}),
    loadPlayerStore: async () => ({}),
    loadRecommendationStore: async () => ({
      loadRecommendationCache: () => ({ segments, feedback }),
      saveRecommendationSegment: () => undefined,
      saveRecommendationFeedback: (videoId, value) => { feedback[videoId] = value; },
      settings,
      setSettingValue: (_scope, key, value) => { settings[key] = value; },
    }),
    resolveMediaPath: () => "",
    resolveVideoPath: () => "",
    runProcess: async () => "",
    scanMediaRoots: async () => ({
      roots: [{ root: { id: "root", label: "Anime" } }],
      videos,
      subtitles: [],
    }),
  });

  const blocked = await service.listBlocked();
  assert.deepEqual(blocked.tags, ["已屏蔽的标签", "另一个标签"]);
  assert.deepEqual(blocked.videoIds, ["root:v"], "单片屏蔽也要能列出来");

  const restored = await service.restoreBlocked({ tags: ["已屏蔽的标签"], videoId: "root:v" });
  assert.deepEqual(restored.restoredTags, ["已屏蔽的标签"]);
  assert.deepEqual(settings.recommendationDismissedTags, ["另一个标签"]);
  assert.equal(feedback["root:v"].dismissed, undefined, "恢复后不应再被当成屏蔽");
  // 恢复后影片重新进入推荐流。
  const feed = await service.getFeed({ mode: "anime", limit: 1 });
  assert.equal(feed.items.length, 1);

  await assert.rejects(service.restoreBlocked({}), /缺少要恢复的标签或影片/);
});

test("returns cold feed fallbacks without waiting for ffprobe and limits background probes", async () => {
  let probeCalls = 0;
  const videos = Array.from({ length: 3 }, (_, index) => ({
    id: `root:video-${index}`,
    mediaRootId: "root",
    relativePath: `video-${index}.mp4`,
    name: `video-${index}.mp4`,
    size: 100 + index,
    lastModified: 1000,
    url: `/media/video-${index}.mp4`,
  }));
  const recommendationCache = { segments: {}, feedback: {} };
  const recommendationStore = {
    loadRecommendationCache: () => recommendationCache,
    saveRecommendationSegment: (videoId, segment) => { recommendationCache.segments[videoId] = segment; },
  };
  const service = createRecommendationFeedService({
    loadConfig: async () => ({}),
    loadPlayerStore: async () => ({}),
    loadRecommendationStore: async () => recommendationStore,
    resolveMediaPath: () => "",
    resolveVideoPath: (_config, _rootId, relativePath) => relativePath,
    runProcess: async (command) => {
      if (command === "ffprobe") {
        probeCalls += 1;
        await new Promise(() => {});
      }
      return "";
    },
    scanMediaRoots: async () => ({
      roots: [{ root: { id: "root", label: "Anime" } }],
      videos,
      subtitles: [],
    }),
  });

  const feed = await service.getFeed({ mode: "anime", limit: 3 });

  assert.equal(feed.items.length, 3);
  assert.ok(feed.items.every((item) => item.source === "fallback" && item.duration === 0));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(probeCalls, 2, "后台探针并发必须封顶在 2 路：刷片分析不该把整机 CPU 占满");
});

test("cold feed falls back to a mid-video window when progress records the duration", async () => {
  const videos = [{
    id: "root:v",
    mediaRootId: "root",
    relativePath: "v.mp4",
    name: "v.mp4",
    size: 1,
    lastModified: 1,
    url: "/media/v.mp4",
  }];
  const recommendationCache = { segments: {}, feedback: {} };
  const recommendationStore = {
    loadRecommendationCache: () => recommendationCache,
    saveRecommendationSegment: (videoId, segment) => { recommendationCache.segments[videoId] = segment; },
  };
  const service = createRecommendationFeedService({
    loadConfig: async () => ({}),
    loadPlayerStore: async () => ({ items: { "root:v": { currentTime: 100, duration: 3600, completed: false } } }),
    loadRecommendationStore: async () => recommendationStore,
    resolveMediaPath: () => "",
    resolveVideoPath: () => "",
    runProcess: async () => "",
    scanMediaRoots: async () => ({
      roots: [{ root: { id: "root", label: "Anime" } }],
      videos,
      subtitles: [],
    }),
  });

  const feed = await service.getFeed({ mode: "anime", limit: 1 });
  const item = feed.items[0];

  assert.equal(item.source, "fallback");
  assert.equal(item.duration, 3600);
  assert.ok(item.startTime > 0, "兜底不应从片头开始");
  assert.ok(item.endTime > item.startTime && item.endTime <= 3600, "兜底窗口应在时长范围内");
  assert.ok(item.startTime < 3600 * 0.8, "兜底应落在影片中前段");
});

test("feed pagination starts a new round with alternate segments after all videos were shown", async () => {
  const videos = Array.from({ length: 10 }, (_, index) => ({
    id: `root:v${index}`,
    mediaRootId: "root",
    relativePath: `v${index}.mp4`,
    name: `v${index}.mp4`,
    size: 1,
    lastModified: 1,
    url: `/media/v${index}.mp4`,
  }));
  // 每部影片都有 3 段互不相邻的片段池，第二轮的同一部影片必须换到池中另一段。
  const windows = [{ startTime: 30, endTime: 82 }, { startTime: 300, endTime: 352 }, { startTime: 600, endTime: 652 }];
  const segments = Object.fromEntries(videos.map((video) => [video.id, {
    fingerprint: videoFingerprint(video),
    ...windows[0],
    duration: 720,
    source: "signals",
    reasons: ["主片段"],
    pool: windows.map((window, index) => ({ ...window, score: 1 - index * 0.1, source: "signals", reasons: [`第 ${index + 1} 段`] })),
  }]));
  const recommendationStore = {
    loadRecommendationCache: () => ({ segments, feedback: {} }),
    saveRecommendationSegment: () => undefined,
  };
  const service = createRecommendationFeedService({
    loadConfig: async () => ({}),
    loadPlayerStore: async () => ({}),
    loadRecommendationStore: async () => recommendationStore,
    resolveMediaPath: () => "",
    resolveVideoPath: () => "",
    runProcess: async () => "",
    scanMediaRoots: async () => ({
      roots: [{ root: { id: "root", label: "Anime" } }],
      videos,
      subtitles: [],
    }),
  });

  const firstPage = await service.getFeed({ mode: "anime", limit: 8, seed: "session" });
  const secondPage = await service.getFeed({ mode: "anime", cursor: firstPage.nextCursor, limit: 8, seed: "session" });
  const videoIds = [...firstPage.items, ...secondPage.items].map((item) => item.videoId);

  assert.equal(firstPage.items.length, 8);
  assert.equal(secondPage.items.length, 8);
  assert.equal(secondPage.nextCursor, "16");
  assert.equal(new Set(videoIds.slice(0, videos.length)).size, videos.length);
  const firstRound = new Map(firstPage.items.map((item) => [item.videoId, item.startTime]));
  for (const item of secondPage.items) {
    const previousStart = firstRound.get(item.videoId);
    if (previousStart === undefined) continue;
    assert.notEqual(item.startTime, previousStart, "第二轮同一部影片必须换一段，不能重复上一轮的片段");
  }
  assert.ok([...firstPage.items, ...secondPage.items].every((item) => item.segmentCount === 3), "片段池大小应随条目下发");
});

test("feed rotates to another pool segment when the window was played before", async () => {
  const now = Date.now();
  const videos = [{
    id: "root:v",
    mediaRootId: "root",
    relativePath: "v.mp4",
    name: "v.mp4",
    size: 1,
    lastModified: 1,
    url: "/media/v.mp4",
  }];
  const segments = {
    "root:v": {
      fingerprint: videoFingerprint(videos[0]),
      startTime: 120,
      endTime: 172,
      duration: 600,
      source: "signals",
      reasons: [],
      pool: [
        { startTime: 120, endTime: 172, score: 0.9, source: "signals", reasons: ["A"] },
        { startTime: 300, endTime: 352, score: 0.8, source: "signals", reasons: ["B"] },
      ],
    },
  };
  const feedback = {
    // 两个候选里只有一个播过（300s 起）：无论 seed 把起始位置算到哪，都应改播没播过的第 1 段。
    "root:v": { segmentEvents: [{ t: 300, a: "complete", at: now - 3600_000 }] },
  };
  const service = createRecommendationFeedService({
    loadConfig: async () => ({}),
    loadPlayerStore: async () => ({}),
    loadRecommendationStore: async () => ({ loadRecommendationCache: () => ({ segments, feedback }), saveRecommendationSegment: () => undefined }),
    resolveMediaPath: () => "",
    resolveVideoPath: () => "",
    runProcess: async () => "",
    scanMediaRoots: async () => ({
      roots: [{ root: { id: "root", label: "Anime" } }],
      videos,
      subtitles: [],
    }),
  });

  const feed = await service.getFeed({ mode: "anime", limit: 1, seed: "session-x" });
  assert.equal(feed.items[0].startTime, 120, "最近播过的窗口应被避开");
  assert.equal(feed.items[0].segmentIndex, 0);
});

test("feed never repeats a window already played in the same session", async () => {
  const videos = [{
    id: "root:v",
    mediaRootId: "root",
    relativePath: "v.mp4",
    name: "v.mp4",
    size: 1,
    lastModified: 1,
    url: "/media/v.mp4",
  }];
  const pool = [
    { startTime: 120, endTime: 172, score: 0.9, source: "signals", reasons: ["A"] },
    { startTime: 300, endTime: 352, score: 0.8, source: "signals", reasons: ["B"] },
    { startTime: 480, endTime: 532, score: 0.7, source: "signals", reasons: ["C"] },
  ];
  const segments = {
    "root:v": { fingerprint: videoFingerprint(videos[0]), startTime: 120, endTime: 172, duration: 600, source: "signals", reasons: [], pool },
  };
  const feedback = {};
  const service = createRecommendationFeedService({
    loadConfig: async () => ({}),
    loadPlayerStore: async () => ({}),
    loadRecommendationStore: async () => ({
      loadRecommendationCache: () => ({ segments, feedback }),
      saveRecommendationSegment: () => undefined,
      saveRecommendationFeedback: () => undefined,
    }),
    resolveMediaPath: () => "",
    resolveVideoPath: () => "",
    runProcess: async () => "",
    scanMediaRoots: async () => ({
      roots: [{ root: { id: "root", label: "Anime" } }],
      videos,
      subtitles: [],
    }),
  });

  // 模拟一个影片少到会循环推荐的会话：每轮播出后按客户端行为登记反馈，下一轮必须换一段。
  const seen = [];
  for (let round = 0; round < 3; round += 1) {
    const feed = await service.getFeed({ mode: "anime", limit: 1, cursor: String(round), seed: "session-y" });
    const item = feed.items[0];
    seen.push(item.startTime);
    await service.recordFeedback({ videoId: item.videoId, action: "skip", startTime: item.startTime });
  }
  assert.equal(new Set(seen).size, 3, `同一会话内不应重复同一段: ${seen.join(",")}`);
});

test("createAnalysisWindows spreads candidates over the whole film instead of a few fixed positions", () => {
  assert.deepEqual(createAnalysisWindows(0), []);
  const duration = 1440;
  const windows = createAnalysisWindows(duration, "root:v");
  assert.ok(windows.length >= 8, `短集也应产出足够的候选窗口: ${windows.length}`);
  assert.ok(windows.every((window) => window.endTime > window.startTime && window.endTime <= duration), "窗口不得越界");
  const positions = windows.map((window) => window.startTime / duration);
  for (let index = 1; index < positions.length; index += 1) {
    assert.ok(positions[index] > positions[index - 1], "候选窗口应按时间升序且互不重叠");
  }
  for (let index = 1; index < windows.length; index += 1) {
    assert.ok(windows[index].startTime >= windows[index - 1].endTime, "候选窗口之间不得重叠，否则白跑一遍 ffmpeg");
  }
  assert.ok(positions[0] < 0.15 && positions.at(-1) > 0.8, `候选应覆盖全片: ${positions.map((value) => value.toFixed(2)).join(",")}`);
  // 短片同样不能出现窗口重叠（旧公式在短片里会让窗口互相覆盖）。
  for (const shortDuration of [60, 120, 300, 600]) {
    const shortWindows = createAnalysisWindows(shortDuration, "root:short");
    assert.ok(shortWindows.length >= 1);
    for (let index = 1; index < shortWindows.length; index += 1) {
      assert.ok(shortWindows[index].startTime >= shortWindows[index - 1].endTime, `${shortDuration}s 影片的候选窗口不得重叠`);
    }
    assert.ok(shortWindows.every((window) => window.endTime <= shortDuration), `${shortDuration}s 影片的候选窗口不得越界`);
  }
  // 旧实现只有 4 个固定位置；这里要求不再出现"整片只有 4 个候选槽位"的退化。
  const longFilm = createAnalysisWindows(3 * 60 * 60, "root:v");
  assert.ok(longFilm.length > 4, "长片同样应有多于旧实现 4 个槽位的候选");
  const other = createAnalysisWindows(duration, "root:other");
  assert.notDeepEqual(
    windows.map((window) => Math.round(window.startTime)),
    other.map((window) => Math.round(window.startTime)),
    "不同影片的候选窗口不应在同样的绝对时间点对齐",
  );
});

test("createAnalysisWindows scales the candidate count to what the segment pool can hold", () => {
  // 池内片段相隔片长 1/6，超长影片真正装得下的段数有限，候选窗口不必铺满上限——
  // 每个候选窗口都要解码一次，这一步直接决定后台升级要跑多久。
  for (const [testDuration, expectedMax] of [[1440, 8], [7200, 10], [4 * 60 * 60, 10]]) {
    const windows = createAnalysisWindows(testDuration, "root:v");
    assert.ok(windows.length <= expectedMax, `${testDuration}s 影片的候选窗口应控制在 ${expectedMax} 个以内，实际 ${windows.length}`);
    assert.ok(windows.length >= 8, `${testDuration}s 影片的候选窗口不应少于 8 个，实际 ${windows.length}`);
    assert.ok(windows.every((window) => window.endTime - window.startTime <= 90 + 1e-6), "单个候选窗口不应超过片段时长上限");
  }
});

test("background analysis probes only the head of each candidate window", async () => {
  const video = {
    id: "root:v",
    mediaRootId: "root",
    relativePath: "v.mp4",
    name: "v.mp4",
    size: 1,
    lastModified: 1,
    url: "/media/v.mp4",
  };
  const ffmpegArgs = [];
  const recommendationCache = { segments: {}, feedback: {} };
  const service = createRecommendationFeedService({
    loadConfig: async () => ({}),
    loadPlayerStore: async () => ({}),
    loadRecommendationStore: async () => ({
      loadRecommendationCache: () => recommendationCache,
      saveRecommendationSegment: (videoId, segment) => { recommendationCache.segments[videoId] = segment; },
    }),
    resolveMediaPath: () => "",
    resolveVideoPath: () => "",
    runProcess: async (command, args, options) => {
      if (command === "ffprobe") {
        return JSON.stringify({ format: { duration: "1440" }, streams: [{ codec_type: "video" }, { codec_type: "audio" }] });
      }
      ffmpegArgs.push(args);
      options?.onStderr?.(Buffer.from("frame:0 pts:0 pts_time:0\nlavfi.scene_score=0.600000\nmean_volume: -18.0 dB\n"));
      return "";
    },
    scanMediaRoots: async () => ({
      roots: [{ root: { id: "root", label: "Anime" } }],
      videos: [video],
      subtitles: [],
    }),
  });

  await service.getFeed({ mode: "anime", limit: 1 });
  for (let turn = 0; turn < 50 && !recommendationCache.segments[video.id]?.pool; turn += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }

  assert.ok(ffmpegArgs.length >= 8, `每个候选窗口各跑一次 ffmpeg: ${ffmpegArgs.length}`);
  for (const args of ffmpegArgs) {
    const probeSeconds = Number(args[args.indexOf("-t") + 1]);
    assert.equal(probeSeconds, 30, "探针只解码窗口前 30 秒：fps/scale 过滤器在解码之后，窗口越长越贵");
  }
  const pool = recommendationCache.segments[video.id].pool;
  assert.ok(pool.every((entry) => Math.abs(entry.endTime - entry.startTime - 90) < 1e-6), "实际播出的片段仍按完整窗口长度，不受探针截断影响");
});

test("analysis progress counts only results produced by the current analyzer", async () => {
  const videos = ["root:current", "root:stale", "root:broken"].map((id) => ({
    id,
    mediaRootId: "root",
    relativePath: `${id}.mp4`,
    name: `${id}.mp4`,
    size: 1,
    lastModified: 1,
    url: `/media/${id}.mp4`,
  }));
  const segments = {
    "root:current": {
      fingerprint: videoFingerprint(videos[0]),
      startTime: 100,
      endTime: 152,
      duration: 600,
      source: "signals",
      reasons: [],
      pool: [{ startTime: 100, endTime: 152, score: 1, source: "signals", reasons: [] }],
    },
    // 旧分析器版本产出的结果：没有片段池，用户拿不到本次修复的效果，必须算"待升级"。
    "root:stale": { fingerprint: "root:stale|1|1|2", startTime: 200, endTime: 252, duration: 600, source: "signals", reasons: [] },
    "root:broken": {
      fingerprint: "root:broken|1|1|2",
      analysisFailedAt: Date.now(),
      analysisError: "spawn EPERM",
    },
  };
  const service = createRecommendationFeedService({
    loadConfig: async () => ({}),
    loadPlayerStore: async () => ({}),
    loadRecommendationStore: async () => ({ loadRecommendationCache: () => ({ segments, feedback: {} }), saveRecommendationSegment: () => undefined }),
    resolveMediaPath: () => "",
    resolveVideoPath: () => "",
    runProcess: async () => { await new Promise(() => {}); return ""; },
    scanMediaRoots: async () => ({
      roots: [{ root: { id: "root", label: "Anime" } }],
      videos,
      subtitles: [],
    }),
  });

  const status = await service.getStatus();
  assert.equal(status.analyzed, 1, "只有当前分析器版本的结果算已完成");
  assert.equal(status.outdated, 1, "旧版本结果必须算待升级，否则进度虚高且不动");
  assert.equal(status.failed, 1, "失败待重试的影片单独计数");

  const feed = await service.getFeed({ mode: "anime", limit: 3 });
  assert.equal(feed.analysis.analyzed, 1);
  assert.equal(feed.analysis.outdated, 1);
  assert.equal(feed.analysis.failed, 1);
});

test("getFeed only queues the current page and never starts a library-wide upgrade", async () => {
  const videos = Array.from({ length: 7 }, (_unused, index) => ({
    id: `root:v${index}`,
    mediaRootId: "root",
    relativePath: `v${index}.mp4`,
    name: `v${index}.mp4`,
    size: 1,
    lastModified: 1,
    url: `/media/v${index}.mp4`,
  }));
  const recommendationCache = { segments: {}, feedback: {} };
  const probedPaths = new Set();
  const service = createRecommendationFeedService({
    loadConfig: async () => ({}),
    loadPlayerStore: async () => ({}),
    loadRecommendationStore: async () => ({
      loadRecommendationCache: () => recommendationCache,
      saveRecommendationSegment: (videoId, segment) => { recommendationCache.segments[videoId] = segment; },
    }),
    resolveMediaPath: () => "",
    resolveVideoPath: (_config, _rootId, relativePath) => relativePath,
    runProcess: async (command, args, options) => {
      if (command === "ffprobe") {
        probedPaths.add(args.at(-1));
        return JSON.stringify({ format: { duration: "1440" }, streams: [{ codec_type: "video" }, { codec_type: "audio" }] });
      }
      options?.onStderr?.(Buffer.from("lavfi.scene_score=0.600000\n"));
      return "";
    },
    scanMediaRoots: async () => ({
      roots: [{ root: { id: "root", label: "Anime" } }],
      videos,
      subtitles: [],
    }),
  });

  // 打开刷片页（limit 1 = 当前页只有一部）：只该分析这一部。
  await service.getFeed({ mode: "anime", limit: 1 });
  for (let turn = 0; turn < 200 && countAnalyzed(recommendationCache) < 1; turn += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
  for (let turn = 0; turn < 50; turn += 1) await new Promise((resolve) => setImmediate(resolve));
  assert.equal(probedPaths.size, 1, "打开刷片页不应触发全库分析（几百部影片的 ffmpeg 重算必须由用户显式发起）");
  const status = await service.getStatus();
  assert.equal(status.outdated, videos.length - 1, "没轮到的那几部仍应算作待升级，界面才能提示可以显式升级");
  assert.equal(status.upgrade, null, "没有显式发起升级时不该存在升级列表");
});

test("startLibraryUpgrade analyzes the whole library after the current page is done", async () => {
  const videos = Array.from({ length: 7 }, (_unused, index) => ({
    id: `root:v${index}`,
    mediaRootId: "root",
    relativePath: `v${index}.mp4`,
    name: `v${index}.mp4`,
    size: 1,
    lastModified: 1,
    url: `/media/v${index}.mp4`,
  }));
  const recommendationCache = { segments: {}, feedback: {} };
  const probedPaths = new Set();
  const service = createRecommendationFeedService({
    loadConfig: async () => ({}),
    loadPlayerStore: async () => ({}),
    loadRecommendationStore: async () => ({
      loadRecommendationCache: () => recommendationCache,
      saveRecommendationSegment: (videoId, segment) => { recommendationCache.segments[videoId] = segment; },
    }),
    resolveMediaPath: () => "",
    resolveVideoPath: (_config, _rootId, relativePath) => relativePath,
    runProcess: async (command, args, options) => {
      if (command === "ffprobe") {
        probedPaths.add(args.at(-1));
        return JSON.stringify({ format: { duration: "1440" }, streams: [{ codec_type: "video" }, { codec_type: "audio" }] });
      }
      options?.onStderr?.(Buffer.from("lavfi.scene_score=0.600000\nmean_volume: -18.0 dB\n"));
      return "";
    },
    scanMediaRoots: async () => ({
      roots: [{ root: { id: "root", label: "Anime" } }],
      videos,
      subtitles: [],
    }),
  });

  // 只请求 1 条（当前页只有一部），显式升级后升级列表必须把剩下 6 部也分析完。
  await service.getFeed({ mode: "anime", limit: 1 });
  const started = await service.startLibraryUpgrade({ mode: "anime" });
  // 当前页那一部可能还在分析中，因此也会出现在升级列表里；queuedVideoIds 会去重，不会重复分析。
  assert.equal(started.total, videos.length, "显式升级应覆盖全库还没拿到结果的影片");
  for (let turn = 0; turn < 400 && countAnalyzed(recommendationCache) < videos.length; turn += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }

  assert.equal(probedPaths.size, videos.length, `全库都应被分析: ${probedPaths.size}/${videos.length}`);
  assert.ok(videos.every((video) => recommendationCache.segments[video.id]?.pool?.length), "每部影片都应拿到片段池");
  const status = await service.getStatus();
  assert.equal(status.analyzed, videos.length);
  assert.equal(status.outdated, 0);
  assert.equal(status.queued, 0, "升级完成后不应留下待处理项");
  assert.equal(status.upgrade, null, "升级跑完后不应再挂着升级列表");
});

test("upgrade progress counts finished videos instead of dispatched ones", async () => {
  const videos = Array.from({ length: 7 }, (_unused, index) => ({
    id: `root:v${index}`,
    mediaRootId: "root",
    relativePath: `v${index}.mp4`,
    name: `v${index}.mp4`,
    size: 1,
    lastModified: 1,
    url: `/media/v${index}.mp4`,
  }));
  const recommendationCache = { segments: {}, feedback: {} };
  let releaseProbes = () => {};
  const gate = new Promise((resolve) => { releaseProbes = resolve; });
  let isGated = true;
  const service = createRecommendationFeedService({
    loadConfig: async () => ({}),
    loadPlayerStore: async () => ({}),
    loadRecommendationStore: async () => ({
      loadRecommendationCache: () => recommendationCache,
      saveRecommendationSegment: (videoId, segment) => { recommendationCache.segments[videoId] = segment; },
    }),
    resolveMediaPath: () => "",
    resolveVideoPath: (_config, _rootId, relativePath) => relativePath,
    runProcess: async (command, _args, options) => {
      if (command === "ffprobe") {
        return JSON.stringify({ format: { duration: "1440" }, streams: [{ codec_type: "video" }] });
      }
      // 把第一批探针停在半路，好在"正在分析、但一部都还没处理完"的时刻观察状态。
      if (isGated) await gate;
      options?.onStderr?.(Buffer.from("lavfi.scene_score=0.600000\n"));
      return "";
    },
    scanMediaRoots: async () => ({
      roots: [{ root: { id: "root", label: "Anime" } }],
      videos,
      subtitles: [],
    }),
  });

  const started = await service.startLibraryUpgrade({ mode: "anime" });
  assert.equal(started.upgrade.total, videos.length);
  for (let turn = 0; turn < 20; turn += 1) await new Promise((resolve) => setImmediate(resolve));

  const midFlight = await service.getStatus();
  assert.equal(midFlight.analyzing, true);
  assert.equal(midFlight.active.length, 2, "并发上限 2");
  // 旧口径用"已派发数"当分子，这一刻会显示 done=6/7，看起来像已经做完 6 部，其实一部都没完成。
  assert.equal(midFlight.upgrade.done, 0, "进度分子只能统计真正处理完的影片");
  assert.ok(midFlight.queued > 0);

  isGated = false;
  releaseProbes();
  for (let turn = 0; turn < 400 && countAnalyzed(recommendationCache) < videos.length; turn += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }

  const finished = await service.getStatus();
  assert.equal(finished.analyzed, videos.length);
  assert.equal(finished.upgrade, null, "全部处理完才收起升级状态");
});

test("pausing interrupts in-flight probes without marking videos as failed, and resume finishes the sweep", async () => {
  const videos = Array.from({ length: 6 }, (_unused, index) => ({
    id: `root:v${index}`,
    mediaRootId: "root",
    relativePath: `v${index}.mp4`,
    name: `v${index}.mp4`,
    size: 1,
    lastModified: 1,
    url: `/media/v${index}.mp4`,
  }));
  const recommendationCache = { segments: {}, feedback: {} };
  const startedProbes = [];
  let abortedProbes = 0;
  const service = createRecommendationFeedService({
    loadConfig: async () => ({}),
    loadPlayerStore: async () => ({}),
    loadRecommendationStore: async () => ({
      loadRecommendationCache: () => recommendationCache,
      saveRecommendationSegment: (videoId, segment) => { recommendationCache.segments[videoId] = segment; },
    }),
    resolveMediaPath: () => "",
    resolveVideoPath: (_config, _rootId, relativePath) => relativePath,
    runProcess: async (command, args, options) => {
      if (command === "ffprobe") {
        return JSON.stringify({ format: { duration: "1440" }, streams: [{ codec_type: "video" }] });
      }
      startedProbes.push(args.at(-1));
      // 每个探针都"跑很久"，好让测试在真正完成分析前按下暂停。
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, 5);
        options?.signal?.addEventListener("abort", () => {
          abortedProbes += 1;
          clearTimeout(timer);
          resolve();
        }, { once: true });
      });
      // 被中断的 ffmpeg 不会打出任何 scene_score，正是旧实现会把它记成"分析失败"的场景。
      if (!options?.signal?.aborted) options?.onStderr?.(Buffer.from("lavfi.scene_score=0.600000\n"));
      return "";
    },
    scanMediaRoots: async () => ({
      roots: [{ root: { id: "root", label: "Anime" } }],
      videos,
      subtitles: [],
    }),
  });

  await service.startLibraryUpgrade({ mode: "anime" });
  await waitFor(() => startedProbes.length >= 2);
  const paused = await service.pauseAnalyses();
  assert.equal(paused.paused, true, "暂停状态必须能在状态接口里看到");
  assert.ok(abortedProbes > 0, "暂停必须中断正在跑的探针，而不是只不再开新的");

  await waitFor(() => false, { attempts: 3, delayMs: 5 });
  assert.equal((await service.getStatus()).failed, 0, "暂停造成的中断不能记成分析失败（否则会进 1 小时退避）");
  const analyzedWhilePaused = Object.values(recommendationCache.segments).filter((segment) => segment?.pool?.length).length;
  assert.equal(analyzedWhilePaused, 0, "暂停期间不应有影片被标成已分析");

  await service.resumeAnalyses();
  await waitFor(() => countAnalyzed(recommendationCache) >= videos.length);
  const status = await service.getStatus();
  assert.equal(status.paused, false);
  assert.equal(status.outdated, 0, "恢复后升级列表应继续跑完");
  assert.equal(status.analyzed, videos.length);
});

test("cancelling drops the queue and the upgrade list for good", async () => {
  const videos = Array.from({ length: 6 }, (_unused, index) => ({
    id: `root:v${index}`,
    mediaRootId: "root",
    relativePath: `v${index}.mp4`,
    name: `v${index}.mp4`,
    size: 1,
    lastModified: 1,
    url: `/media/v${index}.mp4`,
  }));
  const recommendationCache = { segments: {}, feedback: {} };
  let ffmpegCalls = 0;
  const service = createRecommendationFeedService({
    loadConfig: async () => ({}),
    loadPlayerStore: async () => ({}),
    loadRecommendationStore: async () => ({
      loadRecommendationCache: () => recommendationCache,
      saveRecommendationSegment: (videoId, segment) => { recommendationCache.segments[videoId] = segment; },
    }),
    resolveMediaPath: () => "",
    resolveVideoPath: (_config, _rootId, relativePath) => relativePath,
    runProcess: async (command, _args, options) => {
      if (command === "ffprobe") {
        return JSON.stringify({ format: { duration: "1440" }, streams: [{ codec_type: "video" }] });
      }
      ffmpegCalls += 1;
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, 5);
        options?.signal?.addEventListener("abort", () => { clearTimeout(timer); resolve(); }, { once: true });
      });
      if (!options?.signal?.aborted) options?.onStderr?.(Buffer.from("lavfi.scene_score=0.600000\n"));
      return "";
    },
    scanMediaRoots: async () => ({
      roots: [{ root: { id: "root", label: "Anime" } }],
      videos,
      subtitles: [],
    }),
  });

  await service.startLibraryUpgrade({ mode: "anime" });
  await waitFor(() => ffmpegCalls >= 1, { attempts: 50, delayMs: 5 });
  const cancelled = await service.cancelAnalyses();
  assert.equal(cancelled.queued, 0, "取消后不该再留着待处理项");
  assert.equal(cancelled.upgrade, null, "取消后升级列表必须一并丢弃");
  assert.equal(cancelled.analyzing, false);

  const callsAtCancel = ffmpegCalls;
  await waitFor(() => false, { attempts: 3, delayMs: 5 });
  await waitFor(() => false, { attempts: 5, delayMs: 10 });
  assert.equal(ffmpegCalls, callsAtCancel, "取消后被中断的影片不能自己再排回队列继续烧 CPU");
  assert.equal((await service.getStatus()).queued, 0);
  assert.equal((await service.getStatus()).outdated, videos.length, "取消的影片仍算待升级，用户重新发起时才有提示");
});

test("a playback heartbeat only defers the library-wide upgrade, not the current page", async () => {
  const videos = Array.from({ length: 5 }, (_unused, index) => ({
    id: `root:v${index}`,
    mediaRootId: "root",
    relativePath: `v${index}.mp4`,
    name: `v${index}.mp4`,
    size: 1,
    lastModified: 1,
    url: `/media/v${index}.mp4`,
  }));
  const recommendationCache = { segments: {}, feedback: {} };
  const probedPaths = new Set();
  let isPlaying = false;
  let enhancementActive = false;
  const service = createRecommendationFeedService({
    loadConfig: async () => ({}),
    loadPlayerStore: async () => ({}),
    loadRecommendationStore: async () => ({
      loadRecommendationCache: () => recommendationCache,
      saveRecommendationSegment: (videoId, segment) => { recommendationCache.segments[videoId] = segment; },
    }),
    resolveMediaPath: () => "",
    resolveVideoPath: (_config, _rootId, relativePath) => relativePath,
    isPlaybackActive: () => isPlaying,
    isEnhancementActive: () => enhancementActive,
    runProcess: async (command, args, options) => {
      if (command === "ffprobe") {
        probedPaths.add(args.at(-1));
        return JSON.stringify({ format: { duration: "1440" }, streams: [{ codec_type: "video" }] });
      }
      options?.onStderr?.(Buffer.from("lavfi.scene_score=0.600000\n"));
      return "";
    },
    scanMediaRoots: async () => ({
      roots: [{ root: { id: "root", label: "Anime" } }],
      videos,
      subtitles: [],
    }),
  });

  enhancementActive = true;
  isPlaying = true;
  // 正在播放：全库升级先让路……
  const started = await service.startLibraryUpgrade({ mode: "anime" });
  assert.equal(started.yieldReason, "cast-enhancement", "投屏增强优先，并在状态里说明原因");
  assert.equal(started.analyzing, false, "让路期间不该再开新的 ffmpeg");
  await waitFor(() => false, { attempts: 3, delayMs: 5 });
  assert.equal(probedPaths.size, 0, "投屏增强中不该跑全库升级探针");

  enhancementActive = false;
  await service.resumeAnalyses();
  assert.equal((await service.getStatus()).yieldReason, "playback", "增强结束但仍在播放时继续按播放心跳让路");

  // ……但当前页是用户此刻在等的那几部，照常分析。
  await service.getFeed({ mode: "anime", limit: 1 });
  await waitFor(() => probedPaths.size >= 1);
  assert.equal(probedPaths.size, 1, "播放中也要保证当前页能拿到正式片段");

  // 停止播放后升级继续。
  isPlaying = false;
  await service.resumeAnalyses();
  await waitFor(() => countAnalyzed(recommendationCache) >= videos.length);
  assert.equal((await service.getStatus()).outdated, 0, "播放结束后升级应继续跑完");
});

test("a stopped playback report resumes the library-wide upgrade without waiting for the yield retry", async () => {
  const videos = Array.from({ length: 3 }, (_unused, index) => ({
    id: `root:s${index}`,
    mediaRootId: "root",
    relativePath: `s${index}.mp4`,
    name: `s${index}.mp4`,
    size: 1,
    lastModified: 1,
    url: `/media/s${index}.mp4`,
  }));
  const recommendationCache = { segments: {}, feedback: {} };
  const probedPaths = new Set();
  let isPlaying = true;
  const service = createRecommendationFeedService({
    loadConfig: async () => ({}),
    loadPlayerStore: async () => ({}),
    loadRecommendationStore: async () => ({
      loadRecommendationCache: () => recommendationCache,
      saveRecommendationSegment: (videoId, segment) => { recommendationCache.segments[videoId] = segment; },
    }),
    resolveMediaPath: () => "",
    resolveVideoPath: (_config, _rootId, relativePath) => relativePath,
    isPlaybackActive: () => isPlaying,
    runProcess: async (command, args, options) => {
      if (command === "ffprobe") {
        probedPaths.add(args.at(-1));
        return JSON.stringify({ format: { duration: "1440" }, streams: [{ codec_type: "video" }] });
      }
      // 探针要拿到画面样本才算分析成功（没有样本会被判成"解不开"）。
      options?.onStderr?.(Buffer.from("lavfi.scene_score=0.600000\n"));
      return "";
    },
    scanMediaRoots: async () => ({
      roots: [{ root: { id: "root", label: "Anime" } }],
      videos,
      subtitles: [],
    }),
  });

  await service.startLibraryUpgrade({ mode: "anime" });
  await waitFor(() => false, { attempts: 3, delayMs: 5 });
  assert.equal(probedPaths.size, 0, "播放中全库升级先让路");
  assert.equal((await service.getStatus()).yieldReason, "playback");

  // 客户端报"停止播放"（暂停、退出播放器、挂机暂停都会报）：必须立刻接着跑，
  // 不能干等 20 秒的让路重试——界面那行"停止播放后继续"就是靠这个立刻兑现。
  isPlaying = false;
  await service.handlePlaybackActivity(false);
  await waitFor(() => countAnalyzed(recommendationCache) >= videos.length);
  assert.equal(countAnalyzed(recommendationCache), videos.length, "停止播放后升级应立刻继续并跑完");
  assert.equal((await service.getStatus()).yieldReason, "");
});

test("a video whose probes never produce picture data is failed, not marked analyzed", async () => {
  const video = {
    id: "root:v",
    mediaRootId: "root",
    relativePath: "v.mp4",
    name: "v.mp4",
    size: 1,
    lastModified: 1,
    url: "/media/v.mp4",
  };
  const recommendationCache = { segments: {}, feedback: {} };
  const service = createRecommendationFeedService({
    loadConfig: async () => ({}),
    loadPlayerStore: async () => ({}),
    loadRecommendationStore: async () => ({
      loadRecommendationCache: () => recommendationCache,
      saveRecommendationSegment: (videoId, segment) => { recommendationCache.segments[videoId] = segment; },
    }),
    resolveMediaPath: () => "",
    resolveVideoPath: () => "",
    runProcess: async (command, _args, options) => {
      if (command === "ffprobe") {
        return JSON.stringify({ format: { duration: "1440" }, streams: [{ codec_type: "video" }, { codec_type: "audio" }] });
      }
      // ffmpeg "跑完了"但没有任何 scene_score 样本：等价于解码失败/输出格式不符。
      options?.onStderr?.(Buffer.from("some unrelated ffmpeg banner output\n"));
      return "";
    },
    scanMediaRoots: async () => ({
      roots: [{ root: { id: "root", label: "Anime" } }],
      videos: [video],
      subtitles: [],
    }),
  });

  await service.getFeed({ mode: "anime", limit: 1 });
  for (let turn = 0; turn < 50 && !recommendationCache.segments[video.id]?.analysisFailedAt; turn += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }

  const stored = recommendationCache.segments[video.id];
  assert.ok(stored?.analysisFailedAt, "拿不到画面数据的分析必须记失败，而不是产出一个零分片段池冒充'已完成'");
  assert.ok(!stored.pool, "失败的分析不得留下片段池");
  assert.match(stored.analysisError, /信号提取失败/);
  const status = await service.getStatus();
  assert.equal(status.analyzed, 0);
  assert.equal(status.failed, 1);
});

test("videos in media roots the server cannot read are skipped and reported instead of retried forever", async () => {
  const videos = [
    { id: "root:a", mediaRootId: "root", relativePath: "a.mp4", name: "a.mp4", size: 1, lastModified: 1, url: "/media/a.mp4" },
    { id: "browser:b", mediaRootId: "browser", relativePath: "b.mp4", name: "b.mp4", size: 1, lastModified: 1, url: "/media/b.mp4" },
  ];
  const recommendationCache = {
    segments: {
      "root:a": { fingerprint: "root:a|1|1|2", startTime: 100, endTime: 152, duration: 600, source: "signals", reasons: [] },
      "browser:b": { fingerprint: "browser:b|1|1|2", startTime: 100, endTime: 152, duration: 600, source: "signals", reasons: [] },
    },
    feedback: {},
  };
  const probeCalls = [];
  const service = createRecommendationFeedService({
    loadConfig: async () => ({}),
    loadPlayerStore: async () => ({}),
    loadRecommendationStore: async () => ({
      loadRecommendationCache: () => recommendationCache,
      saveRecommendationSegment: (videoId, segment) => { recommendationCache.segments[videoId] = segment; },
    }),
    resolveMediaPath: () => "",
    resolveVideoPath: (_config, _rootId, relativePath) => relativePath,
    runProcess: async (command, args, options) => {
      if (command === "ffprobe") {
        probeCalls.push(args.at(-1));
        return JSON.stringify({ format: { duration: "1440" }, streams: [{ codec_type: "video" }] });
      }
      options?.onStderr?.(Buffer.from("lavfi.scene_score=0.500000\n"));
      return "";
    },
    scanMediaRoots: async () => ({
      roots: [
        { root: { id: "root", label: "Anime" } },
        // 浏览器授权目录没有绑定本机路径：服务端 resolveVideoPath 必然抛错。
        { root: { id: "browser", label: "Anime", source: "browser" } },
      ],
      videos,
      subtitles: [],
    }),
  });

  const feed = await service.getFeed({ mode: "anime", limit: 2 });
  for (let turn = 0; turn < 80 && !recommendationCache.segments["root:a"]?.pool; turn += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }

  assert.ok(probeCalls.includes("a.mp4"), "可读媒体根应正常分析");
  assert.ok(!probeCalls.includes("b.mp4"), "读不到的媒体根不应反复入队分析");
  const status = await service.getStatus();
  assert.equal(status.unavailable, 1, "读不到的媒体根要单独计数，让用户看到原因");
  assert.equal(status.outdated, 0, "读不到的媒体根不该一直挂在'待升级'里空转");
  assert.equal(feed.analysis.unavailable, 1);
});

test("retryFailedAnalyses clears failure markers and re-queues those videos immediately", async () => {
  const videos = [
    { id: "root:broken", mediaRootId: "root", relativePath: "broken.mp4", name: "broken.mp4", size: 1, lastModified: 1, url: "/media/broken.mp4" },
    { id: "root:fine", mediaRootId: "root", relativePath: "fine.mp4", name: "fine.mp4", size: 1, lastModified: 1, url: "/media/fine.mp4" },
  ];
  const recommendationCache = {
    segments: {
      "root:broken": {
        fingerprint: videoFingerprint(videos[0]),
        analysisPending: true,
        analysisFailedAt: Date.now(),
        analysisError: "spawn EPERM",
        duration: 1440,
      },
      "root:fine": {
        fingerprint: videoFingerprint(videos[1]),
        startTime: 100,
        endTime: 152,
        duration: 1440,
        source: "signals",
        reasons: [],
        pool: [{ startTime: 100, endTime: 152, score: 1, source: "signals", reasons: [] }],
      },
    },
    feedback: {},
  };
  const probed = [];
  const service = createRecommendationFeedService({
    loadConfig: async () => ({}),
    loadPlayerStore: async () => ({}),
    loadRecommendationStore: async () => ({
      loadRecommendationCache: () => recommendationCache,
      saveRecommendationSegment: (videoId, segment) => { recommendationCache.segments[videoId] = segment; },
    }),
    resolveMediaPath: () => "",
    resolveVideoPath: (_config, _rootId, relativePath) => relativePath,
    runProcess: async (command, args, options) => {
      if (command === "ffprobe") {
        probed.push(args.at(-1));
        return JSON.stringify({ format: { duration: "1440" }, streams: [{ codec_type: "video" }] });
      }
      options?.onStderr?.(Buffer.from("lavfi.scene_score=0.500000\n"));
      return "";
    },
    scanMediaRoots: async () => ({
      roots: [{ root: { id: "root", label: "Anime" } }],
      videos,
      subtitles: [],
    }),
  });

  assert.equal((await service.getStatus()).failed, 1, "先确认失败项被计入");
  const result = await service.retryFailedAnalyses();
  assert.equal(result.cleared, 1, "只重试失败的那一部");

  // 立刻重新排队并跑完：不能等 1 小时退避，也不能等下一次 getFeed。
  // （时长已在缓存里，所以不会重新 ffprobe，直接进入片段分析。）
  for (let turn = 0; turn < 80 && !recommendationCache.segments["root:broken"]?.pool; turn += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.ok(recommendationCache.segments["root:broken"].pool?.length, "重试项应立即重新分析并拿到片段池");
  assert.ok(recommendationCache.segments["root:broken"].pool?.length, "重试成功后应拿到片段池");
  const status = await service.getStatus();
  assert.equal(status.failed, 0);
  assert.equal(status.analyzed, 2);
});

test("selectSegmentPool keeps picked segments separated and marks nothing far too close", () => {
  const duration = 1200;
  const candidates = Array.from({ length: 24 }, (_unused, index) => ({
    startTime: index * 50,
    endTime: index * 50 + 60,
    score: 1 - index * 0.01,
  }));
  const pool = selectSegmentPool(candidates, { duration });
  assert.ok(pool.length >= 3, `应选出多个片段: ${pool.length}`);
  const separation = duration / 6;
  for (let left = 0; left < pool.length; left += 1) {
    for (let right = left + 1; right < pool.length; right += 1) {
      const gap = Math.max(pool[left].startTime, pool[right].startTime) - Math.min(pool[left].endTime, pool[right].endTime);
      assert.ok(gap >= separation - 1e-6, `池内片段必须相隔至少 1/6 片长，实际 ${gap}`);
    }
  }
  assert.deepEqual(selectSegmentPool([], { duration }), []);
});

test("buildHighlightPool turns human/auto highlights into a deduplicated pool", () => {
  const pool = buildHighlightPool([
    { startTime: 100, endTime: 160, tag: "名场面", confidence: 0.9, source: "manual" },
    { startTime: 110, endTime: 170, source: "auto", confidence: 0.7 },
    { startTime: 900, endTime: 960, source: "auto", confidence: 0.5 },
  ], 1800);
  assert.equal(pool.length, 2, "彼此过近的高能片段应合并，只保留靠前的一个");
  assert.deepEqual(pool.map((entry) => entry.startTime), [100, 900]);
  assert.equal(pool[0].source, "manual");
  assert.ok(pool[0].reasons[0].includes("名场面"));
  assert.deepEqual(buildHighlightPool(undefined, 600), []);
});

test("choosePoolEntry rotates by occurrence and avoids recently exposed windows", () => {
  const pool = [
    { startTime: 0, endTime: 60 },
    { startTime: 300, endTime: 360 },
    { startTime: 600, endTime: 660 },
  ];
  const now = Date.now();
  const first = choosePoolEntry(pool, { rotation: 0, occurrence: 0, now });
  const second = choosePoolEntry(pool, { rotation: 0, occurrence: 1, now });
  const third = choosePoolEntry(pool, { rotation: 0, occurrence: 2, now });
  assert.equal(new Set([first.startTime, second.startTime, third.startTime]).size, 3, "连续三轮必须换满池内所有片段");
  assert.equal(choosePoolEntry(pool, { rotation: 0, occurrence: 0, now }).startTime, first.startTime, "同一轮次应给出稳定结果");

  const exposed = [{ t: 300, a: "complete", at: now - 60_000 }];
  const avoided = choosePoolEntry([pool[1], pool[2]], { rotation: 0, occurrence: 0, exposedEvents: exposed, now });
  assert.equal(avoided.startTime, 600, "刚在别的会话播过的窗口应被避开");
  const allStale = choosePoolEntry(pool, {
    rotation: 0,
    occurrence: 0,
    now,
    exposedEvents: pool.map((entry, index) => ({ t: entry.startTime, a: "complete", at: now - (index + 1) * 60_000 })),
  });
  assert.equal(allStale.startTime, 600, "池内全都播过时应选最久没播的那一段");
  assert.equal(choosePoolEntry([], { now }), null);
  assert.equal(choosePoolEntry([pool[0]], { now, occurrence: 5 }).startTime, 0);
});

test("background analysis stores a rotatable segment pool per video", async () => {
  const video = {
    id: "root:v",
    mediaRootId: "root",
    relativePath: "v.mp4",
    name: "v.mp4",
    size: 1,
    lastModified: 1,
    url: "/media/v.mp4",
  };
  const recommendationCache = { segments: {}, feedback: {} };
  const service = createRecommendationFeedService({
    loadConfig: async () => ({}),
    loadPlayerStore: async () => ({}),
    loadRecommendationStore: async () => ({
      loadRecommendationCache: () => recommendationCache,
      saveRecommendationSegment: (videoId, segment) => { recommendationCache.segments[videoId] = segment; },
    }),
    resolveMediaPath: () => "",
    resolveVideoPath: () => "",
    runProcess: async (command, _args, options) => {
      if (command === "ffprobe") {
        return JSON.stringify({ format: { duration: "1440" }, streams: [{ codec_type: "video" }, { codec_type: "audio" }] });
      }
      options?.onStderr?.(Buffer.from("frame:0 pts:0 pts_time:0\nlavfi.scene_score=0.600000\nmean_volume: -18.0 dB\n"));
      return "";
    },
    scanMediaRoots: async () => ({
      roots: [{ root: { id: "root", label: "Anime" } }],
      videos: [video],
      subtitles: [],
    }),
  });

  await service.getFeed({ mode: "anime", limit: 1 });
  for (let turn = 0; turn < 50 && !recommendationCache.segments[video.id]?.pool; turn += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }

  const stored = recommendationCache.segments[video.id];
  assert.ok(Array.isArray(stored?.pool), "后台分析必须写入片段池");
  assert.ok(stored.pool.length >= 3, `片段池应有多个互不相邻的片段: ${stored.pool?.length}`);
  for (let left = 0; left < stored.pool.length; left += 1) {
    for (let right = left + 1; right < stored.pool.length; right += 1) {
      assert.ok(
        stored.pool[left].endTime <= stored.pool[right].startTime - 1440 / 6 + 1e-6
        || stored.pool[right].endTime <= stored.pool[left].startTime - 1440 / 6 + 1e-6,
        "池内片段必须真正分开，不能是同一段",
      );
    }
  }
  assert.ok(stored.pool.every((entry) => Array.isArray(entry.reasons) && entry.reasons.length), "池内每段都要有自己的推荐理由");

  const feed = await service.getFeed({ mode: "anime", limit: 1 });
  assert.equal(feed.items[0].segmentCount, stored.pool.length);
  assert.ok(feed.items[0].startTime >= 0 && feed.items[0].endTime <= 1440);
});

test("diversify keeps adjacent series distinct unless unavoidable", () => {
  const videos = [
    makeVideo("a1", "s1/a.mp4"),
    makeVideo("a2", "s1/b.mp4"),
    makeVideo("b1", "s2/a.mp4"),
    makeVideo("c1", "s3/a.mp4"),
    makeVideo("b2", "s2/b.mp4"),
    makeVideo("a3", "s1/c.mp4"),
  ];
  const seriesKey = (video) => video.relativePath.slice(0, video.relativePath.lastIndexOf("/"));
  const result = diversify(videos);
  assert.equal(result.length, videos.length, "diversify 应保留全部视频");
  for (let index = 1; index < result.length; index += 1) {
    if (seriesKey(result[index - 1]) === seriesKey(result[index])) {
      const rest = result.slice(index).map(seriesKey);
      assert.ok(rest.every((key) => key === rest[0]), "相邻同系列仅允许在别无选择时出现");
    }
  }
});

test("diversify degrades to original order when all videos share a series", () => {
  const videos = [makeVideo("a1", "s1/a.mp4"), makeVideo("a2", "s1/b.mp4"), makeVideo("a3", "s1/c.mp4")];
  assert.deepEqual(diversify(videos).map((video) => video.id), ["a1", "a2", "a3"]);
});

test("createBehaviorWindows returns no windows without history or heat", () => {
  assert.deepEqual(createBehaviorWindows(3600, undefined), []);
  assert.deepEqual(createBehaviorWindows(3600, { duration: 3600, buckets: [] }), []);
  assert.deepEqual(createBehaviorWindows(0, { duration: 0, buckets: [1, 2] }), []);
  assert.deepEqual(createBehaviorWindows(3600, { duration: 3600, buckets: Array(200).fill(0) }), []);
});

test("highlight candidate selection produces bounded, separated windows by mode", () => {
  assert.deepEqual(createHighlightCandidates(0), []);
  const rich = createHighlightCandidates(600, "rich");
  const precise = createHighlightCandidates(600, "precise");
  assert.ok(rich.length > precise.length);
  const longVideo = createHighlightCandidates(3 * 60 * 60, "balanced");
  assert.ok(longVideo.length <= 160);
  assert.ok(longVideo.at(-1).endTime > 3 * 60 * 60 * 0.95, "长片候选应覆盖到影片末段");
  const selected = selectHighlightWindows([
    { startTime: 100, endTime: 140, score: 0.9 },
    { startTime: 108, endTime: 150, score: 0.8 },
    { startTime: 300, endTime: 340, score: 0.7 },
  ], { duration: 360, mode: "balanced", limit: 8 });
  assert.deepEqual(selected.map(({ startTime, endTime }) => ({ startTime, endTime })), [
    { startTime: 97, endTime: 140 },
    { startTime: 297, endTime: 340 },
  ]);
});

test("long-video highlight selection expands clips and scales default coverage with duration", () => {
  const duration = 3 * 60 * 60;
  const candidates = Array.from({ length: 20 }, (_, index) => ({
    startTime: 300 + index * 480,
    endTime: 375 + index * 480,
    score: 1 - index * 0.02,
  }));

  const selected = selectHighlightWindows(candidates, { duration, mode: "balanced" });

  assert.equal(selected.length, 12, "三小时影片应提高默认片段数量上限");
  assert.ok(selected.every((item) => item.endTime - item.startTime === 240), "长片中的高能片段应扩展到约四分钟");
  assert.ok(selected.reduce((total, item) => total + item.endTime - item.startTime, 0) >= duration * 0.25, "高能片段总覆盖率不应过低");
});

test("createBehaviorWindows picks the hottest window inside a hot run", () => {
  const bucketCount = 200;
  const duration = 3600;
  const bucketDuration = duration / bucketCount;
  const buckets = Array(bucketCount).fill(0);
  for (let index = 80; index < 100; index += 1) buckets[index] = bucketDuration * 2;
  const windows = createBehaviorWindows(duration, { duration, buckets });
  assert.ok(windows.length >= 1);
  const window = windows[0];
  assert.ok(window.startTime >= 80 * bucketDuration - 1, "窗口起点应落在热区内");
  assert.ok(window.endTime <= 100 * bucketDuration + 1, "窗口终点应落在热区内");
  assert.ok(window.score > 0.3, "行为强度应较高");
  assert.ok(window.endTime - window.startTime > 0, "窗口时长应为正");
});

test("createBehaviorWindows merges an all-hot video into a single window", () => {
  const bucketCount = 200;
  const duration = 3600;
  const bucketDuration = duration / bucketCount;
  const buckets = Array(bucketCount).fill(bucketDuration * 1.5);
  const windows = createBehaviorWindows(duration, { duration, buckets });
  assert.equal(windows.length, 1, "全片热区应合并为一个窗口");
  assert.ok(Math.abs(windows[0].endTime - windows[0].startTime - 52) < 20, "窗口时长应接近目标片段长度");
});

test("createBehaviorWindows stays in bounds for short videos", () => {
  const bucketCount = 200;
  const duration = 60;
  const bucketDuration = duration / bucketCount;
  const buckets = Array(bucketCount).fill(0);
  for (let index = 40; index < 90; index += 1) buckets[index] = bucketDuration * 2;
  const windows = createBehaviorWindows(duration, { duration, buckets });
  assert.ok(windows.length >= 1);
  assert.ok(windows[0].startTime >= 0 && windows[0].endTime <= duration, "窗口不得越界");
});

test("feed filters split untouched, partial and favorite videos", () => {
  const store = {
    items: {
      half: { currentTime: 1200, duration: 3600, completed: false },
      done: { currentTime: 3600, duration: 3600, completed: true },
    },
  };
  const favoriteIds = new Set(["fav"]);
  const untouched = makeVideo("untouched", "u/a.mp4");
  const half = makeVideo("half", "h/a.mp4");
  const done = makeVideo("done", "d/a.mp4");
  const fav = makeVideo("fav", "f/a.mp4");
  assert.equal(matchesRecommendationFeedFilter(untouched, store, favoriteIds, "untouched"), true);
  assert.equal(matchesRecommendationFeedFilter(half, store, favoriteIds, "untouched"), false);
  assert.equal(matchesRecommendationFeedFilter(done, store, favoriteIds, "untouched"), false);
  assert.equal(matchesRecommendationFeedFilter(half, store, favoriteIds, "partial"), true);
  assert.equal(matchesRecommendationFeedFilter(done, store, favoriteIds, "partial"), false);
  assert.equal(matchesRecommendationFeedFilter(fav, store, favoriteIds, "favorites"), true);
  assert.equal(matchesRecommendationFeedFilter(untouched, store, favoriteIds, "favorites"), false);
});

test("rankVideos prefers never-watched over in-progress over completed", () => {
  const store = {
    items: {
      half: { currentTime: 1200, duration: 3600, completed: false },
      done: { currentTime: 3600, duration: 3600, completed: true },
    },
  };
  const videos = [makeVideo("never", "n/a.mp4"), makeVideo("half", "h/a.mp4"), makeVideo("done", "d/a.mp4")];
  for (let round = 0; round < 5; round += 1) {
    const order = rankVideos(videos, store, {}).map((video) => video.id);
    assert.ok(order.indexOf("never") < order.indexOf("half"), `never 应在 half 前: ${order.join(",")}`);
    assert.ok(order.indexOf("half") < order.indexOf("done"), `half 应在 done 前: ${order.join(",")}`);
  }
});

test("rankVideos prefers videos with an analyzed segment over cold fallbacks", () => {
  const videos = [makeVideo("cold", "c/a.mp4"), makeVideo("ready", "r/a.mp4")];
  const segments = {
    ready: { fingerprint: videoFingerprint(makeVideo("ready", "r/a.mp4")), startTime: 100, endTime: 152, analysisPending: false },
    cold: { fingerprint: videoFingerprint(makeVideo("cold", "c/a.mp4")), startTime: 0, analysisPending: true },
  };
  for (let round = 0; round < 5; round += 1) {
    const order = rankVideos(videos, {}, {}, segments).map((video) => video.id);
    assert.ok(order.indexOf("ready") < order.indexOf("cold"), `已分析应排前: ${order.join(",")}`);
  }
});

test("recallHot ranks by aggregate play stats with untracked videos last", () => {
  const videos = [makeVideo("v1", "a.mp4"), makeVideo("v2", "b.mp4"), makeVideo("v3", "c.mp4")];
  const store = {
    videoStats: {
      v1: { totalPlayedSeconds: 7200, playCount: 10, emissionCount: 5 },
      v2: { totalPlayedSeconds: 3600, playCount: 2, emissionCount: 1 },
    },
  };
  assert.deepEqual(recallHot(videos, store).map((video) => video.id), ["v1", "v2", "v3"]);
});

test("recallFresh keeps only untouched recent videos", () => {
  const now = Date.now();
  const videos = [makeVideo("old", "old.mp4"), makeVideo("new", "new.mp4"), makeVideo("watched", "w.mp4")];
  videos[0].lastModified = now - 90 * 86400000;
  videos[1].lastModified = now - 2 * 86400000;
  videos[2].lastModified = now - 1 * 86400000;
  const store = { items: { watched: { currentTime: 100, duration: 3600, completed: false } } };
  assert.deepEqual(recallFresh(videos, store, now).map((video) => video.id), ["new"]);
});

test("recallRewatch surfaces completed favorites after cooldown only", () => {
  const now = Date.now();
  const videos = [makeVideo("fav", "a.mp4"), makeVideo("recent", "b.mp4"), makeVideo("plain", "c.mp4")];
  const store = {
    favorites: ["fav"],
    videoRatings: {},
    items: {
      fav: { currentTime: 3600, duration: 3600, completed: true, updatedAt: now - 14 * 86400000 },
      recent: { currentTime: 3600, duration: 3600, completed: true, updatedAt: now - 3 * 86400000 },
      plain: { currentTime: 3600, duration: 3600, completed: true, updatedAt: now - 14 * 86400000 },
    },
  };
  const rewatch = recallRewatch(videos, store, now);
  assert.ok(rewatch.some((video) => video.id === "fav"), "冷却期后的收藏应入选");
  assert.ok(!rewatch.some((video) => video.id === "recent"), "冷却期内不应入选");
  assert.ok(!rewatch.some((video) => video.id === "plain"), "无收藏无高评分的看完影片不应入选");
});

test("interleaveChannels merges channels by weight and dedupes", () => {
  const channels = {
    relevant: [{ id: "r1" }, { id: "r2" }, { id: "r3" }, { id: "r4" }],
    hot: [{ id: "h1" }, { id: "h2" }],
    fresh: [{ id: "f1" }],
    rewatch: [],
  };
  const merged = interleaveChannels(channels);
  assert.equal(merged.length, 7);
  assert.equal(new Set(merged.map((video) => video.id)).size, 7, "不应出现重复");
  assert.deepEqual(merged.map((video) => video.id), ["r1", "h1", "f1", "r2", "h2", "r3", "r4"]);
});

test("mergeExplore inserts exploration picks every N items and dedupes", () => {
  const base = Array.from({ length: 20 }, (_, index) => ({ id: `b${index}` }));
  const explore = [{ id: "x1" }, { id: "x2" }, { id: "b0" }, { id: "x3" }];
  const merged = mergeExplore(base, explore, 10);
  assert.equal(merged.length, 23);
  assert.equal(merged[10].id, "x1");
  assert.equal(merged[21].id, "x2");
  assert.equal(merged[22].id, "x3");
  assert.ok(!merged.some((video, index, list) => list.indexOf(video) !== index), "不应出现重复");
});

test("segmentFeedbackScore rewards watched windows and penalizes skipped ones", () => {
  const now = Date.now();
  const events = [
    { t: 100, a: "complete", at: now },
    { t: 500, a: "skip", at: now },
    { t: 100, a: "skip", at: now - 90 * 86400000 },
  ];
  const hot = segmentFeedbackScore(events, 50, 200, now);
  assert.ok(hot !== null && hot > 0.55, `看完窗口应得高分: ${hot}`);
  const cold = segmentFeedbackScore(events, 400, 600, now);
  assert.ok(cold !== null && cold < 0.45, `跳过窗口应得低分: ${cold}`);
  assert.equal(segmentFeedbackScore(events, 700, 900, now), null, "无事件窗口应返回 null");
  assert.equal(segmentFeedbackScore(undefined, 0, 100, now), null);
});

test("series entries carry playable fields so the client can open a missing sibling", async () => {
  const videos = [
    {
      id: "root:a",
      mediaRootId: "root",
      relativePath: "series/a.mp4",
      name: "a.mp4",
      size: 1,
      lastModified: 3,
      url: "/media/series/a.mp4",
    },
    {
      id: "root:b",
      mediaRootId: "root",
      relativePath: "series/b.mp4",
      name: "b.mp4",
      size: 1,
      lastModified: 2,
      url: "/media/series/b.mp4",
      playability: { status: "direct", reason: "ok", compatibleUrl: "/media-compatible/b.mp4" },
      duration: 1234,
    },
  ];
  const recommendationCache = { segments: {}, feedback: {} };
  const recommendationStore = {
    loadRecommendationCache: () => recommendationCache,
    saveRecommendationSegment: (videoId, segment) => { recommendationCache.segments[videoId] = segment; },
  };
  const service = createRecommendationFeedService({
    loadConfig: async () => ({}),
    loadPlayerStore: async () => ({}),
    loadRecommendationStore: async () => recommendationStore,
    resolveMediaPath: () => "",
    resolveVideoPath: () => "",
    runProcess: async () => "",
    scanMediaRoots: async () => ({
      roots: [{ root: { id: "root", label: "Anime" } }],
      videos,
      subtitles: [],
    }),
  });

  const feed = await service.getFeed({ mode: "anime", limit: 2 });
  const item = feed.items.find((candidate) => candidate.videoId === "root:a");
  assert.ok(item && item.series?.length, "同目录影片应出现在 series 中");
  const sibling = item.series[0];
  assert.equal(sibling.videoId, "root:b");
  assert.equal(sibling.playbackUrl, "/media-compatible/b.mp4", "series 应带可播放 URL（兼容优先）");
  assert.equal(sibling.relativePath, "series/b.mp4");
  assert.equal(sibling.mediaRootId, "root");
  assert.equal(sibling.duration, 1234);
});

// 审计文档 B-3：片段池/反馈是从数据库读出来常驻内存的。用户在「本地缓存」里清掉
// 「刷片片段池」之后，服务端必须丢掉进程内副本——否则界面数字与推荐候选继续用旧数据，
// 下一次分析还会把这批旧数据写回数据库。
test("清掉刷片片段池后服务端要重新从数据库读缓存", async () => {
  let loadCount = 0;
  const service = createRecommendationFeedService({
    loadConfig: async () => ({}),
    loadPlayerStore: async () => ({}),
    loadRecommendationStore: async () => {
      loadCount += 1;
      return {
        loadRecommendationCache: () => ({ segments: {}, feedback: {} }),
        saveRecommendationSegment: () => undefined,
        saveRecommendationFeedback: () => undefined,
        settings: {},
        setSettingValue: () => undefined,
      };
    },
    resolveMediaPath: () => "",
    resolveVideoPath: () => "",
    runProcess: async () => "",
    scanMediaRoots: async () => ({ roots: [], videos: [], subtitles: [] }),
  });

  await service.getStatus();
  assert.equal(loadCount, 1);
  await service.getStatus();
  assert.equal(loadCount, 1, "同一进程里缓存只加载一次");

  service.resetCache();
  await service.getStatus();
  assert.equal(loadCount, 2, "resetCache 之后必须重新加载");
});
