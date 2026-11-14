import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const libraryUtils = await importTsModule(new URL("../src/playerLibraryUtils.ts", import.meta.url));
const playerStorage = await importTsModule(new URL("../src/playerStorage.ts", import.meta.url));

test("classifies supported media files and ignored local videos", () => {
  assert.equal(libraryUtils.isVideoFile("Movie.MKV"), true);
  assert.equal(libraryUtils.isVideoFile("Movie.txt"), false);
  // 库外容器也要算视频文件，否则浏览器目录扫描仍然看不见它们。
  assert.equal(libraryUtils.isVideoFile("Movie.FLV"), true);
  assert.equal(libraryUtils.isVideoFile("Movie.avi"), true);
  assert.equal(libraryUtils.isVideoFile("Movie.wmv"), true);
  assert.equal(libraryUtils.isVideoFile("Movie.rmvb"), false);
  assert.equal(libraryUtils.isSubtitleFile("Episode.VTT"), true);
  assert.equal(libraryUtils.isPhotoFile("cover.WEBP"), true);
  assert.equal(libraryUtils.isPhotoFile("cover.svg"), false);

  assert.equal(libraryUtils.isIgnoredVideoFile("theme_video.mp4"), true);
  assert.equal(libraryUtils.isIgnoredVideoFile("Trailer.MKV"), true);
  assert.equal(libraryUtils.isIgnoredVideoFile("episode01.mp4"), false);
  assert.equal(libraryUtils.shouldFilterLocalVideoFile("episode01.mp4", 10), true);
  assert.equal(libraryUtils.shouldFilterLocalVideoFile("episode01.mp4", 60 * 1024 * 1024), false);
});

test("normalizes object URLs and base paths", () => {
  assert.equal(libraryUtils.isObjectUrl("blob:http://local/id"), true);
  assert.equal(libraryUtils.isObjectUrl("/api/media"), false);
  assert.equal(libraryUtils.basePathOf("Show/E01.SRT"), "show/e01");
  assert.equal(libraryUtils.basePathOf("Show/E01"), "show/e01");
});

test("prioritizes same-directory translated subtitles", () => {
  assert.equal(libraryUtils.getSubtitlePathMatchPriority("Show/E01.mkv", "Show/E01-translated.srt"), 0);
  assert.equal(libraryUtils.getSubtitlePathMatchPriority("Show/E01.mkv", "Show/E01.vtt"), 1);
  assert.equal(libraryUtils.getSubtitlePathMatchPriority("Show/E01.mkv", "Other/E01-translated.srt"), null);
  assert.equal(libraryUtils.getSubtitlePathMatchPriority("Show\\E01.MKV", "show\\e01-TRANSLATED.VTT"), 0);
});

test("matches a same-basename poster image case-insensitively", () => {
  assert.equal(
    libraryUtils.findVideoPosterName("Movie.Name.mkv", ["other.jpg", "movie.name-POSTER.WEBP"]),
    "movie.name-POSTER.WEBP",
  );
  assert.equal(libraryUtils.findVideoPosterName("Movie.Name.mkv", ["Movie.Name.jpg", "other-poster.jpg"]), undefined);
  assert.equal(
    libraryUtils.findVideoArtworkName("Movie.Name.mkv", ["movie.name-FANART.png"], "fanart"),
    "movie.name-FANART.png",
  );
  assert.equal(libraryUtils.findVideoArtworkName("Movie.Name.mkv", ["movie.name-thumb.jpg"], "thumb"), "movie.name-thumb.jpg");
});

test("creates stable media ids", () => {
  const file = { size: 1024, lastModified: 1700000000000 };

  assert.equal(libraryUtils.createLegacyVideoId("Show/E01.mkv", file), "Show/E01.mkv|1024|1700000000000");
  assert.equal(libraryUtils.createGlobalVideoId("root-1", "Show/E01.mkv", file), "root-1|Show/E01.mkv|1024|1700000000000");
  assert.equal(libraryUtils.createPhotoAlbumFolderId("photo-root", "Album A"), "photo-root|Album A");
});

