import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import { LocalDataSqliteStore } from "../server/sqliteStorage.mjs";

async function createTempStore() {
  const root = await mkdtemp(path.join(os.tmpdir(), "web-player-sqlite-"));
  const dataRoot = path.join(root, ".local-web-player-data");
  const librariesRoot = path.join(dataRoot, "libraries");
  const photoAlbumsRoot = path.join(dataRoot, "photo-albums");
  await mkdir(librariesRoot, { recursive: true });
  await mkdir(photoAlbumsRoot, { recursive: true });
  const store = new LocalDataSqliteStore({
    dataRoot,
    librariesRoot,
    photoAlbumsRoot,
    indexPath: path.join(dataRoot, "index.json"),
    globalDataPath: path.join(dataRoot, "global.json"),
  });
  return { root, dataRoot, librariesRoot, photoAlbumsRoot, store };
}

test("sqlite store applies the tuned WAL connection settings", async () => {
  const context = await createTempStore();
  try {
    await context.store.initialize();
    assert.equal(context.store.db.prepare("PRAGMA journal_mode").get().journal_mode, "wal");
    assert.equal(context.store.db.prepare("PRAGMA synchronous").get().synchronous, 1);
    assert.equal(context.store.db.prepare("PRAGMA foreign_keys").get().foreign_keys, 1);
    assert.equal(context.store.db.prepare("PRAGMA busy_timeout").get().timeout, 5000);
    assert.equal(context.store.db.prepare("PRAGMA temp_store").get().temp_store, 2);
    assert.equal(context.store.db.prepare("PRAGMA cache_size").get().cache_size, -32768);
    assert.equal(context.store.db.prepare("PRAGMA mmap_size").get().mmap_size, 134217728);
  } finally {
    context.store.close();
    await rm(context.root, { recursive: true, force: true });
  }
});

test("sqlite store preserves actor aliases, actor tags, and an empty manual actor override", async () => {
  const context = await createTempStore();
  try {
    await context.store.initialize();
    context.store.savePlayerDataStore("global", {
      actorProfiles: {
        actor1: { id: "actor1", name: "新名字", aliases: [{ key: "旧名字", label: "旧名字" }, { key: "新名字", label: "新名字" }], updatedAt: 10, gender: "female", height: 159, bust: 101, waist: 55, hip: 84, cup: "J", birthday: "1987-05-25", birthplace: "東京都", amaneActorId: 507, amaneHasImage: true },
        actor2: { id: "actor2", name: "没有外部资料的演员", aliases: [], updatedAt: 11 },
      },
      actorTagDefinitions: { "新名字": { key: "新名字", label: "新名字", updatedAt: 11 } },
      videoActorOverrides: { video1: { actorIds: [], updatedAt: 12 } },
    });
    const stored = context.store.loadPlayerDataStore("global");
    assert.equal(stored.actorProfiles.actor1.name, "新名字");
    assert.equal(stored.actorProfiles.actor1.aliases.length, 2);
    assert.equal(stored.actorProfiles.actor1.gender, "female");
    assert.equal(stored.actorProfiles.actor1.height, 159);
    assert.equal(stored.actorProfiles.actor1.bust, 101);
    assert.equal(stored.actorProfiles.actor1.cup, "J");
    assert.equal(stored.actorProfiles.actor1.amaneActorId, 507);
    assert.equal(stored.actorProfiles.actor1.amaneHasImage, true);
    assert.equal(stored.actorProfiles.actor2.gender, undefined);
    assert.equal(stored.actorTagDefinitions["新名字"].label, "新名字");
    assert.deepEqual(stored.videoActorOverrides.video1.actorIds, []);
    context.store.close();
  } finally {
    await rm(context.root, { recursive: true, force: true });
  }
});

test("sqlite player data patch updates selected fields without clearing deferred data", async () => {
  const context = await createTempStore();
  try {
    await context.store.initialize();
    context.store.savePlayerDataStore("global", {
      items: { video1: { currentTime: 1, duration: 10, completed: false, updatedAt: 1 } },
      videoTags: { video1: ["old"] },
      embeddedSubtitles: [{ id: "subtitle1", videoId: "video1", name: "字幕", relativePath: "video.mkv", format: "vtt" }],
      duplicateDetection: {
        updatedAt: 1,
        pairs: [{ key: "a\u0000b", aId: "a", bId: "b", score: 120, severity: "duplicate", reasons: ["内容指纹一致"] }],
      },
    });

    context.store.patchPlayerDataStore("global", {
      progress: { video1: { currentTime: 5, duration: 10, completed: false, updatedAt: 2 } },
      videoTags: { video1: ["new"] },
    });

    const stored = context.store.loadPlayerDataStore("global");
    assert.equal(stored.items.video1.currentTime, 5);
    assert.deepEqual(stored.videoTags.video1, ["new"]);
    assert.equal(stored.embeddedSubtitles[0].id, "subtitle1");
    // 空 pairs 的"结果"按"没有结果"落库（normalizeDuplicateDetection），这里用真实 pair 验证增量写不会清掉它。
    assert.equal(stored.duplicateDetection.pairs[0].key, "a\u0000b");
  } finally {
    context.store.close();
    await rm(context.root, { recursive: true, force: true });
  }
});

test("sqlite progress preserves playback history across incremental writes", async () => {
  const context = await createTempStore();
  try {
    await context.store.initialize();
    const history = { duration: 100, buckets: Array(200).fill(0), updatedAt: 10 };
    history.buckets[20] = 0.5;
    context.store.upsertProgress("global", "video1", {
      currentTime: 11,
      duration: 100,
      completed: false,
      history,
      updatedAt: 10,
    });
    assert.deepEqual(context.store.loadPlayerDataStore("global").items.video1.history, history);

    context.store.upsertProgress("global", "video1", {
      currentTime: 12,
      duration: 100,
      completed: false,
      updatedAt: 20,
    });
    assert.deepEqual(context.store.loadPlayerDataStore("global").items.video1.history, history);
  } finally {
    context.store.close();
    await rm(context.root, { recursive: true, force: true });
  }
});

