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
  const ratings = { low: 6, high: 9 };

  assert.deepEqual(
    mediaUtils.getSortedVideos(videos, "rating", false, {}, new Map(), ratings).map((video) => video.id),
    ["high", "low", "unrated-b", "unrated-a"],
  );
  // 反向只翻转已评分的分数方向，未评分的影片仍然排在末尾并按自然路径排序。
  assert.deepEqual(
    mediaUtils.getSortedVideos(videos, "rating", true, {}, new Map(), ratings).map((video) => video.id),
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
  const ratings = { s10: 8, s2: 8, "season-cn": 8, s1: 8, low: 5 };

  assert.deepEqual(
    mediaUtils.getSortedVideos(videos, "rating", false, {}, new Map(), ratings).map((video) => video.id),
    ["s1", "s2", "season-cn", "s10", "low"],
  );
  // 同分影片两个方向都按自然相对路径升序，避免方向切换时同分组内抖动。
  assert.deepEqual(
    mediaUtils.getSortedVideos(videos, "rating", true, {}, new Map(), ratings).map((video) => video.id),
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

  const ratings = { s10: 9, s2: 5, "season-cn": 7 };

  for (const mode of ["rating", "name", "size", "modified", "playedDuration", "playCount", "emissionCount", "playIntensity"]) {
    for (const isReversed of [false, true]) {
      const expected = mediaUtils.getSortedVideos(videos, mode, isReversed, stats, new Map(), ratings)[0]?.id ?? null;
      const actual = mediaUtils.getFirstSortedVideo(videos, mode, isReversed, stats, new Map(), ratings)?.id ?? null;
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
  const probedPlayability = { status: "remuxRecommended", reason: "x", containerUndemuxable: true, canTranscode: false, compatibleUrl: "/compatible.mp4" };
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

test("scores metadata duplicates with combined size and duration, resolution, and stricter threshold", async () => {
  const first = createVideo({
    id: "root-a|Show/E01.mkv|1000|1",
    name: "Show - 01.mkv",
    relativePath: "Anime/Show/Show - 01.mkv",
    size: 1000,
    duration: 1440,
    width: 1920,
    height: 1080,
  });
  const sameMetadataDifferentFolder = createVideo({
    id: "root-b|Backup/Renamed.mkv|1002|2",
    name: "Renamed.mkv",
    relativePath: "Backup/Renamed.mkv",
    size: 1002,
    duration: 1441,
    width: 1920,
    height: 1080,
  });
  const sameParentOnly = createVideo({
    id: "root-c|Anime/Show/Other.mkv|5000|3",
    name: "Other.mkv",
    relativePath: "Anime/Show/Other.mkv",
    size: 5000,
    duration: 3000,
    width: 1280,
    height: 720,
  });

  const localGroups = mediaUtils.detectDuplicateVideos([first, sameMetadataDifferentFolder]);
  assert.equal(localGroups.length, 1);
  assert.equal(localGroups[0].severity, "suspicious");
  assert.equal(mediaUtils.detectDuplicateVideos([first, sameParentOnly]).length, 0);

  const groups = await mediaUtils.detectDuplicateVideosWithProgress([first, sameMetadataDifferentFolder], {
    getNameSimilarityScores: async (pairs) => new Map(pairs.map((pair) => [pair.id, 30])),
  });

  assert.equal(groups.length, 1);
  assert.equal(groups[0].severity, "suspicious");
  assert.equal(groups[0].score, 115);
  assert.ok(groups[0].reasons.includes("大小几乎一致"));
  assert.ok(groups[0].reasons.includes("时长几乎一致"));
  assert.ok(groups[0].reasons.includes("分辨率一致"));
  assert.ok(groups[0].reasons.includes("AI 名称相似度 30%"));
});

test("detects local duplicate candidates without AI", async () => {
  const first = createVideo({
    id: "root-a|Show/E01.mkv|1000|1",
    name: "Show - 01.mkv",
    relativePath: "Anime/Show/Show - 01.mkv",
    size: 1000,
    duration: 1440,
    width: 1920,
    height: 1080,
  });
  const copy = createVideo({
    id: "root-b|Backup/Show 01 copy.mkv|1002|2",
    name: "Show 01 copy.mkv",
    relativePath: "Backup/Show 01 copy.mkv",
    size: 1002,
    duration: 1441,
    width: 1920,
    height: 1080,
  });

  const syncGroups = mediaUtils.detectDuplicateVideos([first, copy]);
  const asyncGroups = await mediaUtils.detectDuplicateVideosWithProgress([first, copy]);

  assert.equal(syncGroups.length, 1);
  assert.deepEqual(asyncGroups, syncGroups);
  assert.equal(syncGroups[0].severity, "duplicate");
  assert.ok(syncGroups[0].reasons.includes("名称规范化一致"));
});

test("keeps short numeric filename matches below high confidence without content fingerprint", () => {
  const first = createVideo({
    id: "root-a|3.mp4|1000|1",
    name: "3.mp4",
    relativePath: "A/3.mp4",
    size: 1000,
    duration: 1440,
    width: 1920,
    height: 1080,
  });
  const second = createVideo({
    id: "root-b|003.mp4|1001|2",
    name: "003.mp4",
    relativePath: "B/003.mp4",
    size: 1001,
    duration: 1440,
    width: 1920,
    height: 1080,
  });

  const groups = mediaUtils.detectDuplicateVideos([first, second]);

  assert.equal(groups.length, 1);
  assert.equal(groups[0].severity, "suspicious");
  assert.ok(groups[0].reasons.includes("短编号名称一致"));
});

test("keeps short numeric filename matches suspicious even with AI name boost", async () => {
  const first = createVideo({
    id: "root-a|3.mp4|1000|1",
    name: "3.mp4",
    relativePath: "A/3.mp4",
    size: 1000,
    duration: 1440,
    width: 1920,
    height: 1080,
  });
  const second = createVideo({
    id: "root-b|003.mp4|1001|2",
    name: "003.mp4",
    relativePath: "B/003.mp4",
    size: 1001,
    duration: 1440,
    width: 1920,
    height: 1080,
  });

  const groups = await mediaUtils.detectDuplicateVideosWithProgress([first, second], {
    getNameSimilarityScores: async (pairs) => new Map(pairs.map((pair) => [pair.id, 100])),
  });

  assert.equal(groups.length, 1);
  assert.equal(groups[0].severity, "suspicious");
  assert.equal(groups[0].score, 119);
});

test("anime mode ignores same-series different episodes with similar metadata", async () => {
  const episodeOne = createVideo({
    id: "anime|Show/Show - 01.mkv|1000000|1",
    name: "Show - 01.mkv",
    relativePath: "Show/Show - 01.mkv",
    size: 1000000,
    duration: 1440,
    width: 1920,
    height: 1080,
  });
  const episodeTwo = createVideo({
    id: "anime|Show/Show - 02.mkv|1001000|2",
    name: "Show - 02.mkv",
    relativePath: "Show/Show - 02.mkv",
    size: 1001000,
    duration: 1441,
    width: 1920,
    height: 1080,
  });

  const syncGroups = mediaUtils.detectDuplicateVideos([episodeOne, episodeTwo], { mode: "anime" });
  const asyncGroups = await mediaUtils.detectDuplicateVideosWithProgress([episodeOne, episodeTwo], {
    mode: "anime",
    getContentFingerprint: async () => "same-op-ed-sample",
    getNameSimilarityScores: async (pairs) => {
      assert.equal(pairs.length, 0);
      return new Map();
    },
  });

  assert.equal(syncGroups.length, 0);
  assert.equal(asyncGroups.length, 0);
});

test("anime mode still detects same-episode copies", async () => {
  const original = createVideo({
    id: "anime-a|Show/Show - 01.mkv|1000000|1",
    name: "Show - 01.mkv",
    relativePath: "Show/Show - 01.mkv",
    size: 1000000,
    duration: 1440,
    width: 1920,
    height: 1080,
  });
  const copy = createVideo({
    id: "anime-b|Backup/Show 01 copy.mkv|1000500|2",
    name: "Show 01 copy.mkv",
    relativePath: "Backup/Show 01 copy.mkv",
    size: 1000500,
    duration: 1440,
    width: 1920,
    height: 1080,
  });

  const groups = await mediaUtils.detectDuplicateVideosWithProgress([original, copy], {
    mode: "anime",
    getContentFingerprint: async () => "same-episode",
  });

  assert.equal(groups.length, 1);
  assert.equal(groups[0].severity, "duplicate");
});

test("requests content fingerprints for byte-identical renamed candidates without duration metadata", async () => {
  const original = createVideo({
    id: "root-a|Movies/Movie.2020.1080p.mkv|700000000|1",
    name: "Movie.2020.1080p.mkv",
    relativePath: "Movies/Movie.2020.1080p.mkv",
    size: 700000000,
  });
  const renamed = createVideo({
    id: "root-b|Backup/完全不同的名字.mkv|700000000|2",
    name: "完全不同的名字.mkv",
    relativePath: "Backup/完全不同的名字.mkv",
    size: 700000000,
  });

  const fingerprintedIds = [];
  const groups = await mediaUtils.detectDuplicateVideosWithProgress([original, renamed], {
    mode: "special",
    getContentFingerprint: async (video) => {
      fingerprintedIds.push(video.id);
      return "same-bytes";
    },
  });

  assert.equal(fingerprintedIds.length, 2);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].severity, "duplicate");
});

test("downgrades high-confidence metadata pairs that content fingerprints did not confirm", async () => {
  const first = createVideo({
    id: "root-a|A/Show 01.mkv|1000000|1",
    name: "Show 01.mkv",
    relativePath: "A/Show 01.mkv",
    size: 1000000,
    duration: 1440,
    width: 1920,
    height: 1080,
  });
  const second = createVideo({
    id: "root-b|B/Show 01 copy.mkv|1000000|2",
    name: "Show 01 copy.mkv",
    relativePath: "B/Show 01 copy.mkv",
    size: 1000000,
    duration: 1440,
    width: 1920,
    height: 1080,
  });

  let lastCoverage = null;
  const groups = await mediaUtils.detectDuplicateVideosWithProgress([first, second], {
    mode: "special",
    getContentFingerprint: async (video) => `different-content-${video.id}`,
    onProgress: (progress) => {
      if (progress.coverage) lastCoverage = progress.coverage;
    },
  });

  assert.equal(groups.length, 1);
  assert.equal(groups[0].severity, "suspicious");
  assert.ok(groups[0].reasons.includes("元数据高度重合但内容指纹未验证"));
  assert.equal(lastCoverage?.downgradedPairs, 1);
});

test("parses bracketed anime episode numbers and keeps season identity separate", async () => {
  const createEpisode = (id, name, size) =>
    createVideo({
      id,
      name,
      relativePath: `Anime/${name}`,
      size,
      duration: 1440,
      width: 1920,
      height: 1080,
    });

  const bracketedOne = createEpisode("root-a|01|1", "葬送的芙莉莲 [01][1080p].mkv", 1000000);
  const bracketedTwo = createEpisode("root-b|02|2", "葬送的芙莉莲 [02][1080p].mkv", 1001000);
  const seasonOne = createEpisode("root-c|s1e1|1", "Frieren.S01E01.1080p.mkv", 1000000);
  const seasonTwo = createEpisode("root-d|s2e1|2", "Frieren.S02E01.1080p.mkv", 1001000);

  const bracketedGroups = await mediaUtils.detectDuplicateVideosWithProgress([bracketedOne, bracketedTwo], {
    mode: "anime",
    getContentFingerprint: async () => "identical-sample",
  });
  const crossSeasonGroups = await mediaUtils.detectDuplicateVideosWithProgress([seasonOne, seasonTwo], {
    mode: "anime",
    getContentFingerprint: async () => "identical-sample",
  });

  // 方括号集数现在可被解析，同作品不同集即使抽样指纹一致也不合并。
  assert.equal(bracketedGroups.length, 0);
  // 季号进入作品身份，跨季同集号不属于“同一作品同一集”，按内容证据处理。
  assert.equal(crossSeasonGroups.length, 1);
});

test("reports duplicate detection coverage when candidate limits truncate the scan", async () => {
  const videos = Array.from({ length: 120 }, (_, index) =>
    createVideo({
      id: `bulk|${index}.mp4|${1000000 + index}|1`,
      name: `影片 ${index}.mp4`,
      relativePath: `Bulk/影片 ${index}.mp4`,
      size: 1000000 + index,
      duration: 600 + index,
      width: 1920,
      height: 1080,
    }),
  );

  let lastCoverage = null;
  await mediaUtils.detectDuplicateVideosWithProgress(videos, {
    mode: "special",
    maxFingerprintVideos: 4,
    getContentFingerprint: async (video) => `fp-${video.id}`,
    onProgress: (progress) => {
      if (progress.coverage) lastCoverage = progress.coverage;
    },
  });

  assert.ok(lastCoverage);
  assert.equal(lastCoverage.truncated, true);
  assert.ok(lastCoverage.fingerprintBudgetSkippedPairs > 0);
  assert.match(mediaUtils.formatDuplicateDetectionCoverageNote(lastCoverage), /未做内容指纹验证/);
});

test("non-anime duplicate detection keeps existing similar-metadata behavior", () => {
  const first = createVideo({
    id: "special-a",
    name: "Show - 01.mkv",
    relativePath: "Special/Show - 01.mkv",
    size: 1000000,
    duration: 1440,
    width: 1920,
    height: 1080,
  });
  const second = createVideo({
    id: "special-b",
    name: "Show - 02.mkv",
    relativePath: "Special/Show - 02.mkv",
    size: 1001000,
    duration: 1441,
    width: 1920,
    height: 1080,
  });

  const groups = mediaUtils.detectDuplicateVideos([first, second], { mode: "special" });

  assert.equal(groups.length, 1);
  assert.equal(groups[0].severity, "suspicious");
});

test("uses normalized names when metadata is missing", () => {
  const first = createVideo({
    id: "first",
    name: "Movie 01.mkv",
    relativePath: "A/Movie 01.mkv",
    size: 1000,
  });
  const copy = createVideo({
    id: "copy",
    name: "Movie 01 copy.mp4",
    relativePath: "B/Movie 01 copy.mp4",
    size: 1004,
  });

  const groups = mediaUtils.detectDuplicateVideos([first, copy]);

  assert.equal(groups.length, 1);
  assert.equal(groups[0].severity, "suspicious");
  assert.ok(groups[0].reasons.includes("名称规范化一致"));
  assert.ok(groups[0].reasons.includes("大小几乎一致"));
});

test("only asks AI to score name pairs after the local candidate threshold", async () => {
  const source = createVideo({
    id: "source",
    name: "Source.mkv",
    relativePath: "C/Source.mkv",
    size: 1000,
    duration: 1440,
    width: 1920,
    height: 1080,
  });
  const highCandidate = createVideo({
    id: "candidate",
    name: "Candidate.mkv",
    relativePath: "A/Candidate.mkv",
    size: 1002,
    duration: 1441,
    width: 1920,
    height: 1080,
  });
  const lowCandidate = createVideo({
    id: "low",
    name: "Low.mkv",
    relativePath: "B/Low.mkv",
    size: 5000,
    duration: 9000,
    width: 1920,
    height: 1080,
  });
  const calls = [];

  await mediaUtils.detectDuplicateVideosWithProgress([source, highCandidate, lowCandidate], {
    getNameSimilarityScores: async (pairs) => {
      calls.push(pairs);
      return new Map();
    },
  });

  assert.equal(calls.length, 1);
  assert.equal(calls[0].length, 1);
  assert.equal(calls[0][0].a.id, source.id);
  assert.equal(calls[0][0].b.id, highCandidate.id);
  assert.equal(calls[0][0].localScore, 85);
});

test("selects AI name candidates by local score while excluding fingerprint duplicates", () => {
  const lowA = createVideo({ id: "low-a", relativePath: "Z/low-a.mp4" });
  const lowB = createVideo({ id: "low-b", relativePath: "Z/low-b.mp4" });
  const highA = createVideo({ id: "high-a", relativePath: "A/high-a.mp4" });
  const highB = createVideo({ id: "high-b", relativePath: "A/high-b.mp4" });
  const blockedA = createVideo({ id: "blocked-a" });
  const blockedB = createVideo({ id: "blocked-b" });
  const candidates = [
    { a: lowA, b: lowB, pair: { score: 65, reasons: [] }, pairKey: "low" },
    { a: highA, b: highB, pair: { score: 90, reasons: [] }, pairKey: "high" },
    { a: blockedA, b: blockedB, pair: { score: 100, reasons: [] }, pairKey: "blocked" },
  ];
  const pairScores = new Map([["blocked", { severity: "duplicate" }]]);

  assert.deepEqual(
    mediaUtils.selectDuplicateNameSimilarityCandidates(candidates, pairScores, 1).map((candidate) => candidate.pairKey),
    ["high"],
  );
});

test("applies valid AI name scores while keeping short-number pairs below duplicate confidence", () => {
  const first = createVideo({ id: "first" });
  const second = createVideo({ id: "second" });
  const candidates = [{
    a: first,
    b: second,
    pair: { score: 85, reasons: ["短编号名称一致"] },
    pairKey: "first-second",
  }];
  const pairs = [{ id: "pair-1" }];
  const pairScores = new Map();

  mediaUtils.applyDuplicateNameSimilarityScores(candidates, pairs, new Map([["pair-1", 100]]), pairScores);

  const result = Array.from(pairScores.values())[0];
  assert.equal(result.score, 119);
  assert.equal(result.severity, "suspicious");
  assert.ok(result.reasons.includes("AI 名称相似度 100%"));
});

test("calculates duplicate detection progress across phases and clamps explicit values", () => {
  const progress = {
    processedPairs: 5,
    totalPairs: 10,
    processedFingerprints: 1,
    totalFingerprints: 4,
    processedNamePairs: 1,
    totalNamePairs: 4,
    phase: "metadata",
  };

  assert.equal(mediaUtils.calculateDuplicateDetectionPercent(progress), 25);
  assert.equal(mediaUtils.calculateDuplicateDetectionPercent({ ...progress, phase: "fingerprint" }), 58);
  assert.equal(mediaUtils.calculateDuplicateDetectionPercent({ ...progress, phase: "aiName" }), 85);
  assert.equal(mediaUtils.calculateDuplicateDetectionPercent({ ...progress, totalFingerprints: 0, phase: "fingerprint" }), 80);
  assert.equal(mediaUtils.calculateDuplicateDetectionPercent({ ...progress, totalNamePairs: 0, phase: "aiName" }), 100);
  assert.equal(mediaUtils.calculateDuplicateDetectionPercent(progress, -10), 0);
  assert.equal(mediaUtils.calculateDuplicateDetectionPercent(progress, 140), 100);
});

test("detects duplicate videos incrementally with progress updates", async () => {
  const videos = [
    createVideo({
      id: "root-a|Show/E01.mkv|1000|1",
      name: "Show - 01.mkv",
      relativePath: "Anime/Show/Show - 01.mkv",
      size: 1000,
      duration: 1440,
      width: 1920,
      height: 1080,
    }),
    createVideo({
      id: "root-b|Show/E01 copy.mkv|1002|2",
      name: "Show 01 copy.mkv",
      relativePath: "Backup/Show/Show 01 copy.mkv",
      size: 1002,
      duration: 1441,
      width: 1920,
      height: 1080,
    }),
    createVideo({ id: "other", name: "Other.mp4", relativePath: "Other.mp4", size: 2000, duration: 800 }),
  ];
  const updates = [];

  const groups = await mediaUtils.detectDuplicateVideosWithProgress(videos, {
    yieldEveryPairs: 1,
    onProgress: (progress) => updates.push(progress),
  });

  assert.deepEqual(groups, mediaUtils.detectDuplicateVideos(videos));
  assert.ok(updates.length > 1);
  assert.equal(updates.at(-1).processedPairs, updates.at(-1).totalPairs);
  assert.equal(updates.at(-1).percent, 100);
});

test("reports initial duplicate progress before an aborted metadata scan", async () => {
  const controller = new AbortController();
  const updates = [];
  controller.abort();

  await assert.rejects(
    mediaUtils.detectDuplicateVideosWithProgress([
      createVideo({ id: "first", relativePath: "A/first.mp4" }),
      createVideo({ id: "second", relativePath: "B/second.mp4" }),
    ], {
      signal: controller.signal,
      onProgress: (progress) => updates.push(progress),
    }),
    (error) => error?.name === "AbortError",
  );

  assert.equal(updates.length, 1);
  assert.equal(updates[0].processedPairs, 0);
  assert.equal(updates[0].phase, "metadata");
});

test("detects content-identical videos with different names from fingerprints", async () => {
  const first = createVideo({
    id: "root-a|Movies/Alpha.mkv|2048|1",
    name: "Alpha.mkv",
    relativePath: "Movies/Alpha.mkv",
    size: 2048,
    duration: 1200,
    width: 1920,
    height: 1080,
  });
  const renamed = createVideo({
    id: "root-b|Backup/Renamed.mp4|2048|2",
    name: "Renamed.mp4",
    relativePath: "Backup/Renamed.mp4",
    size: 2048,
    duration: 1200,
    width: 1920,
    height: 1080,
  });
  const sameSizeDifferentContent = createVideo({
    id: "root-c|Other/Other.mp4|2048|3",
    name: "Other.mp4",
    relativePath: "Other/Other.mp4",
    size: 2048,
    duration: 900,
    width: 1280,
    height: 720,
  });

  assert.equal(mediaUtils.detectDuplicateVideos([first, renamed, sameSizeDifferentContent]).length, 1);

  const groups = await mediaUtils.detectDuplicateVideosWithProgress([first, renamed, sameSizeDifferentContent], {
    getContentFingerprint: async (video) => (video.id === sameSizeDifferentContent.id ? "2048:different" : "2048:same"),
  });

  assert.equal(groups.length, 1);
  assert.equal(groups[0].severity, "duplicate");
  assert.equal(groups[0].score, 120);
  assert.deepEqual(groups[0].videos.map((video) => video.id), [renamed.id, first.id]);
  assert.ok(groups[0].reasons.includes("内容指纹一致"));
});

test("reports fingerprint progress and stops before the next fingerprint after cancellation", async () => {
  const controller = new AbortController();
  const fingerprintUpdates = [];
  let fingerprintCalls = 0;
  const videos = [
    createVideo({ id: "first", relativePath: "A/movie.mp4", size: 1000, duration: 1200 }),
    createVideo({ id: "second", relativePath: "B/movie-copy.mp4", size: 1000, duration: 1200 }),
  ];

  await assert.rejects(
    mediaUtils.detectDuplicateVideosWithProgress(videos, {
      signal: controller.signal,
      getContentFingerprint: async () => {
        fingerprintCalls += 1;
        controller.abort();
        return "same";
      },
      onProgress: (progress) => {
        if (progress.phase === "fingerprint") fingerprintUpdates.push(progress.processedFingerprints);
      },
    }),
    (error) => error?.name === "AbortError",
  );

  assert.equal(fingerprintCalls, 1);
  assert.deepEqual(fingerprintUpdates, [0]);
});

test("does not complete when cancellation happens during the final fingerprint", async () => {
  const controller = new AbortController();
  let fingerprintCalls = 0;
  const videos = [
    createVideo({ id: "first", relativePath: "A/movie.mp4", size: 1000, duration: 1200 }),
    createVideo({ id: "second", relativePath: "B/movie-copy.mp4", size: 1000, duration: 1200 }),
  ];

  await assert.rejects(
    mediaUtils.detectDuplicateVideosWithProgress(videos, {
      signal: controller.signal,
      getContentFingerprint: async () => {
        fingerprintCalls += 1;
        if (fingerprintCalls === 2) controller.abort();
        return "same";
      },
    }),
    (error) => error?.name === "AbortError",
  );
  assert.equal(fingerprintCalls, 2);
});

test("selects fingerprint candidates by pair score and distinct-video limit", () => {
  const lowA = createVideo({ id: "low-a", relativePath: "Z/low-a.mp4" });
  const lowB = createVideo({ id: "low-b", relativePath: "Z/low-b.mp4" });
  const highA = createVideo({ id: "high-a", relativePath: "A/high-a.mp4" });
  const highB = createVideo({ id: "high-b", relativePath: "A/high-b.mp4" });
  const bridge = createVideo({ id: "bridge", relativePath: "B/bridge.mp4" });
  const pairs = [
    { a: lowA, b: lowB, pair: { score: 50, reasons: [] } },
    { a: highA, b: highB, pair: { score: 90, reasons: [] } },
    { a: highB, b: bridge, pair: { score: 80, reasons: [] } },
  ];

  assert.deepEqual(
    mediaUtils.selectDuplicateFingerprintCandidates(pairs, 3).map((video) => video.id),
    ["high-a", "high-b", "bridge"],
  );
  assert.deepEqual(mediaUtils.selectDuplicateFingerprintCandidates(pairs, 0), []);
  assert.deepEqual(pairs.map((pair) => pair.a.id), ["low-a", "high-a", "high-b"]);
});

test("skips AI name scoring for pairs already matched by content fingerprints", async () => {
  const first = createVideo({
    id: "first",
    name: "Alpha.mkv",
    relativePath: "A/Alpha.mkv",
    size: 4096,
    duration: 1200,
    width: 1920,
    height: 1080,
  });
  const renamed = createVideo({
    id: "renamed",
    name: "Renamed.mp4",
    relativePath: "B/Renamed.mp4",
    size: 4096,
    duration: 1200,
    width: 1920,
    height: 1080,
  });
  let aiCalls = 0;

  const groups = await mediaUtils.detectDuplicateVideosWithProgress([first, renamed], {
    getContentFingerprint: async () => "4096:same",
    getNameSimilarityScores: async () => {
      aiCalls += 1;
      return new Map();
    },
  });

  assert.equal(aiCalls, 0);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].score, 120);
});