test("hashes strings and sanitizes library names", () => {
  assert.equal(libraryUtils.hashString("Anime"), libraryUtils.hashString("Anime"));
  assert.notEqual(libraryUtils.hashString("Anime"), libraryUtils.hashString("anime"));
  assert.equal(libraryUtils.sanitizeLibraryName(" My Anime Library! "), "My-Anime-Library");
  assert.equal(libraryUtils.sanitizeLibraryName("中文片库"), "library");
  assert.equal(libraryUtils.sanitizeLibraryName("a".repeat(80)), "a".repeat(48));
});

test("creates deterministic library metadata from a directory and media scan", () => {
  const originalNow = Date.now;
  Date.now = () => 1700000000000;
  try {
    const media = {
      videos: [
        { relativePath: "B/02.mkv", size: 200, lastModified: 2 },
        { relativePath: "A/01.mkv", size: 100, lastModified: 1 },
      ],
      subtitles: [],
      scannedFiles: 4,
      filteredSmallVideos: 1,
    };
    const first = libraryUtils.createLibraryMetadata({ name: "My Anime Library!" }, media);
    const second = libraryUtils.createLibraryMetadata({ name: "My Anime Library!" }, { ...media, videos: [...media.videos].reverse() });

    assert.deepEqual(first, second);
    assert.equal(first.name, "My Anime Library!");
    assert.equal(first.videoCount, 2);
    assert.equal(first.scannedFiles, 4);
    assert.equal(first.updatedAt, 1700000000000);
    assert.match(first.id, /^My-Anime-Library-[a-z0-9]+$/);
  } finally {
    Date.now = originalNow;
  }
});

test("detects whether a player data store contains user data", () => {
  const emptyStore = playerStorage.createDefaultPlayerDataStore();
  assert.equal(libraryUtils.hasStoredData(emptyStore), false);

  assert.equal(libraryUtils.hasStoredData({ ...emptyStore, favorites: ["video-1"] }), true);
  assert.equal(
    libraryUtils.hasStoredData({
      ...emptyStore,
      preferences: { ...emptyStore.preferences, playlistSortMode: "size" },
    }),
    true,
  );
  assert.equal(
    libraryUtils.hasStoredData({
      ...emptyStore,
      watchActivity: {
        "2026-06-29::video-1": {
          date: "2026-06-29",
          videoId: "video-1",
          watchedSeconds: 20,
          playCount: 1,
          completedCount: 0,
          emissionCount: 0,
          updatedAt: 100,
        },
      },
    }),
    true,
  );
  assert.equal(
    libraryUtils.hasStoredData({
      ...emptyStore,
      duplicateDetection: {
        updatedAt: 100,
        pairs: [{ key: "a\u0000b", aId: "a", bId: "b", score: 120, severity: "duplicate", reasons: [] }],
      },
    }),
    true,
  );
});

test("migrates video data when the same file moves to another media root", () => {
  const oldId = "root-a|Series/E01.mkv|1024|1700000000000";
  const newId = "root-b|Series/E01.mkv|1024|1700000000000";
  const store = {
    ...playerStorage.createDefaultPlayerDataStore(),
    progress: {
      [oldId]: { currentTime: 120, duration: 1500, completed: false, updatedAt: 1700000001000 },
    },
    favorites: [oldId],
    videoRatings: {
      [oldId]: 8,
    },
    videoTags: {
      [oldId]: ["剧情", "AI字幕"],
    },
    watchActivity: {
      [`2026-06-29::${oldId}`]: {
        date: "2026-06-29",
        videoId: oldId,
        watchedSeconds: 80,
        playCount: 1,
        completedCount: 0,
        emissionCount: 0,
        updatedAt: 1700000002000,
      },
    },
    embeddedSubtitles: [
      {
        id: "sub-1",
        name: "E01 内封字幕",
        relativePath: "Series/E01.mkv#subtitle-2",
        format: "srt",
        videoId: oldId,
        embeddedTrack: {
          streamIndex: 2,
          codec: "subrip",
          extractable: true,
        },
      },
    ],
  };

  const migrated = libraryUtils.migrateMovedVideoData(store, [
    {
      id: newId,
      name: "E01.mkv",
      relativePath: "Series/E01.mkv",
      size: 1024,
      lastModified: 1700000000000,
    },
  ]);

  assert.equal(migrated.progress[newId], store.progress[oldId]);
  assert.equal(migrated.videoRatings[newId], 8);
  assert.equal(migrated.videoTags[newId], store.videoTags[oldId]);
  assert.deepEqual(migrated.watchActivity[`2026-06-29::${newId}`], {
    ...store.watchActivity[`2026-06-29::${oldId}`],
    videoId: newId,
  });
  assert.deepEqual(migrated.favorites, [oldId, newId]);
  assert.equal(migrated.embeddedSubtitles.at(-1).videoId, newId);
});