test("sqlite store imports legacy player and photo album json once", async () => {
  const context = await createTempStore();
  try {
    await writeFile(
      path.join(context.dataRoot, "global.json"),
      JSON.stringify({
        version: 5,
        items: {
          video1: { currentTime: 12, duration: 30, completed: false, updatedAt: 1000 },
        },
        favorites: ["video1"],
        videoRatings: { video1: 8.5 },
        videoTags: { video1: ["Tag A"] },
        videoStats: {},
        watchActivity: {
          "2026-06-29::video1": {
            date: "2026-06-29",
            videoId: "video1",
            watchedSeconds: 90,
            playCount: 1,
            completedCount: 0,
            emissionCount: 0,
            updatedAt: 3000,
          },
        },
        videoHighlights: {
          video1: [{ id: "mark-1", startTime: 12, endTime: 18, tag: "名场面", updatedAt: 1200 }],
        },
        videoEditSegments: {
          video1: [{ id: "edit-1", startTime: 5, endTime: 20, updatedAt: 1250 }],
        },
        tagMergeDecisions: {},
        embeddedSubtitles: [],
        preferences: { playlistSortMode: "size" },
        settings: { volume: 0.4, skipFolderAccessPrompt: true },
        metadata: { id: "global", name: "全局媒体库", videoCount: 1, scannedFiles: 1, updatedAt: 1000, mediaRoots: [] },
      }),
      "utf8",
    );
    await writeFile(
      path.join(context.photoAlbumsRoot, "global.json"),
      JSON.stringify({
        version: 1,
        favorites: ["album1"],
        progress: { album1: { imageIndex: 2, completed: false, updatedAt: 2000 } },
        coverImageByAlbumId: { album1: "image-2" },
        albumTags: { album1: ["剧情", "AI-字幕"] },
        preferences: { sortMode: "name", favoritesOnly: true },
      }),
      "utf8",
    );

    await context.store.initialize();
    const playerStore = context.store.loadPlayerDataStore("global");
    const photoStore = context.store.loadPhotoAlbumStore();

    assert.equal(playerStore.items.video1.currentTime, 12);
    assert.deepEqual(playerStore.favorites, ["video1"]);
    assert.deepEqual(playerStore.videoRatings, { video1: 8.5 });
    assert.deepEqual(playerStore.videoTags.video1, ["Tag A"]);
    assert.equal(playerStore.watchActivity["2026-06-29::video1"].watchedSeconds, 90);
    assert.deepEqual(playerStore.videoHighlights.video1, [{ id: "mark-1", startTime: 12, endTime: 18, tag: "名场面", updatedAt: 1200 }]);
    assert.deepEqual(playerStore.videoEditSegments.video1, [{ id: "edit-1", startTime: 5, endTime: 20, updatedAt: 1250 }]);
    assert.equal(playerStore.preferences.playlistSortMode, "size");
    assert.equal(photoStore.progress.album1.imageIndex, 2);
    assert.equal(photoStore.coverImageByAlbumId.album1, "image-2");
    assert.deepEqual(photoStore.albumTags.album1, ["剧情", "AI-字幕"]);

    context.store.close();
    context.store = new LocalDataSqliteStore({
      dataRoot: context.dataRoot,
      librariesRoot: context.librariesRoot,
      photoAlbumsRoot: context.photoAlbumsRoot,
      indexPath: path.join(context.dataRoot, "index.json"),
      globalDataPath: path.join(context.dataRoot, "global.json"),
    });
    await writeFile(path.join(context.dataRoot, "global.json"), JSON.stringify({ version: 5, items: {} }), "utf8");
    await context.store.initialize();

    assert.equal(context.store.loadPlayerDataStore("global").items.video1.currentTime, 12);
  } finally {
    context.store.close();
    await rm(context.root, { recursive: true, force: true });
  }
});

test("sqlite incremental writes keep unrelated player data", async () => {
  const context = await createTempStore();
  try {
    await context.store.initialize();
    context.store.savePlayerDataStore("global", {
      version: 5,
      items: {
        video1: { currentTime: 1, duration: 10, completed: false, updatedAt: 1000 },
      },
      favorites: [],
      videoRatings: { video1: 4 },
      videoTags: { video1: ["Old"] },
      videoStats: {},
      watchActivity: {},
      videoHighlights: {},
      tagMergeDecisions: {},
      embeddedSubtitles: [],
      preferences: { playlistSortMode: "size" },
      settings: { volume: 0.5, skipFolderAccessPrompt: false },
    });

    context.store.upsertProgress("global", "video1", { currentTime: 5, duration: 10, completed: false, updatedAt: 2000 });
    context.store.setVideoRating("global", "video1", 9);
    context.store.replaceVideoTags("global", "video1", ["New"]);
    context.store.replaceVideoHighlights("global", "video1", [{ id: "h1", startTime: 8, endTime: 15, tag: " 高能 ", source: "auto", confidence: 0.82, detectedStartTime: 7.5, analyzerVersion: 2, adjustedAt: 2300, updatedAt: 2200 }]);
    context.store.replaceVideoEditSegments("global", "video1", [
      { id: "edit-2", startTime: 30, endTime: 40, updatedAt: 2400 },
      { id: "edit-1", startTime: 5, endTime: 20, updatedAt: 2350 },
      { id: "bad", startTime: 20, endTime: 10, updatedAt: 2450 },
    ]);
    context.store.upsertWatchActivity("global", {
      date: "2026-06-29",
      videoId: "video1",
      watchedSeconds: 44,
      playCount: 2,
      completedCount: 1,
      emissionCount: 0,
      updatedAt: 2300,
    });
    context.store.setPreferenceValue("global", "playlistSortMode", "rating");
    context.store.setSettingValue("global", "theme", "light");

    const store = context.store.loadPlayerDataStore("global");
    assert.equal(store.items.video1.currentTime, 5);
    assert.deepEqual(store.videoRatings, { video1: 9 });
    assert.deepEqual(store.videoTags.video1, ["New"]);
    assert.deepEqual(store.videoHighlights.video1, [{ id: "h1", startTime: 8, endTime: 15, tag: "高能", source: "auto", confidence: 0.82, detectedStartTime: 7.5, analyzerVersion: 2, adjustedAt: 2300, updatedAt: 2200 }]);
    assert.deepEqual(store.videoEditSegments.video1, [
      { id: "edit-1", startTime: 5, endTime: 20, updatedAt: 2350 },
      { id: "edit-2", startTime: 30, endTime: 40, updatedAt: 2400 },
    ]);
    assert.deepEqual(store.watchActivity["2026-06-29::video1"], {
      date: "2026-06-29",
      videoId: "video1",
      watchedSeconds: 44,
      playCount: 2,
      completedCount: 1,
      emissionCount: 0,
      updatedAt: 2300,
    });
    assert.equal(store.preferences.playlistSortMode, "rating");
    assert.equal(store.settings.theme, "light");
    assert.equal(store.settings.volume, 0.5);
  } finally {
    context.store.close();
    await rm(context.root, { recursive: true, force: true });
  }
});