test("continues with local results when AI name scoring fails", async () => {
  const first = createVideo({
    id: "first",
    name: "Show 01.mkv",
    relativePath: "A/Show 01.mkv",
    size: 1000,
  });
  const copy = createVideo({
    id: "copy",
    name: "Show 01 copy.mp4",
    relativePath: "B/Show 01 copy.mp4",
    size: 1004,
  });
  let reportedError = false;

  const groups = await mediaUtils.detectDuplicateVideosWithProgress([first, copy], {
    getNameSimilarityScores: async () => {
      throw new Error("AI failed");
    },
    onNameSimilarityError: () => {
      reportedError = true;
    },
  });

  assert.equal(reportedError, true);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].severity, "suspicious");
});

test("reports AI name progress and stops before the next batch after cancellation", async () => {
  const controller = new AbortController();
  const aiUpdates = [];
  let aiCalls = 0;
  const videos = [
    createVideo({ id: "first", name: "Alpha.mkv", relativePath: "A/Alpha.mkv", size: 1000, duration: 1200 }),
    createVideo({ id: "second", name: "Beta.mkv", relativePath: "B/Beta.mkv", size: 1000, duration: 1200 }),
    createVideo({ id: "third", name: "Gamma.mkv", relativePath: "C/Gamma.mkv", size: 1000, duration: 1200 }),
  ];

  await assert.rejects(
    mediaUtils.detectDuplicateVideosWithProgress(videos, {
      signal: controller.signal,
      aiNameBatchSize: 1,
      getNameSimilarityScores: async () => {
        aiCalls += 1;
        controller.abort();
        return new Map();
      },
      onProgress: (progress) => {
        if (progress.phase === "aiName") aiUpdates.push(progress.processedNamePairs);
      },
    }),
    (error) => error?.name === "AbortError",
  );

  assert.equal(aiCalls, 1);
  assert.deepEqual(aiUpdates, [0]);
});