test("migrates video data when a video is renamed and moved across actor folders", () => {
  const oldId = "root-a|待整理/ABC-123.mp4|1024|1700000000000";
  const newId = "root-a|演员/ABC-123 标题/ABC-123.mp4|1024|1700000009999";
  const store = {
    ...playerStorage.createDefaultPlayerDataStore(),
    progress: {
      [oldId]: { currentTime: 120, duration: 3600, completed: false, updatedAt: 1700000001000 },
    },
    videoTags: {
      [oldId]: ["剧情"],
    },
    videoHighlights: {
      [oldId]: [{ startTime: 10, endTime: 20 }],
    },
    videoEditSegments: {
      [oldId]: [{ startTime: 10, endTime: 20 }],
    },
  };

  const migrated = libraryUtils.migrateMovedVideoData(store, [
    {
      id: newId,
      name: "ABC-123.mp4",
      relativePath: "演员/ABC-123 标题/ABC-123.mp4",
      size: 1024,
      lastModified: 1700000009999,
      duration: 3600,
    },
  ]);

  assert.equal(migrated.progress[newId], store.progress[oldId]);
  assert.equal(migrated.videoTags[newId], store.videoTags[oldId]);
  assert.equal(migrated.videoHighlights[newId], store.videoHighlights[oldId]);
  assert.equal(migrated.videoEditSegments[newId], store.videoEditSegments[oldId]);
});

test("uses duration to disambiguate two moved versions with the same number and size", () => {
  const oldId = "root-a|待整理/ABC-123.mp4|1024|1700000000000";
  const store = {
    ...playerStorage.createDefaultPlayerDataStore(),
    progress: {
      [oldId]: { currentTime: 120, duration: 3600, completed: false, updatedAt: 1700000001000 },
    },
  };

  const migrated = libraryUtils.migrateMovedVideoData(store, [
    {
      id: "root-a|演员/ABC-123/ABC-123.mp4|1024|1",
      name: "ABC-123.mp4",
      relativePath: "演员/ABC-123/ABC-123.mp4",
      size: 1024,
      lastModified: 1,
      duration: 3600,
    },
    {
      id: "root-a|演员/ABC-123/ABC-123-4K.mp4|1024|2",
      name: "ABC-123-4K.mp4",
      relativePath: "演员/ABC-123/ABC-123-4K.mp4",
      size: 1024,
      lastModified: 2,
      duration: 3601,
    },
  ]);

  assert.equal(migrated.progress["root-a|演员/ABC-123/ABC-123.mp4|1024|1"], store.progress[oldId]);
  assert.equal(migrated.progress["root-a|演员/ABC-123/ABC-123-4K.mp4|1024|2"], undefined);
});

test("does not migrate moved video data when filename fingerprints are ambiguous", () => {
  const oldId = "root-a|Old/E01.mkv|1024|1700000000000";
  const store = {
    ...playerStorage.createDefaultPlayerDataStore(),
    progress: {
      [oldId]: { currentTime: 120, duration: 1500, completed: false, updatedAt: 1700000001000 },
    },
  };

  const migrated = libraryUtils.migrateMovedVideoData(store, [
    {
      id: "root-b|New/E01.mkv|1024|1700000000000",
      name: "E01.mkv",
      relativePath: "New/E01.mkv",
      size: 1024,
      lastModified: 1700000000000,
    },
    {
      id: "root-c|Other/E01.mkv|1024|1700000000000",
      name: "E01.mkv",
      relativePath: "Other/E01.mkv",
      size: 1024,
      lastModified: 1700000000000,
    },
  ]);

  assert.equal(migrated, store);
  assert.equal(migrated.progress["root-b|New/E01.mkv|1024|1700000000000"], undefined);
});