test("sqlite montage metadata migration copies descriptive data without playback data", async () => {
  const context = await createTempStore();
  try {
    await context.store.initialize();
    context.store.savePlayerDataStore("global", {
      items: { source: { currentTime: 12, duration: 60, completed: false, updatedAt: 1 } },
      favorites: ["source"],
      videoRatings: { source: 9 },
      videoComments: { source: "原片评论" },
      videoTags: { source: ["剧情", "收藏级"] },
      actorProfiles: { actor1: { id: "actor1", name: "演员一", aliases: [], updatedAt: 1 } },
      videoActorOverrides: { source: { actorIds: ["actor1"], updatedAt: 1 } },
      videoStats: { source: { totalPlayedSeconds: 30, playCount: 2, durationSeconds: 60, emissionCount: 1, updatedAt: 1 } },
      watchActivity: { "2026-07-22::source": { date: "2026-07-22", videoId: "source", watchedSeconds: 30, playCount: 2, completedCount: 0, emissionCount: 1, updatedAt: 1 } },
      videoEditSegments: { source: [{ id: "e1", startTime: 5, endTime: 20, updatedAt: 1 }] },
    });

    context.store.copyVideoMetadata("global", "source", "target", {
      actorIds: ["actor1"],
      highlights: [{ id: "edit-h1-1", startTime: 2, endTime: 5, tag: "高能", updatedAt: 2 }],
    });

    const stored = context.store.loadPlayerDataStore("global");
    assert.equal(stored.favorites.includes("target"), true);
    assert.deepEqual(stored.videoTags.target, ["剧情", "收藏级"]);
    assert.equal(stored.videoRatings.target, 9);
    assert.equal(stored.videoComments.target, "原片评论");
    assert.deepEqual(stored.videoActorOverrides.target.actorIds, ["actor1"]);
    assert.deepEqual(stored.videoHighlights.target, [{ id: "edit-h1-1", startTime: 2, endTime: 5, tag: "高能", updatedAt: 2 }]);
    assert.equal(stored.items.target, undefined);
    assert.equal(stored.videoStats.target, undefined);
    assert.equal(Object.values(stored.watchActivity).some((item) => item.videoId === "target"), false);
    assert.equal(stored.videoEditSegments.target, undefined);
  } finally {
    context.store.close();
    await rm(context.root, { recursive: true, force: true });
  }
});

test("sqlite player data patches keep the single duplicate detection result", async () => {
  const context = await createTempStore();
  try {
    await context.store.initialize();
    const result = {
      updatedAt: 100,
      message: "检测完成",
      pairs: [{
        key: "a\u0000b",
        aId: "a",
        bId: "b",
        score: 120,
        severity: "duplicate",
        reasons: ["内容指纹一致"],
      }],
    };
    context.store.patchPlayerDataStore("global", { duplicateDetection: result });
    // 不带该字段的增量写入不能把已落库的那一份结果擦掉。
    context.store.patchPlayerDataStore("global", {
      progress: { video1: { currentTime: 5, duration: 10, completed: false, updatedAt: 200 } },
    });

    context.store.close();
    context.store = new LocalDataSqliteStore({
      dataRoot: context.dataRoot,
      librariesRoot: context.librariesRoot,
      photoAlbumsRoot: context.photoAlbumsRoot,
      indexPath: path.join(context.dataRoot, "index.json"),
      globalDataPath: path.join(context.dataRoot, "global.json"),
    });
    await context.store.initialize();

    const store = context.store.loadPlayerDataStore("global");
    assert.deepEqual(store.duplicateDetection, result);
    assert.equal("duplicateDetections" in store, false);

    // 显式写 null 才是"没有检测结果"，读取端要能区分出来。
    context.store.patchPlayerDataStore("global", { duplicateDetection: null });
    assert.equal(context.store.loadPlayerDataStore("global").duplicateDetection, null);
  } finally {
    context.store.close();
    await rm(context.root, { recursive: true, force: true });
  }
});

test("sqlite imports legacy duplicate detection json", async () => {
  const context = await createTempStore();
  try {
    await writeFile(
      path.join(context.dataRoot, "global.json"),
      JSON.stringify({
        version: 5,
        items: {},
        favorites: [],
        duplicateDetection: {
          scopeKey: "special\nvideo-a",
          updatedAt: 100,
          pairs: [{
            key: "a\u0000b",
            aId: "a",
            bId: "b",
            score: 120,
            severity: "duplicate",
            reasons: ["内容指纹一致"],
          }],
        },
      }),
      "utf8",
    );

    await context.store.initialize();
    const store = context.store.loadPlayerDataStore("global");

    // 单份结果按原 scopeKey 落库，不再派生媒体模式字段。
    assert.equal(store.duplicateDetection.scopeKey, "special\nvideo-a");
    assert.equal("mode" in store.duplicateDetection, false);
    assert.equal(store.duplicateDetection.pairs[0].key, "a\u0000b");
  } finally {
    context.store.close();
    await rm(context.root, { recursive: true, force: true });
  }
});

test("sqlite store merges duplicate watch activity identities during full replacement", async () => {
  const context = await createTempStore();
  try {
    await context.store.initialize();
    context.store.savePlayerDataStore("global", {
      watchActivity: {
        staleKey: { date: "2026-09-11", videoId: "video1", watchedSeconds: 80, playCount: 1, completedCount: 1, emissionCount: 0, updatedAt: 100 },
        currentKey: { date: "2026-09-11", videoId: "video1", watchedSeconds: 120, playCount: 2, completedCount: 0, emissionCount: 3, updatedAt: 200 },
      },
    });

    assert.deepEqual(context.store.loadPlayerDataStore("global").watchActivity["2026-09-11::video1"], {
      date: "2026-09-11",
      videoId: "video1",
      watchedSeconds: 120,
      playCount: 2,
      completedCount: 1,
      emissionCount: 3,
      updatedAt: 200,
    });
  } finally {
    context.store.close();
    await rm(context.root, { recursive: true, force: true });
  }
});

