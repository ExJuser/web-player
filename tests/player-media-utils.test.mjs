import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const mediaUtils = await importTsModule(new URL("../src/playerMediaUtils.ts", import.meta.url));

const createVideo = (overrides = {}) => ({
  id: overrides.id ?? overrides.relativePath ?? "show/01.mp4",
  name: overrides.name ?? (overrides.relativePath ? overrides.relativePath.split("/").at(-1) : "01.mp4"),
  relativePath: overrides.relativePath ?? "show/01.mp4",
  url: overrides.url ?? "/video",
  size: overrides.size ?? 100,
  lastModified: overrides.lastModified ?? 1,
  ...overrides,
});

test("sorts playlist entries by rating with unrated entries always last", () => {
  const videos = [
    createVideo({ id: "unrated-a", name: "02.mp4", relativePath: "Show/S10/02.mp4" }),
    createVideo({ id: "low", name: "10.mp4", relativePath: "Show/S2/10.mp4" }),
    createVideo({ id: "unrated-b", name: "01.mp4", relativePath: "Show/第十季/01.mp4" }),
    createVideo({ id: "high", name: "02.mp4", relativePath: "Show/S1/02.mp4" }),
  ];
  // 评分只读派生自 NFO 刮削结果（10 分制），未评分影片恒排末尾。
  const videoScores = { low: 6, high: 9 };

  assert.deepEqual(
    mediaUtils.getSortedVideos(videos, "rating", false, {}, new Map(), videoScores).map((video) => video.id),
    ["high", "low", "unrated-b", "unrated-a"],
  );
  // 反向只翻转已评分的分数方向，未评分的影片仍然排在末尾并按自然路径排序。
  assert.deepEqual(
    mediaUtils.getSortedVideos(videos, "rating", true, {}, new Map(), videoScores).map((video) => video.id),
    ["low", "high", "unrated-b", "unrated-a"],
  );
});

test("keeps same-rating entries in season-aware natural path order", () => {
  const videos = [
    createVideo({ id: "s10", name: "02.mp4", relativePath: "Show/S10/02.mp4" }),
    createVideo({ id: "low", name: "00.mp4", relativePath: "Show/A/00.mp4" }),
    createVideo({ id: "s2", name: "10.mp4", relativePath: "Show/S2/10.mp4" }),
    createVideo({ id: "season-cn", name: "01.mp4", relativePath: "Show/第十季/01.mp4" }),
    createVideo({ id: "s1", name: "02.mp4", relativePath: "Show/S1/02.mp4" }),
  ];
  const videoScores = { s10: 8, s2: 8, "season-cn": 8, s1: 8, low: 5 };

  assert.deepEqual(
    mediaUtils.getSortedVideos(videos, "rating", false, {}, new Map(), videoScores).map((video) => video.id),
    ["s1", "s2", "season-cn", "s10", "low"],
  );
  // 同分影片两个方向都按自然相对路径升序，避免方向切换时同分组内抖动。
  assert.deepEqual(
    mediaUtils.getSortedVideos(videos, "rating", true, {}, new Map(), videoScores).map((video) => video.id),
    ["low", "s1", "s2", "season-cn", "s10"],
  );
});

test("sorts the same series code into one contiguous block under name sort", () => {
  // 真实库里的 FC2 文件名带不同站点前缀，只按完整文件名比较会把同一番号拆成两段，
  // 播放列表的相邻分组随之出现多个“FC2 系列”标题。
  const videos = [
    createVideo({ id: "h1", name: "hhd800.com@FC2-PPV-3111154.mp4" }),
    createVideo({ id: "s1", name: "489155.com@FC2PPV-4802496-C.mp4" }),
    createVideo({ id: "h2", name: "hhd800.com@FC2-PPV-3111155.mp4" }),
    createVideo({ id: "s2", name: "489155.com@FC2PPV-4828968-C.mp4" }),
    createVideo({ id: "a1", name: "ABP-100.mp4" }),
    createVideo({ id: "a2", name: "ABP-101.mp4" }),
    createVideo({ id: "lone", name: "Solo Movie 2020.mp4" }),
  ];

  const order = mediaUtils.getSortedVideos(videos, "name", false).map((video) => video.id);
  assert.deepEqual(order, ["a1", "a2", "s1", "s2", "h1", "h2", "lone"]);
  // 组内仍按文件名排序，番号顺序不会打乱同一系列内的集号/CD 顺序
  assert.deepEqual(
    mediaUtils.getSortedVideos([videos[0], videos[2]], "name", true).map((video) => video.id),
    ["h2", "h1"],
  );
});