test("merges watch activity when a renamed video id already has activity on the same day", () => {
  const store = {
    ...playerStorage.createDefaultPlayerDataStore(),
    watchActivity: {
      "2026-09-11::old": { date: "2026-09-11", videoId: "old", watchedSeconds: 80, playCount: 1, completedCount: 1, emissionCount: 0, updatedAt: 100 },
      "2026-09-11::new": { date: "2026-09-11", videoId: "new", watchedSeconds: 120, playCount: 2, completedCount: 0, emissionCount: 3, updatedAt: 200 },
    },
  };

  const migrated = libraryUtils.migrateVideoDataById(store, "old", "new");

  assert.deepEqual(migrated.watchActivity, {
    "2026-09-11::new": { date: "2026-09-11", videoId: "new", watchedSeconds: 120, playCount: 2, completedCount: 1, emissionCount: 3, updatedAt: 200 },
  });
});
test("migrates playback stats when a renamed file keeps its size and mtime", () => {
  const oldId = "root-a|待整理/ABC-123.mp4|1024|1700000000000";
  const newId = "root-a|演员/ABC-123 标题/ABC-123.mp4|1024|1700000000000";
  const stats = { totalPlayedSeconds: 600, playCount: 2, durationSeconds: 3600, emissionCount: 1, updatedAt: 1700000001000 };
  const store = {
    ...playerStorage.createDefaultPlayerDataStore(),
    videoStats: { "abc-123.mp4|1024|1700000000000": stats },
  };

  const migrated = libraryUtils.migrateMovedVideoData(store, [
    {
      id: newId,
      name: "ABC-123 标题.mp4",
      relativePath: "演员/ABC-123 标题/ABC-123.mp4",
      size: 1024,
      lastModified: 1700000000000,
    },
  ]);

  assert.equal(migrated.videoStats["abc-123 标题.mp4|1024|1700000000000"], stats);
});

test("does not guess playback stats when two videos share the same size and mtime", () => {
  const store = {
    ...playerStorage.createDefaultPlayerDataStore(),
    videoStats: { "abc-123.mp4|1024|1700000000000": { totalPlayedSeconds: 60, playCount: 1, durationSeconds: 3600, emissionCount: 0, updatedAt: 1 } },
  };

  const migrated = libraryUtils.migrateMovedVideoData(store, [
    { id: "root-b|New/ABC-123.mp4|1024|1700000000000", name: "ABC-123.mp4", relativePath: "New/ABC-123.mp4", size: 1024, lastModified: 1700000000000 },
    { id: "root-c|Other/ABC-123.mp4|1024|1700000000000", name: "ABC-123.mp4", relativePath: "Other/ABC-123.mp4", size: 1024, lastModified: 1700000000000 },
  ]);

  assert.deepEqual(migrated.videoStats, store.videoStats);
});

test("migrates playback stats when a different copy replaces the file at a new id", () => {
  const oldId = "root-a|待整理/www.98T.la@HMN-911_restored.mp4|9504133854|1794124271163";
  const newId = "root-a|香水じゅん/HMN-911 标题/HMN-911.mp4|4706083536|1789688846000";
  const stats = { totalPlayedSeconds: 4420, playCount: 1, durationSeconds: 7705, emissionCount: 0, updatedAt: 1789910410835 };
  const store = {
    ...playerStorage.createDefaultPlayerDataStore(),
    progress: { [oldId]: { currentTime: 4420.85, duration: 7705.34, completed: false, updatedAt: 1789910410835 } },
    videoStats: { "www.98t.la@hmn-911_restored.mp4|9504133854|1794124271163": stats },
  };

  const migrated = libraryUtils.migrateVideoDataById(store, oldId, newId);

  assert.deepEqual(migrated.progress[newId], store.progress[oldId]);
  assert.equal(migrated.videoStats["hmn-911.mp4|4706083536|1789688846000"], stats);
});