test("sqlite stores recommendation segments and feedback by video", async () => {
  const context = await createTempStore();
  try {
    await context.store.initialize();
    context.store.saveRecommendationSegment("video-a", { startTime: 10, analyzedAt: 100 });
    context.store.saveRecommendationSegment("video-b", { startTime: 20, analyzedAt: 200 });
    context.store.saveRecommendationFeedback("video-a", { skipped: 1, updatedAt: 300 });
    context.store.saveRecommendationSegment("video-a", { startTime: 30, analyzedAt: 400 });

    assert.deepEqual(context.store.loadRecommendationCache(), {
      segments: {
        "video-a": { startTime: 30, analyzedAt: 400 },
        "video-b": { startTime: 20, analyzedAt: 200 },
      },
      feedback: {
        "video-a": { skipped: 1, updatedAt: 300 },
      },
    });
  } finally {
    context.store.close();
    await rm(context.root, { recursive: true, force: true });
  }
});

test("sqlite imports the legacy recommendations json once", async () => {
  const context = await createTempStore();
  try {
    await writeFile(path.join(context.dataRoot, "recommendations.json"), JSON.stringify({
      segments: { "video-a": { startTime: 10, analyzedAt: 100 } },
      feedback: { "video-a": { completed: 1, updatedAt: 200 } },
    }));
    await context.store.initialize();

    assert.deepEqual(context.store.loadRecommendationCache(), {
      segments: { "video-a": { startTime: 10, analyzedAt: 100 } },
      feedback: { "video-a": { completed: 1, updatedAt: 200 } },
    });

    context.store.saveRecommendationFeedback("video-a", { completed: 2, updatedAt: 300 });
    context.store.close();
    context.store = new LocalDataSqliteStore({
      dataRoot: context.dataRoot,
      librariesRoot: context.librariesRoot,
      photoAlbumsRoot: context.photoAlbumsRoot,
      indexPath: path.join(context.dataRoot, "index.json"),
      globalDataPath: path.join(context.dataRoot, "global.json"),
    });
    await context.store.initialize();
    assert.deepEqual(context.store.loadRecommendationCache().feedback["video-a"], { completed: 2, updatedAt: 300 });
  } finally {
    context.store.close();
    await rm(context.root, { recursive: true, force: true });
  }
});

test("sqlite initialization migrates high energy highlight tags into existing databases", async () => {
  const context = await createTempStore();
  try {
    await mkdir(context.dataRoot, { recursive: true });
    const db = new DatabaseSync(path.join(context.dataRoot, "web-player.sqlite"));
    db.exec(`
      CREATE TABLE meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
      INSERT INTO meta (key, value, updated_at) VALUES ('legacy_json_imported_at', '1', 1);
      CREATE TABLE video_highlights (
        library_id TEXT NOT NULL,
        video_id TEXT NOT NULL,
        highlight_id TEXT NOT NULL,
        start_time REAL NOT NULL,
        end_time REAL NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (library_id, video_id, highlight_id)
      );
    `);
    db.close();

    await context.store.initialize();
    context.store.replaceVideoHighlights("global", "video1", [
      { id: "h1", startTime: 8, endTime: 15, tag: "名场面", source: "auto", confidence: 0.82, detectedStartTime: 7.5, analyzerVersion: 2, adjustedAt: 2300, updatedAt: 2200 },
    ]);

    assert.deepEqual(context.store.loadPlayerDataStore("global").videoHighlights.video1, [
      { id: "h1", startTime: 8, endTime: 15, tag: "名场面", source: "auto", confidence: 0.82, detectedStartTime: 7.5, analyzerVersion: 2, adjustedAt: 2300, updatedAt: 2200 },
    ]);
  } finally {
    context.store.close();
    await rm(context.root, { recursive: true, force: true });
  }
});

test("sqlite photo album cover preferences can be updated independently", async () => {
  const context = await createTempStore();
  try {
    await context.store.initialize();
    context.store.savePhotoAlbumStore({
      version: 1,
      favorites: ["album1"],
      progress: {},
      coverImageByAlbumId: { album1: "img-a" },
      albumTags: {},
      preferences: { sortMode: "updated", favoritesOnly: false },
    });

    context.store.setPhotoAlbumCoverPreference("album1", "img-b");
    context.store.setPhotoAlbumCoverPreference("album2", "img-c");
    context.store.setPhotoAlbumCoverPreference("album2", "");

    const store = context.store.loadPhotoAlbumStore();
    assert.deepEqual(store.favorites, ["album1"]);
    assert.deepEqual(store.coverImageByAlbumId, { album1: "img-b" });
  } finally {
    context.store.close();
    await rm(context.root, { recursive: true, force: true });
  }
});

test("sqlite photo album tags can be updated independently", async () => {
  const context = await createTempStore();
  try {
    await context.store.initialize();
    context.store.savePhotoAlbumStore({
      version: 1,
      favorites: [],
      progress: {},
      coverImageByAlbumId: {},
      albumTags: { album1: ["旧标签"] },
      preferences: { sortMode: "updated", favoritesOnly: false },
    });

    context.store.replacePhotoAlbumTags("album1", ["剧情", "剧情 ", "AI-字幕", "ＡＩ字幕"]);

    const store = context.store.loadPhotoAlbumStore();
    assert.deepEqual(store.albumTags, { album1: ["剧情", "AI-字幕"] });
  } finally {
    context.store.close();
    await rm(context.root, { recursive: true, force: true });
  }
});

test("sqlite database status includes wal and shm sidecar files", async () => {
  const context = await createTempStore();
  try {
    await context.store.initialize();
    context.store.close();
    await writeFile(path.join(context.dataRoot, "web-player.sqlite-wal"), "wal", "utf8");
    await writeFile(path.join(context.dataRoot, "web-player.sqlite-shm"), "shm", "utf8");

    const status = await context.store.createDatabaseStatusItem();
    assert.equal(status.clearable, false);

    assert.equal(status.id, "sqlite-database");
    assert.equal(status.files, 3);
    assert.ok(status.bytes >= 6);
    assert.ok(status.updatedAt);
  } finally {
    context.store.close();
    await rm(context.root, { recursive: true, force: true });
  }
});