test("propagates cancellation errors from AI name scoring", async () => {
  const controller = new AbortController();
  let reportedError = false;
  const videos = [
    createVideo({ id: "first", name: "Alpha.mkv", relativePath: "A/Alpha.mkv", size: 1000, duration: 1200 }),
    createVideo({ id: "second", name: "Beta.mkv", relativePath: "B/Beta.mkv", size: 1000, duration: 1200 }),
  ];

  await assert.rejects(
    mediaUtils.detectDuplicateVideosWithProgress(videos, {
      signal: controller.signal,
      getNameSimilarityScores: async () => {
        controller.abort();
        throw new DOMException("aborted", "AbortError");
      },
      onNameSimilarityError: () => {
        reportedError = true;
      },
    }),
    (error) => error?.name === "AbortError",
  );
  assert.equal(reportedError, false);
});

test("rebuilds duplicate groups from remaining pair edges", () => {
  const first = createVideo({ id: "first", name: "A.mkv", relativePath: "A.mkv", size: 1000 });
  const bridge = createVideo({ id: "bridge", name: "B.mkv", relativePath: "B.mkv", size: 1000 });
  const third = createVideo({ id: "third", name: "C.mkv", relativePath: "C.mkv", size: 1000 });
  const groups = [
    {
      id: "manual",
      severity: "suspicious",
      score: 90,
      reasons: ["测试"],
      videos: [first, bridge, third],
      pairs: [
        { key: "first\u0000bridge", aId: "first", bId: "bridge", severity: "suspicious", score: 90, reasons: ["A-B"] },
        { key: "bridge\u0000third", aId: "bridge", bId: "third", severity: "suspicious", score: 90, reasons: ["B-C"] },
      ],
    },
  ];

  assert.equal(mediaUtils.rebuildDuplicateVideoGroups([first, third], groups).length, 0);
});