test("sorts playlist entries by stats modes with natural path fallback", () => {
  const first = createVideo({ id: "a", name: "Same.mp4", relativePath: "A/01.mp4", size: 100, lastModified: 10, duration: 100 });
  const second = createVideo({ id: "b", name: "Same.mp4", relativePath: "B/01.mp4", size: 200, lastModified: 20, duration: 100 });
  const stats = {
    "same.mp4|100|10": { totalPlayedSeconds: 20, playCount: 1, emissionCount: 4, durationSeconds: 100 },
    "same.mp4|200|20": { totalPlayedSeconds: 40, playCount: 2, emissionCount: 3, durationSeconds: 100 },
  };

  assert.deepEqual(
    mediaUtils.getSortedVideos([first, second], "playedDuration", false, stats).map((video) => video.id),
    ["b", "a"],
  );
  assert.deepEqual(
    mediaUtils.getSortedVideos([first, second], "emissionCount", false, stats).map((video) => video.id),
    ["a", "b"],
  );
});

test("sorts release dates with missing values always last and stable paths", () => {
  const videos = [
    createVideo({ id: "undated", relativePath: "Z/undated.mp4" }),
    createVideo({ id: "old", relativePath: "B/old.mp4", nfoMetadata: { status: "parsed", fileName: "old.nfo", tags: [], genres: [], releaseDate: { value: "2024", sortKey: 20240101, precision: "year", source: "year" } } }),
    createVideo({ id: "same-b", relativePath: "B/same-b.mp4", nfoMetadata: { status: "parsed", fileName: "same-b.nfo", tags: [], genres: [], releaseDate: { value: "2025-08", sortKey: 20250801, precision: "month", source: "release" } } }),
    createVideo({ id: "same-a", relativePath: "A/same-a.mp4", nfoMetadata: { status: "parsed", fileName: "same-a.nfo", tags: [], genres: [], releaseDate: { value: "2025-08-30", sortKey: 20250830, precision: "day", source: "releasedate" } } }),
  ];

  assert.deepEqual(mediaUtils.getSortedVideos(videos, "releaseDate", false).map((video) => video.id), ["same-a", "same-b", "old", "undated"]);
  assert.deepEqual(mediaUtils.getSortedVideos(videos, "releaseDate", true).map((video) => video.id), ["old", "same-b", "same-a", "undated"]);
  assert.equal(mediaUtils.getFirstSortedVideo(videos, "releaseDate", false).id, "same-a");
  assert.equal(mediaUtils.getFirstSortedVideo(videos, "releaseDate", true).id, "old");
});

test("sorts playlist entries by primary actor name with unlabeled entries always last", () => {
  const videos = [
    createVideo({ id: "z1", relativePath: "B/01.mp4" }),
    createVideo({ id: "a2", relativePath: "A/02.mp4" }),
    createVideo({ id: "b1", relativePath: "A/01.mp4" }),
    createVideo({ id: "a1", relativePath: "A/00.mp4" }),
    createVideo({ id: "un1", relativePath: "C/01.mp4" }),
  ];
  // 多演员影片只登记第一位演员：影片在列表里仍然只有一条，不会被复制到每个演员的列表里。
  const actors = new Map([["a1", "Alice"], ["a2", "Alice"], ["b1", "Bob"], ["z1", "Carol"]]);

  assert.deepEqual(
    mediaUtils.getSortedVideos(videos, "actor", false, {}, actors).map((video) => video.id),
    ["a1", "a2", "b1", "z1", "un1"],
  );
  // 反向只翻转演员顺序，没有演员的影片仍然排在末尾（与发行日期缺失值口径一致）。
  assert.deepEqual(
    mediaUtils.getSortedVideos(videos, "actor", true, {}, actors).map((video) => video.id),
    ["z1", "b1", "a1", "a2", "un1"],
  );
  assert.equal(mediaUtils.getSortedVideos(videos, "actor", false).length, videos.length);
});