test("sqlite progress upsert ignores stale writes and preserves known duration", async () => {
  const context = await createTempStore();
  try {
    await context.store.initialize();

    context.store.upsertProgress("global", "video1", {
      currentTime: 80,
      duration: 120,
      completed: false,
      updatedAt: 3000,
    });
    context.store.upsertProgress("global", "video1", {
      currentTime: 5,
      duration: 10,
      completed: false,
      updatedAt: 2000,
    });

    let store = context.store.loadPlayerDataStore("global");
    assert.equal(store.items.video1.currentTime, 80);
    assert.equal(store.items.video1.duration, 120);
    assert.equal(store.items.video1.updatedAt, 3000);

    context.store.upsertProgress("global", "video1", {
      currentTime: 90,
      duration: 0,
      completed: false,
      updatedAt: 4000,
    });

    store = context.store.loadPlayerDataStore("global");
    assert.equal(store.items.video1.currentTime, 90);
    assert.equal(store.items.video1.duration, 120);
    assert.equal(store.items.video1.updatedAt, 4000);
  } finally {
    context.store.close();
    await rm(context.root, { recursive: true, force: true });
  }
});

test("sqlite media probe cache is keyed by file identity", async () => {
  const context = await createTempStore();
  try {
    await context.store.initialize();
    const result = {
      canRemux: false,
      metadata: { duration: 12, width: 1920, height: 1080 },
      playability: {
        status: "direct",
        reason: "视频可直接播放。",
        videoCodec: "h264",
        audioCodec: "aac",
      },
      probe: { format: { duration: 12 }, video: { codec: "h264" }, audio: { codec: "aac" } },
    };

    context.store.saveMediaProbeCache("root-a", "movie.mp4", { size: 100, lastModified: 200 }, result);

    assert.deepEqual(
      context.store.getMediaProbeCache("root-a", "movie.mp4", { size: 100, lastModified: 200 }),
      result,
    );
    assert.equal(context.store.getMediaProbeCache("root-a", "movie.mp4", { size: 101, lastModified: 200 }), null);
    assert.equal(context.store.getMediaProbeCache("root-a", "movie.mp4", { size: 100, lastModified: 201 }), null);
  } finally {
    context.store.close();
    await rm(context.root, { recursive: true, force: true });
  }
});

test("sqlite photo album scan cache loads summaries and album images separately", async () => {
  const context = await createTempStore();
  try {
    await context.store.initialize();
    const images = [0, 1, 2].map((index) => ({
      id: `image-${index}`,
      name: `${index}.jpg`,
      relativePath: `album/${index}.jpg`,
      url: `/media/album/${index}.jpg`,
      size: 100 + index,
      lastModified: 200 + index,
      mediaRootId: "photos",
      index,
    }));
    context.store.savePhotoAlbumScanCache({
      rootId: "root",
      rootName: "Photos",
      scannedFiles: images.length,
      updatedAt: 300,
      albums: [{
        id: "album",
        title: "Album",
        relativePath: "album",
        mediaRootId: "photos",
        mediaRootLabel: "Photos",
        coverImageUrl: images[0].url,
        imageCount: images.length,
        totalSize: images.reduce((sum, image) => sum + image.size, 0),
        updatedAt: 202,
        folderModifiedAt: 150,
        images,
      }],
    });

    const summary = context.store.loadLatestPhotoAlbumScanCache({ includeImages: false });
    assert.equal(summary.albums[0].imageCount, 3);
    assert.equal(summary.albums[0].folderModifiedAt, 150);
    assert.deepEqual(summary.albums[0].images, [images[0]]);
    assert.deepEqual(context.store.loadPhotoAlbumScanCacheImages("album"), images);
    assert.equal(context.store.loadPhotoAlbumScanCacheImages("missing"), null);

    assert.equal(context.store.replacePhotoAlbumScanCacheAlbum({
      albumId: "album",
      album: { ...summary.albums[0], imageCount: 2, images: images.slice(1) },
      scannedFilesDelta: -1,
      updatedAt: 400,
    }), true);
    assert.deepEqual(context.store.loadPhotoAlbumScanCacheImages("album"), images.slice(1));
    assert.equal(context.store.loadLatestPhotoAlbumScanCache({ includeImages: false }).scannedFiles, 2);

    assert.equal(context.store.replacePhotoAlbumScanCacheAlbum({
      albumId: "album",
      album: null,
      scannedFilesDelta: -2,
      updatedAt: 500,
    }), true);
    const empty = context.store.loadLatestPhotoAlbumScanCache({ includeImages: false });
    assert.equal(empty.scannedFiles, 0);
    assert.deepEqual(empty.albums, []);
  } finally {
    context.store.close();
    await rm(context.root, { recursive: true, force: true });
  }
});

test("sqlite initialization migrates the legacy photo album scan json", async () => {
  const context = await createTempStore();
  const legacyImage = {
    id: "legacy-image",
    name: "legacy.jpg",
    relativePath: "legacy/legacy.jpg",
    url: "/media/legacy.jpg",
    size: 123,
    lastModified: 456,
    mediaRootId: "photos",
    index: 0,
  };
  const legacyDb = new DatabaseSync(path.join(context.dataRoot, "web-player.sqlite"));
  legacyDb.exec("CREATE TABLE photo_album_scan_caches (root_id TEXT PRIMARY KEY, root_name TEXT NOT NULL, albums_json TEXT NOT NULL, scanned_files INTEGER NOT NULL, updated_at INTEGER NOT NULL)");
  legacyDb.prepare("INSERT INTO photo_album_scan_caches VALUES (?, ?, ?, ?, ?)").run("legacy-root", "Legacy", JSON.stringify([{
    id: "legacy-album",
    title: "Legacy album",
    relativePath: "legacy",
    mediaRootId: "photos",
    mediaRootLabel: "Photos",
    coverImageUrl: legacyImage.url,
    imageCount: 1,
    totalSize: 123,
    updatedAt: 456,
    images: [legacyImage],
  }]), 1, 500);
  legacyDb.close();

  try {
    await context.store.initialize();
    assert.equal(context.store.hasTable("photo_album_scan_caches"), false);
    assert.equal(context.store.getMeta("schema_version"), "10");
    assert.deepEqual(context.store.loadPhotoAlbumScanCacheImages("legacy-album"), [legacyImage]);
  } finally {
    context.store.close();
    await rm(context.root, { recursive: true, force: true });
  }
});