test("limits local candidate generation for large libraries", async () => {
  const videos = Array.from({ length: 120 }, (_, index) =>
    createVideo({
      id: `video-${index}`,
      name: `Different ${index}.mp4`,
      relativePath: `Library/Different ${index}.mp4`,
      size: 1024 * 1024,
    }),
  );
  const updates = [];

  await mediaUtils.detectDuplicateVideosWithProgress(videos, {
    yieldEveryPairs: 100,
    onProgress: (progress) => updates.push(progress),
  });

  const metadataUpdate = updates.find((progress) => progress.phase === "metadata" && progress.totalPairs > 0);
  assert.ok(metadataUpdate.totalPairs < (videos.length * (videos.length - 1)) / 2);
});

test("duplicate detection scope key changes with mode or video identity", () => {
  const video = createVideo({ id: "video", name: "Video.mp4", relativePath: "Video.mp4", size: 1000, lastModified: 1 });

  assert.notEqual(
    mediaUtils.createDuplicateDetectionScopeKey("all", [video]),
    mediaUtils.createDuplicateDetectionScopeKey("anime", [video]),
  );
  assert.notEqual(
    mediaUtils.createDuplicateDetectionScopeKey("all", [video]),
    mediaUtils.createDuplicateDetectionScopeKey("all", [{ ...video, size: 1001 }]),
  );
});

test("duplicate detection scope key ignores playback-populated metadata", () => {
  const video = createVideo({ id: "video", name: "Video.mp4", relativePath: "Video.mp4", size: 1000, lastModified: 1 });

  assert.equal(
    mediaUtils.createDuplicateDetectionScopeKey("special", [video]),
    mediaUtils.createDuplicateDetectionScopeKey("special", [{ ...video, duration: 100, width: 1920, height: 1080 }]),
  );
});

test("duplicate detection scope key is stable when scan order changes", () => {
  const first = createVideo({ id: "first", relativePath: "A.mp4", size: 1000, lastModified: 1 });
  const second = createVideo({ id: "second", relativePath: "B.mp4", size: 2000, lastModified: 2 });

  assert.equal(
    mediaUtils.createDuplicateDetectionScopeKey("special", [first, second]),
    mediaUtils.createDuplicateDetectionScopeKey("special", [second, first]),
  );
});