test("keeps every video of one actor contiguous so grouping only ever produces one block", () => {
  const videos = [
    createVideo({ id: "m1", relativePath: "D/01.mp4" }),
    createVideo({ id: "c1", relativePath: "C/01.mp4" }),
    createVideo({ id: "m2", relativePath: "A/02.mp4" }),
    createVideo({ id: "c2", relativePath: "B/01.mp4" }),
    createVideo({ id: "m3", relativePath: "E/03.mp4" }),
  ];
  const actors = new Map([["m1", "三上悠亚"], ["m2", "三上悠亚"], ["m3", "三上悠亚"], ["c1", "桥本有菜"], ["c2", "桥本有菜"]]);

  const order = mediaUtils.getSortedVideos(videos, "actor", false, {}, actors).map((video) => video.id);
  ["三上悠亚", "桥本有菜"].forEach((actorName) => {
    const indexes = order.map((id, index) => (actors.get(id) === actorName ? index : -1)).filter((index) => index >= 0);
    assert.equal(Math.max(...indexes) - Math.min(...indexes), indexes.length - 1, `${actorName} 的影片必须连续`);
  });
});

test("getFirstSortedVideo matches the actor-sorted head with and without reversal", () => {
  const videos = [
    createVideo({ id: "z1", relativePath: "B/01.mp4" }),
    createVideo({ id: "a1", relativePath: "A/01.mp4" }),
    createVideo({ id: "un1", relativePath: "C/01.mp4" }),
  ];
  const actors = new Map([["z1", "Bob"], ["a1", "Alice"]]);

  for (const isReversed of [false, true]) {
    const expected = mediaUtils.getSortedVideos(videos, "actor", isReversed, {}, actors)[0]?.id ?? null;
    const actual = mediaUtils.getFirstSortedVideo(videos, "actor", isReversed, {}, actors)?.id ?? null;
    assert.equal(actual, expected, `reversed=${isReversed}`);
  }
  assert.equal(mediaUtils.getFirstSortedVideo(videos, "actor", false, {}, new Map())?.id, "a1");
});

test("getFirstSortedVideo matches the first element of getSortedVideos without sorting", () => {
  const videos = [
    createVideo({ id: "s10", name: "02.mp4", relativePath: "Show/S10/02.mp4", size: 300, lastModified: 30, duration: 100 }),
    createVideo({ id: "s2", name: "10.mp4", relativePath: "Show/S2/10.mp4", size: 200, lastModified: 20, duration: 100 }),
    createVideo({ id: "season-cn", name: "01.mp4", relativePath: "Show/第十季/01.mp4", size: 100, lastModified: 10, duration: 100 }),
    createVideo({ id: "s1", name: "02.mp4", relativePath: "Show/S1/02.mp4", size: 400, lastModified: 40, duration: 100 }),
  ];
  const stats = {
    "02.mp4|300|30": { totalPlayedSeconds: 20, playCount: 1, emissionCount: 4, durationSeconds: 100 },
    "10.mp4|200|20": { totalPlayedSeconds: 40, playCount: 2, emissionCount: 3, durationSeconds: 100 },
    "01.mp4|100|10": { totalPlayedSeconds: 10, playCount: 3, emissionCount: 2, durationSeconds: 100 },
    "02.mp4|400|40": { totalPlayedSeconds: 30, playCount: 4, emissionCount: 1, durationSeconds: 100 },
  };

  const videoScores = { s10: 9, s2: 5, "season-cn": 7 };

  for (const mode of ["rating", "name", "size", "modified", "playedDuration", "playCount", "emissionCount", "playIntensity"]) {
    for (const isReversed of [false, true]) {
      const expected = mediaUtils.getSortedVideos(videos, mode, isReversed, stats, new Map(), videoScores)[0]?.id ?? null;
      const actual = mediaUtils.getFirstSortedVideo(videos, mode, isReversed, stats, new Map(), videoScores)?.id ?? null;
      assert.equal(actual, expected, `mode=${mode} reversed=${isReversed}`);
    }
  }

  assert.equal(mediaUtils.getFirstSortedVideo([], "rating", false), null);
  assert.equal(mediaUtils.getFirstSortedVideo(videos, "rating", false, {}, new Map(), {})?.id, "s1");
});