test("sqlite initialization drops tables left by removed features", async () => {
  const context = await createTempStore();
  // 旧库在弹幕功能还在时会建这两张表；功能删除后启动迁移必须把它们丢掉，
  // 否则"本地缓存状态"里会一直多出一个没人写得进去的分组。
  const obsoleteTables = ["danmaku_selections", "danmaku_preferences"];
  const legacyDb = new DatabaseSync(path.join(context.dataRoot, "web-player.sqlite"));
  legacyDb.exec(`
    CREATE TABLE danmaku_selections (library_id TEXT NOT NULL, video_id TEXT NOT NULL, source_id TEXT NOT NULL, source_name TEXT NOT NULL, provider TEXT NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY (library_id, video_id));
    CREATE TABLE danmaku_preferences (library_id TEXT PRIMARY KEY, preferences_json TEXT NOT NULL, updated_at INTEGER NOT NULL);
  `);
  legacyDb.close();

  try {
    await context.store.initialize();
    for (const table of obsoleteTables) {
      assert.equal(context.store.hasTable(table), false, `${table} 应被启动迁移丢弃`);
    }
    const groupIds = context.store.createDatabaseCacheGroupStats().map((group) => group.id);
    assert.ok(!groupIds.includes("db-subtitle-danmaku"));
  } finally {
    context.store.close();
    await rm(context.root, { recursive: true, force: true });
  }
});

test("sqlite media root scan cache stores the latest global scan", async () => {
  const context = await createTempStore();
  try {
    await context.store.initialize();
    const cache = {
      version: 1,
      videos: [
        {
          id: "anime|Show/01.mkv|100|200",
          name: "01.mkv",
          relativePath: "Show/01.mkv",
          url: "/api/media/anime/Show/01.mkv",
          size: 100,
          lastModified: 200,
          mediaRootId: "anime",
          playbackSource: "server",
        },
      ],
      subtitles: [],
      scannedFiles: 1,
      filteredSmallVideos: 0,
      metadata: {
        id: "global",
        name: "全局媒体库",
        videoCount: 1,
        scannedFiles: 1,
        updatedAt: 1234,
        mediaRoots: [
          { id: "anime", label: "Anime", source: "local", status: "ready", videoCount: 1, scannedFiles: 1, updatedAt: 1234 },
        ],
      },
      updatedAt: 1234,
    };

    context.store.saveMediaRootScanCache(cache);

    assert.deepEqual(context.store.loadMediaRootScanCache(), cache);
  } finally {
    context.store.close();
    await rm(context.root, { recursive: true, force: true });
  }
});

test("sqlite full save preserves favorite and tag created_at ordering", async () => {
  const context = await createTempStore();
  try {
    await context.store.initialize();
    // 用 per-key 写入制造不同的 created_at：video-b 最早收藏，标签A 先于 标签B
    context.store.setFavorite("global", "video-b", true);
    await new Promise((resolve) => setTimeout(resolve, 2));
    context.store.setFavorite("global", "video-a", true);
    await new Promise((resolve) => setTimeout(resolve, 2));
    context.store.setFavorite("global", "video-c", true);
    context.store.replaceVideoTags("global", "video-a", ["标签A"]);
    await new Promise((resolve) => setTimeout(resolve, 2));
    context.store.replaceVideoTags("global", "video-a", ["标签A", "标签B"]);

    // 全量保存不得把收藏/标签的 created_at 重置为同一时刻
    context.store.savePlayerDataStore("global", {
      favorites: ["video-b", "video-a", "video-c"],
      videoTags: { "video-a": ["标签A", "标签B"] },
    });

    const stored = context.store.loadPlayerDataStore("global");
    assert.deepEqual(stored.favorites, ["video-b", "video-a", "video-c"]);
    assert.deepEqual(stored.videoTags["video-a"], ["标签A", "标签B"]);
  } finally {
    context.store.close();
    await rm(context.root, { recursive: true, force: true });
  }
});

test("sqlite photo album scan cache can load each root independently", async () => {
  const context = await createTempStore();
  try {
    await context.store.initialize();
    for (const [rootId, updatedAt] of [["browser-photo-libraries", 300], ["server-photo-albums", 400]]) {
      context.store.savePhotoAlbumScanCache({
        rootId,
        rootName: rootId,
        scannedFiles: 1,
        updatedAt,
        albums: [{
          id: `${rootId}-album`,
          title: rootId,
          relativePath: rootId,
          mediaRootId: rootId,
          images: [{
            id: `${rootId}-image`,
            name: "cover.jpg",
            relativePath: `${rootId}/cover.jpg`,
            url: `/${rootId}/cover.jpg`,
            size: 1,
            lastModified: updatedAt,
            mediaRootId: rootId,
            index: 0,
          }],
        }],
      });
    }

    const browserCache = context.store.loadLatestPhotoAlbumScanCache({ rootId: "browser-photo-libraries" });
    const serverCache = context.store.loadLatestPhotoAlbumScanCache({ rootId: "server-photo-albums" });
    assert.equal(browserCache.rootId, "browser-photo-libraries");
    assert.equal(serverCache.rootId, "server-photo-albums");
    assert.equal(context.store.loadPhotoAlbumScanCacheImages("browser-photo-libraries-album", "server-photo-albums"), null);
    assert.equal(context.store.loadPhotoAlbumScanCacheImages("browser-photo-libraries-album", "browser-photo-libraries")[0].id, "browser-photo-libraries-image");
  } finally {
    context.store.close();
    await rm(context.root, { recursive: true, force: true });
  }
});

test("sqlite stores video version relation groups and members independently", async () => {
  const context = await createTempStore();
  try {
    await context.store.initialize();
    const group = {
      id: "vvg-movie",
      sourceVideoId: "movies|Movie.mkv|100|200",
      confidence: "explicit",
      createdAt: 10,
      updatedAt: 20,
      members: [
        { videoId: "movies|Movie.mkv|100|200", role: "original", sequence: 1, source: "generated" },
        { videoId: "movies|Movie-edit.mp4|120|220", role: "edit", sequence: 1, source: "generated" },
      ],
    };
    context.store.upsertVideoVersionRelationGroup("global", group);

    assert.deepEqual(context.store.loadVideoVersionRelationGroups("global"), [group]);
    context.store.deleteVideoVersionRelationMember("global", group.id, group.members[1].videoId);
    assert.deepEqual(context.store.loadVideoVersionRelationGroups("global")[0].members, [group.members[0]]);
  } finally {
    context.store.close();
    await rm(context.root, { recursive: true, force: true });
  }
});

test("sqlite view loads only query their view tables", async () => {
  const context = await createTempStore();
  try {
    await context.store.initialize();

    // 空库：视图加载返回视图形状（空字段），全量加载返回 null
    const emptyDeferred = context.store.loadPlayerDataStore("global", "deferred");
    assert.equal(Object.hasOwn(emptyDeferred, "videoHighlights"), true);
    assert.equal(context.store.loadPlayerDataStore("global"), null);

    context.store.savePlayerDataStore("global", {
      items: { "video-1": { currentTime: 1, duration: 10, completed: false, updatedAt: 1 } },
      favorites: ["video-1"],
      videoHighlights: { "video-1": [{ id: "h1", startTime: 1, endTime: 2, updatedAt: 1 }] },
      embeddedSubtitles: [{ id: "sub1", videoId: "video-1", name: "字幕", relativePath: "a.mkv", format: "vtt" }],
    });

    const startup = context.store.loadPlayerDataStore("global", "startup");
    assert.equal(startup.items["video-1"].currentTime, 1);
    assert.deepEqual(startup.favorites, ["video-1"]);
    assert.equal(Object.hasOwn(startup, "videoHighlights"), false);
    assert.equal(Object.hasOwn(startup, "embeddedSubtitles"), false);

    const deferred = context.store.loadPlayerDataStore("global", "deferred");
    assert.deepEqual(deferred.videoHighlights["video-1"], [{ id: "h1", startTime: 1, endTime: 2, updatedAt: 1 }]);
    assert.equal(deferred.embeddedSubtitles[0].id, "sub1");
    assert.equal(Object.hasOwn(deferred, "items"), false);
    assert.equal(Object.hasOwn(deferred, "favorites"), false);

    // 全量加载仍返回全部字段
    const full = context.store.loadPlayerDataStore("global");
    assert.equal(full.items["video-1"].currentTime, 1);
    assert.equal(full.videoHighlights["video-1"].length, 1);
    assert.equal(full.embeddedSubtitles.length, 1);
  } finally {
    context.store.close();
    await rm(context.root, { recursive: true, force: true });
  }
});

test("sqlite patch only rewrites the patched field tables and preserves favorites order", async () => {
  const context = await createTempStore();
  try {
    await context.store.initialize();
    context.store.savePlayerDataStore("global", {
      items: { "video-1": { currentTime: 1, duration: 10, completed: false, updatedAt: 1 } },
      favorites: [],
      videoTags: { "video-1": ["旧标签"] },
      embeddedSubtitles: [{ id: "sub1", videoId: "video-1", name: "字幕", relativePath: "a.mkv", format: "vtt" }],
    });
    // 先收藏 video-2，稍后收藏 video-1 → 顺序应保持 video-2 在前
    context.store.setFavorite("global", "video-2", true);
    await new Promise((resolve) => setTimeout(resolve, 2));
    context.store.setFavorite("global", "video-1", true);

    context.store.patchPlayerDataStore("global", { favorites: ["video-2", "video-1"] });
    const stored = context.store.loadPlayerDataStore("global");
    assert.deepEqual(stored.favorites, ["video-2", "video-1"]);
    // 未 patch 的字段原样保留
    assert.equal(stored.items["video-1"].currentTime, 1);
    assert.deepEqual(stored.videoTags["video-1"], ["旧标签"]);
    assert.equal(stored.embeddedSubtitles[0].id, "sub1");
    // 空 patch 是 no-op，不抛错
    context.store.patchPlayerDataStore("global", {});
  } finally {
    context.store.close();
    await rm(context.root, { recursive: true, force: true });
  }
});

test("影片处理任务快照可跨进程读回，未完成任务单独列出且历史不会无限增长", async () => {
  const context = await createTempStore();
  try {
    await context.store.initialize();
    context.store.saveMediaProcessingTask({
      id: "task-1",
      kind: "lada",
      videoName: "Movie.mkv",
      sourcePath: "D:\\Media\\Movie.mkv",
      progress: 40,
      status: "正在修复影片 40%",
      state: "running",
      startedAt: 1000,
      updatedAt: 2000,
    });
    context.store.saveMediaProcessingTask({
      id: "task-1",
      kind: "lada",
      videoName: "Movie.mkv",
      sourcePath: "D:\\Media\\Movie.mkv",
      progress: 55,
      status: "正在修复影片 55%",
      state: "running",
      startedAt: 1000,
      updatedAt: 3000,
    });

    const latest = context.store.loadMediaProcessingTaskSnapshot();
    assert.equal(latest.id, "task-1");
    assert.equal(latest.progress, 55);
    assert.equal(context.store.loadMediaProcessingTaskSnapshot("task-1").status, "正在修复影片 55%");
    assert.deepEqual(
      context.store.loadUnfinishedMediaProcessingTaskSnapshots().map((snapshot) => snapshot.id),
      ["task-1"],
    );

    // 终态不再算"未完成"，但快照仍然读得回来（下次开机要能说明上次为什么没跑完）。
    context.store.saveMediaProcessingTask({ ...latest, state: "interrupted", updatedAt: 4000, finishedAt: 4000 });
    assert.deepEqual(context.store.loadUnfinishedMediaProcessingTaskSnapshots(), []);
    assert.equal(context.store.loadMediaProcessingTaskSnapshot().state, "interrupted");

    for (let index = 0; index < 25; index += 1) {
      context.store.saveMediaProcessingTask({
        id: `history-${index}`,
        kind: "montage",
        videoName: `Movie-${index}.mkv`,
        state: "completed",
        startedAt: 5000 + index,
        updatedAt: 5000 + index,
      });
    }
    const remaining = context.store.db.prepare("SELECT COUNT(*) AS count FROM media_processing_tasks").get().count;
    // 上限 200：队列里可能同时躺着几十个等待任务，按"最近 20 条"修剪会把它们连行删掉。
    assert.equal(remaining, 26);
    assert.equal(context.store.loadMediaProcessingTaskSnapshot().id, "history-24");
  } finally {
    context.store.close();
    await rm(context.root, { recursive: true, force: true });
  }
});