test("finds latest resumable video while excluding completed and near-ended progress", () => {
  const videos = [createVideo({ id: "old" }), createVideo({ id: "done" }), createVideo({ id: "near-end" }), createVideo({ id: "latest" })];
  const result = mediaUtils.getLatestResumableVideo(videos, {
    old: { currentTime: 10, duration: 100, updatedAt: 10, completed: false },
    done: { currentTime: 10, duration: 100, updatedAt: 100, completed: true },
    "near-end": { currentTime: 95, duration: 100, updatedAt: 200, completed: false },
    latest: { currentTime: 20, duration: 100, updatedAt: 300, completed: false },
  });

  assert.equal(result.video.id, "latest");
});

test("merges and sorts media scan batches without mutating inputs", () => {
  const base = mediaUtils.createEmptyMediaCollection();
  const batch = {
    videos: [createVideo({ id: "b", relativePath: "B/02.mp4" }), createVideo({ id: "a", relativePath: "A/01.mp4" })],
    subtitles: [{ id: "s2", name: "s2.srt", relativePath: "B/02.srt", url: "/s2" }],
    scannedFiles: 3,
    filteredSmallVideos: 1,
  };

  const merged = mediaUtils.mergeMediaBatch(base, batch);
  const sorted = mediaUtils.sortMediaCollection(merged);

  assert.deepEqual(base.videos, []);
  assert.equal(merged.scannedFiles, 3);
  assert.deepEqual(sorted.videos.map((video) => video.id), ["a", "b"]);
});

test("keeps runtime-only video state across refreshed scan results", () => {
  // playability 必须带 containerUndemuxable（当前口径）：旧口径的缓存会被丢掉重探，
  // 这条用例要验的是"当前口径的探测结果能跨扫描保留"，所以 fixture 要用新形状。
  const probedPlayability = { status: "remuxRecommended", reason: "x", containerUndemuxable: true, nonMonotonicPts: false, canTranscode: false, compatibleUrl: "/compatible.mp4" };
  const next = createVideo({ id: "movie", relativePath: "movie.mp4", duration: undefined });
  const previous = createVideo({
    id: "movie",
    relativePath: "movie.mp4",
    duration: 120,
    width: 1920,
    height: 1080,
    thumbnailUrl: "blob:thumb",
    thumbnailStatus: "ready",
    playability: probedPlayability,
  });

  assert.deepEqual(mediaUtils.mergeVideoRuntimeState([next], [previous])[0], {
    ...next,
    duration: 120,
    width: 1920,
    height: 1080,
    thumbnailUrl: "blob:thumb",
    thumbnailStatus: "ready",
    playability: probedPlayability,
  });
});

test("flushes media scans by batch size or elapsed delay", () => {
  const videos = Array.from({ length: 150 }, (_, index) => createVideo({ id: `video-${index}` }));

  assert.equal(mediaUtils.shouldFlushMediaScan(Date.now(), videos, []), true);
  assert.equal(mediaUtils.shouldFlushMediaScan(Date.now() - 1000, [], []), true);
  assert.equal(mediaUtils.shouldFlushMediaScan(Date.now(), [], []), false);
});