test("整条任务队列可落库读回，排队中的任务身份与顺序都不丢", async () => {
  const context = await createTempStore();
  try {
    await context.store.initialize();
    context.store.saveMediaProcessingTaskQueue([
      { id: "queue-1", kind: "lada", videoName: "A.mkv", sourcePath: "D:\\Media\\A.mkv", state: "running", startedAt: 100, updatedAt: 200 },
      { id: "queue-2", kind: "montage", videoName: "B.mkv", sourcePath: "D:\\Media\\B.mkv", state: "queued", startedAt: 300, updatedAt: 400 },
      { id: "queue-3", kind: "highlight-analysis", videoName: "C.mkv", state: "queued", startedAt: 500, updatedAt: 600 },
    ]);

    // 排队顺序就是发起顺序，读回来必须一致（否则重启后队列会被重排）。
    assert.deepEqual(
      context.store.loadMediaProcessingTaskQueue().map((snapshot) => snapshot.id),
      ["queue-1", "queue-2", "queue-3"],
    );
    // 排队中的任务也算"未完成"，重启时才会被认领成 interrupted。
    assert.deepEqual(
      context.store.loadUnfinishedMediaProcessingTaskSnapshots().map((snapshot) => snapshot.id),
      ["queue-1", "queue-2", "queue-3"],
    );

    context.store.saveMediaProcessingTaskQueue([
      { id: "queue-2", kind: "montage", videoName: "B.mkv", state: "cancelled", startedAt: 300, updatedAt: 700, finishedAt: 700 },
    ]);
    assert.deepEqual(
      context.store.loadMediaProcessingTaskQueue().map((snapshot) => `${snapshot.id}:${snapshot.state}`),
      ["queue-1:running", "queue-2:cancelled", "queue-3:queued"],
    );
  } finally {
    context.store.close();
    await rm(context.root, { recursive: true, force: true });
  }
});

test("元数据刮削任务按影片落库，未完成状态与旧路径都能读回", async () => {
  const context = await createTempStore();
  try {
    await context.store.initialize();
    context.store.saveMetadataScrapeTaskQueue([
      {
        id: "meta-1",
        provider: "amane",
        state: "scraping",
        phase: "scrape",
        rootId: "root-1",
        relativePath: "待整理/ABC-123.mp4",
        videoId: "root-1|待整理/ABC-123.mp4|100|1",
        createdAt: 100,
        updatedAt: 200,
      },
      {
        id: "meta-2",
        provider: "amane",
        state: "deferred",
        phase: "organize",
        rootId: "root-1",
        relativePath: "演员/XYZ-999/XYZ-999.mp4",
        videoId: "root-1|演员/XYZ-999/XYZ-999.mp4|100|2",
        createdAt: 300,
        updatedAt: 400,
      },
    ]);

    assert.deepEqual(
      context.store.loadMetadataScrapeTaskQueue().map((snapshot) => `${snapshot.id}:${snapshot.state}`),
      ["meta-1:scraping", "meta-2:deferred"],
    );
    assert.deepEqual(
      context.store.loadUnfinishedMetadataScrapeTaskSnapshots().map((snapshot) => snapshot.id),
      ["meta-1", "meta-2"],
    );
    assert.equal(context.store.loadMetadataScrapeTaskSnapshot("meta-1").relativePath, "待整理/ABC-123.mp4");

    context.store.saveMetadataScrapeTaskQueue([
      { ...context.store.loadMetadataScrapeTaskSnapshot("meta-1"), state: "done", updatedAt: 500, finishedAt: 500 },
    ]);
    assert.deepEqual(
      context.store.loadUnfinishedMetadataScrapeTaskSnapshots().map((snapshot) => snapshot.id),
      ["meta-2"],
    );
  } finally {
    context.store.close();
    await rm(context.root, { recursive: true, force: true });
  }
});

// 审计文档 S-12：每次全量重扫都会插一行 media_scan_runs，目录/条目表都有按 run 的清理，
// 只有这张表没有——不设上限就会随使用时间一直长。
test("media scan runs keep only the most recent history", async () => {
  const context = await createTempStore();
  try {
    await context.store.initialize();
    for (let index = 0; index < 60; index += 1) {
      context.store.startMediaScanRun({ runId: `run-${index}`, status: "completed", startedAt: 1_000 + index });
    }
    const rows = context.store.db.prepare("SELECT run_id FROM media_scan_runs ORDER BY started_at DESC").all();
    assert.equal(rows.length, 50, "只保留最近 50 次扫描记录");
    assert.equal(rows[0].run_id, "run-59");
    // 最新一条仍然读得回来（状态查询按 started_at DESC LIMIT 1）。
    assert.equal(context.store.loadMediaScanTaskSnapshot("run-59")?.runId, "run-59");
    assert.equal(context.store.loadMediaScanTaskSnapshot()?.runId, "run-59");
  } finally {
    context.store.close();
    await rm(context.root, { recursive: true, force: true });
  }
});

// 审计文档 D-3：进程被强杀时不会写终态，上一次留下的 "running" 会被 /scan-status 原样读出来，
// 界面永远显示"扫描中"。启动时要把未完成的扫描标成 interrupted（中断不是失败）。
test("unfinished media scan runs are marked interrupted on startup", async () => {
  const context = await createTempStore();
  try {
    await context.store.initialize();
    context.store.startMediaScanRun({ runId: "run-old", status: "running", startedAt: 1 });
    context.store.startMediaScanRun({ runId: "run-done", status: "completed", startedAt: 2 });
    context.store.updateMediaScanRun({ runId: "run-done", status: "completed", completedAt: 3 });

    context.store.interruptUnfinishedMediaScanRuns();

    assert.equal(context.store.loadMediaScanTaskSnapshot("run-old")?.status, "interrupted");
    assert.match(context.store.loadMediaScanTaskSnapshot("run-old")?.error ?? "", /中断/);
    // 已经结束的那条不能被动：状态与错误都保持原样。
    assert.equal(context.store.loadMediaScanTaskSnapshot("run-done")?.status, "completed");
    assert.equal(context.store.loadMediaScanTaskSnapshot("run-done")?.error ?? "", "");
  } finally {
    context.store.close();
    await rm(context.root, { recursive: true, force: true });
  }
});

test("media root scan cache can be cleared", async () => {
  const context = await createTempStore();
  try {
    await context.store.initialize();
    context.store.saveMediaRootScanCache({ updatedAt: 1, videos: [] });
    assert.ok(context.store.loadMediaRootScanCache());
    context.store.clearMediaRootScanCache();
    assert.equal(context.store.loadMediaRootScanCache(), null);
  } finally {
    context.store.close();
    await rm(context.root, { recursive: true, force: true });
  }
});
