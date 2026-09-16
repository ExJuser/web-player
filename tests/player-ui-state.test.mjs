import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const uiState = await importTsModule(new URL("../src/playerUiState.ts", import.meta.url));

test("media root renders an always-available edit action", () => {
  assert.deepEqual(
    uiState.getMediaRootEditAction({
      id: "anime",
      label: "Anime",
      basename: "Anime",
      path: "Anime",
      source: "browser",
      localPath: "G:\\番剧",
    }),
    { visible: true, disabled: false, label: "编辑信息" },
  );
});

test("formats media root status labels for video libraries", () => {
  assert.equal(uiState.formatMediaRootStatus(undefined), "等待扫描");
  assert.equal(uiState.formatMediaRootStatus({ status: "ready", videoCount: 12 }), "12 个视频");
  assert.equal(uiState.formatMediaRootStatus({ status: "needsAccess", videoCount: 0 }), "需配置本机路径");
  assert.equal(uiState.formatMediaRootStatus({ status: "error", videoCount: 0 }), "扫描失败");
  assert.equal(uiState.formatMediaRootStatus({ status: "error", videoCount: 0, error: "权限不足" }), "扫描失败：权限不足");
});

test("formats media root status labels for photo albums", () => {
  assert.equal(uiState.formatPhotoRootStatus(undefined), "等待扫描");
  assert.equal(uiState.formatPhotoRootStatus({ status: "ready", videoCount: 3 }), "3 个图集");
  assert.equal(uiState.formatPhotoRootStatus({ status: "needsAccess", videoCount: 0 }), "需配置本机路径");
  assert.equal(uiState.formatPhotoRootStatus({ status: "error", videoCount: 0 }), "扫描失败");
  assert.equal(uiState.formatPhotoRootStatus({ status: "error", videoCount: 0, error: "目录不存在" }), "扫描失败：目录不存在");
});

test("uses compatible video urls when available", () => {
  assert.equal(
    uiState.getPlayableVideoUrl({
      url: "blob:original",
      playability: { status: "remuxRecommended", compatibleUrl: "/api/media-compatible/video.mp4" },
    }),
    "/api/media-compatible/video.mp4",
  );
  assert.equal(
    uiState.getPlayableVideoUrl(
      {
        url: "blob:original",
        playability: { status: "remuxRecommended", compatibleUrl: "/api/media-compatible/video.mp4" },
      },
      "original",
    ),
    "blob:original",
  );
  assert.equal(uiState.getPlayableVideoUrl({ url: "blob:original" }), "blob:original");
});

test("formats playability status labels", () => {
  assert.equal(uiState.formatPlayabilityStatus(undefined), "未探测");
  assert.equal(uiState.formatPlayabilityStatus({ status: "direct" }), "可直接播放");
  assert.equal(uiState.formatPlayabilityStatus({ status: "remuxRecommended" }), "建议转封装");
  assert.equal(uiState.formatPlayabilityStatus({ status: "unsupported" }), "需转码");
  assert.equal(uiState.formatPlayabilityStatus({ status: "needsLocalPath" }), "需本机路径");
  assert.equal(uiState.formatPlayabilityStatus({ status: "unknown" }), "兼容性未知");
  assert.equal(uiState.formatPlayabilityStatus({ status: "unsupported", compatibleUrl: "/compatible.mp4" }), "兼容 MP4");
});

test("formats codec summaries from available playability metadata", () => {
  assert.equal(uiState.formatCodecSummary(undefined), "未探测");
  assert.equal(uiState.formatCodecSummary({ status: "direct", videoCodec: "h264", audioCodec: "aac", pixelFormat: "yuv420p" }), "h264 / aac / yuv420p");
  assert.equal(
    uiState.formatCodecSummary({
      status: "direct",
      videoCodec: "h264",
      videoProfile: "High",
      videoLevel: 51,
      frameRate: 59.94,
      bitRate: 55000000,
      audioCodec: "aac",
      pixelFormat: "yuv420p",
    }),
    "h264 High L5.1 / 59.94fps / 55Mbps / aac / yuv420p",
  );
  assert.equal(uiState.formatCodecSummary({ status: "direct", audioCodec: "aac" }), "aac");
  assert.equal(uiState.formatCodecSummary({ status: "unknown" }), "未探测");
});

test("creates video metadata rows for display", () => {
  assert.deepEqual(
    uiState.createVideoMetadataRows({
      name: "Episode 01.mkv",
      size: 1536,
      duration: 65.9,
      width: 1920,
      height: 1080,
      lastModified: 0,
      playability: {
        status: "direct",
        videoCodec: "h264",
        audioCodec: "aac",
      },
    }),
    [
      ["文件名", "Episode 01.mkv"],
      ["大小", "1.5 KB"],
      ["时长", "01:05"],
      ["分辨率", "1920 x 1080"],
      ["播放兼容", "可直接播放"],
      ["编码", "h264 / aac"],
      ["修改", "未知时间"],
    ],
  );
});

test("creates video metadata titles from display rows", () => {
  assert.equal(
    uiState.createVideoMetadataTitle({
      name: "Episode 02.mp4",
      size: Number.NaN,
      width: 0,
      height: 0,
      lastModified: 0,
      playability: { status: "unknown" },
    }),
    [
      "文件名: Episode 02.mp4",
      "大小: 未知大小",
      "时长: 读取中",
      "分辨率: 读取中",
      "播放兼容: 兼容性未知",
      "编码: 未探测",
      "修改: 未知时间",
    ].join("\n"),
  );
});

test("compatible media action is enabled for remux candidates with server file access", () => {
  assert.deepEqual(
    uiState.getCompatibleMediaAction(
      {
        playbackSource: "server",
        playability: { status: "remuxRecommended", reason: "建议转封装" },
      },
      { canUseServerTools: true },
    ),
    {
      visible: true,
      disabled: false,
      canCreate: true,
      mode: "remux",
      label: "生成兼容 MP4",
    },
  );

  assert.equal(
    uiState.getCompatibleMediaAction(
      {
        playbackSource: "browser",
        playability: { status: "remuxRecommended", reason: "建议转封装" },
      },
      { canUseServerTools: true },
    ).canCreate,
    true,
  );

  assert.equal(
    uiState.getCompatibleMediaAction(
      {
        playbackSource: "server",
        playability: { status: "remuxRecommended", reason: "建议转封装", compatibleUrl: "/api/media-compatible/a.mp4" },
      },
      { canUseServerTools: true },
    ).canCreate,
    false,
  );

  assert.equal(
    uiState.getCompatibleMediaAction(
      {
        playbackSource: "server",
        playability: { status: "direct" },
      },
      { canUseServerTools: true },
    ).visible,
    false,
  );

  assert.deepEqual(
    uiState.getCompatibleMediaAction(
      {
        playbackSource: "server",
        playability: { status: "direct", canRemux: true },
      },
      { canUseServerTools: true },
    ),
    {
      visible: true,
      disabled: false,
      canCreate: true,
      mode: "remux",
      label: "生成修复 MP4",
    },
  );

  assert.deepEqual(
    uiState.getCompatibleMediaAction(
      {
        playbackSource: "server",
        playability: { status: "unsupported", reason: "vc1 需要转码", canTranscode: true },
      },
      { canUseServerTools: true },
    ),
    {
      visible: true,
      disabled: false,
      canCreate: true,
      mode: "transcode",
      label: "转码为兼容 MP4",
    },
  );

  assert.equal(
    uiState.getCompatibleMediaAction(
      {
        playbackSource: "server",
        playability: { status: "direct", performanceWarning: "解码压力较高" },
      },
      { canUseServerTools: true },
    ).visible,
    true,
  );

  assert.equal(
    uiState.getCompatibleMediaAction(
      {
        playbackSource: "server",
        playability: { status: "remuxRecommended", reason: "建议转封装", compatibleUrl: "/api/media-compatible/a.mp4" },
      },
      { canUseServerTools: true },
    ).visible,
    false,
  );

  assert.equal(
    uiState.getCompatibleMediaAction(
      {
        playbackSource: "browser",
        playability: { status: "needsLocalPath", reason: "需本机路径" },
      },
      { canUseServerTools: true },
    ).canCreate,
    false,
  );
});

test("home anime mode includes duplicate Anime media roots by label", () => {
  assert.equal(uiState.isMediaRootInHomeMode({ id: "anime-a", label: "Anime" }, "anime"), true);
  assert.equal(uiState.isMediaRootInHomeMode({ id: "anime-b", label: " anime " }, "anime"), true);
});

test("home special mode includes media roots with AV suffix", () => {
  ["3DAV", "国产AV", "欧美AV", "JAV"].forEach((label) => {
    assert.equal(uiState.isMediaRootInHomeMode({ label }, "special"), true);
  });
});

test("home special mode excludes media roots without AV suffix", () => {
  assert.equal(uiState.isMediaRootInHomeMode({ label: "Anime" }, "special"), false);
  assert.equal(uiState.isMediaRootInHomeMode({ label: "AV资料备份" }, "special"), false);
});

test("home media mode helpers filter roots videos and statuses", () => {
  const mediaRoots = [
    { id: "all-a", label: "Movies" },
    { id: "anime-a", label: "Anime" },
    { id: "special-a", label: "JAV" },
  ];
  const videos = [
    { id: "v1", mediaRootId: "all-a" },
    { id: "v2", mediaRootId: "anime-a" },
    { id: "v3", mediaRootId: "special-a" },
    { id: "v4" },
  ];
  const statuses = [
    { id: "all-a", status: "ready", videoCount: 1 },
    { id: "anime-a", status: "ready", videoCount: 1 },
    { id: "special-a", status: "ready", videoCount: 1 },
  ];
  const animeRoots = uiState.getHomeModeMediaRoots(mediaRoots, "anime");
  const animeRootIds = uiState.createMediaRootIdSet(animeRoots);

  assert.deepEqual(animeRoots, [mediaRoots[1]]);
  assert.deepEqual(uiState.filterVideosByHomeMediaMode(videos, animeRootIds), [videos[1]]);
  assert.deepEqual(uiState.filterMediaRootStatusesByHomeMediaMode(statuses, animeRootIds), [statuses[1]]);
});

test("library stats helper derives viewing composition capacity duration and recent additions", () => {
  const now = 1_000_000_000;
  const videos = [
    { id: "a", size: 100, duration: 60, lastModified: now - 1_000 },
    { id: "b", size: 200, lastModified: now - 8 * 24 * 60 * 60 * 1000 },
    { id: "c", size: 300, duration: 120, lastModified: now - 2_000 },
  ];

  assert.deepEqual(
    uiState.createLibraryStats({
      videos,
      progressStore: {
        a: { completed: true },
        b: { currentTime: 50, duration: 100 },
        c: { currentTime: 99, duration: 100 },
      },
      favoriteVideoIds: new Set(["a", "missing"]),
      now,
    }),
    {
      total: 3,
      unstarted: 0,
      unfinished: 2,
      completed: 1,
      favorites: 1,
      totalBytes: 600,
      totalDurationSeconds: 260,
      knownDurationVideos: 3,
      recentlyAdded: 2,
      latestAddedAt: now - 1_000,
    },
  );
});

test("home card helpers sort resumable recent and favorite cards", () => {
  const videos = [
    { id: "a", relativePath: "Show/02.mkv", lastModified: 20 },
    { id: "b", relativePath: "Show/01.mkv", lastModified: 30 },
    { id: "c", relativePath: "Show/03.mkv", lastModified: 10 },
    { id: "d", relativePath: "Show/04.mkv", lastModified: 40 },
  ];
  const progressById = {
    a: { updatedAt: 10 },
    b: { updatedAt: 30, completed: true },
    c: { updatedAt: 20 },
  };
  const createCard = (video) => ({ video, progress: progressById[video.id] });
  const isResumableProgress = (progress) => Boolean(progress && !progress.completed);

  assert.deepEqual(
    uiState.createResumableHomeCards({ videos, createCard, isResumableProgress }).map((card) => card.video.id),
    ["c", "a"],
  );
  assert.deepEqual(uiState.createRecentHomeCards(videos, createCard).map((card) => card.video.id), ["c", "a", "b"]);
  assert.deepEqual(
    uiState.createFavoriteHomeCards({
      videos,
      favoriteVideoIds: new Set(["a", "b", "d"]),
      createCard,
    }).map((card) => card.video.id),
    ["a", "d", "b"],
  );
  assert.equal(uiState.createPrimaryHomeCard(null, createCard(videos[0])).video.id, "a");
});

test("playlist visibility helpers preserve playlist priority and indexes", () => {
  const allVideos = [{ id: "all" }, { id: "fav" }, { id: "series" }];
  const duplicateVideos = [{ id: "duplicate" }];
  const ratingVideos = [{ id: "rating" }];
  const favoriteVideos = uiState.getFavoritePlaylistVideos(allVideos, new Set(["fav"]));

  assert.deepEqual(favoriteVideos, [allVideos[1]]);
  assert.deepEqual(
    uiState.resolveVisiblePlaylistVideos({
      isDuplicatePlaylistActive: true,
      duplicatePlaylistVideos: duplicateVideos,
      ratingPlaylistMode: "numeric",
      ratingPlaylistVideos: ratingVideos,
      playlistFilter: "favorites",
      favoritePlaylistVideos: favoriteVideos,
      seriesFilteredVideos: allVideos,
    }),
    duplicateVideos,
  );
  assert.deepEqual(
    uiState.resolveVisiblePlaylistVideos({
      isDuplicatePlaylistActive: false,
      duplicatePlaylistVideos: duplicateVideos,
      ratingPlaylistMode: "numeric",
      ratingPlaylistVideos: ratingVideos,
      playlistFilter: "favorites",
      favoritePlaylistVideos: favoriteVideos,
      seriesFilteredVideos: allVideos,
    }),
    ratingVideos,
  );
  assert.deepEqual(
    uiState.resolveVisiblePlaylistVideos({
      isDuplicatePlaylistActive: false,
      duplicatePlaylistVideos: duplicateVideos,
      ratingPlaylistMode: null,
      ratingPlaylistVideos: ratingVideos,
      playlistFilter: "favorites",
      favoritePlaylistVideos: favoriteVideos,
      seriesFilteredVideos: allVideos,
    }),
    favoriteVideos,
  );
  assert.deepEqual(Array.from(uiState.createVideoIndexById(allVideos).entries()), [["all", 0], ["fav", 1], ["series", 2]]);
  assert.equal(uiState.isVideoVisible("fav", allVideos), true);
  assert.equal(uiState.isVideoVisible(null, allVideos), false);
});

test("next episode helper follows the active series source", () => {
  const videos = [
    { id: "s1", relativePath: "Show/01.mkv", lastModified: 1 },
    { id: "s2", relativePath: "Show/02.mkv", lastModified: 2 },
    { id: "s3", relativePath: "Show/03.mkv", lastModified: 3 },
    { id: "other", relativePath: "Other/01.mkv", lastModified: 4 },
  ];
  const createCard = (video) => ({ video });

  assert.equal(
    uiState.createNextEpisodeCard({
      enabled: true,
      primaryResumeCard: createCard(videos[0]),
      recentHomeCards: [],
      currentVideo: null,
      playlistVideos: videos,
      seriesTitleByVideoId: new Map(),
      createCard,
    }).video.id,
    "s2",
  );
  assert.equal(
    uiState.createNextEpisodeCard({
      enabled: false,
      primaryResumeCard: createCard(videos[0]),
      recentHomeCards: [],
      currentVideo: null,
      playlistVideos: videos,
      seriesTitleByVideoId: new Map(),
      createCard,
    }),
    null,
  );
});

test("video stats key is stable across media roots", () => {
  const first = uiState.createVideoStatsKey({
    id: "root-a|folder-a/movie.mp4|1024|1700000000000",
    mediaRootId: "root-a",
    name: "Movie.mp4",
    size: 1024,
    lastModified: 1700000000000,
  });
  const second = uiState.createVideoStatsKey({
    id: "root-b|folder-b/movie.mp4|1024|1700000000000",
    mediaRootId: "root-b",
    name: "Movie.mp4",
    size: 1024,
    lastModified: 1700000000000,
  });

  assert.equal(first, second);
});

test("video stats key changes when file fingerprint changes", () => {
  const base = uiState.createVideoStatsKey({
    name: "Movie.mp4",
    size: 1024,
    lastModified: 1700000000000,
  });

  assert.notEqual(base, uiState.createVideoStatsKey({ name: "Other.mp4", size: 1024, lastModified: 1700000000000 }));
  assert.notEqual(base, uiState.createVideoStatsKey({ name: "Movie.mp4", size: 2048, lastModified: 1700000000000 }));
  assert.notEqual(base, uiState.createVideoStatsKey({ name: "Movie.mp4", size: 1024, lastModified: 1700000001000 }));
});

test("rating playlist helpers derive stats and filtered videos", () => {
  const videos = [{ id: "a" }, { id: "b" }, { id: "c" }];
  const ratings = { a: 9, b: 5 };

  assert.equal(uiState.getHomeMediaModeLabel("anime"), "追番模式");
  assert.equal(uiState.getHomeMediaModeLabel("special"), "特殊模式");
  assert.equal(uiState.getPlayerMediaModeLabel("anime"), "追番");
  assert.equal(uiState.getPlayerMediaModeLabel("special"), "特殊");
  assert.equal(uiState.getRatingFilterLabel("gt", 8), "评分 > 8");
  assert.equal(uiState.getActiveRatingPlaylistLabel("unrated", "评分 > 8"), "未评分");
  assert.equal(uiState.getActiveRatingPlaylistLabel("numeric", "评分 > 8"), "评分 > 8");
  assert.deepEqual(uiState.createRatingStats(videos, ratings), {
    rated: 2,
    unrated: 1,
    high: 1,
    low: 1,
  });
  assert.deepEqual(uiState.filterRatingPlaylistVideos(videos, ratings, "numeric", "gt", 8), [videos[0]]);
  assert.deepEqual(uiState.filterRatingPlaylistVideos(videos, ratings, "unrated", "gt", 8), [videos[2]]);
  assert.equal(uiState.countRatingFilterMatches(videos, ratings, "lt", 6), 1);
});

test("playlist pagination helpers derive labels and page size options", () => {
  assert.deepEqual(uiState.createPlaylistPageLabels({ totalCount: 0, startIndex: 0, pageCount: 0 }), {
    startLabel: 0,
    endLabel: 0,
  });
  assert.deepEqual(uiState.createPlaylistPageLabels({ totalCount: 80, startIndex: 30, pageCount: 30 }), {
    startLabel: 31,
    endLabel: 60,
  });
  assert.deepEqual(uiState.createPlaylistPageLabels({ totalCount: 45, startIndex: 30, pageCount: 30 }), {
    startLabel: 31,
    endLabel: 45,
  });
  assert.equal(
    uiState.formatPlaylistVisibleCountLabel({ totalCount: 80, pageSize: 30, startLabel: 31, endLabel: 60 }),
    "31-60 / 80",
  );
  assert.equal(
    uiState.formatPlaylistVisibleCountLabel({ totalCount: 20, pageSize: 30, startLabel: 1, endLabel: 20 }),
    "20",
  );
  assert.deepEqual(uiState.createPlaylistPageSizeSelectOptions([30, 50]), [
    { value: 30, label: "30/页" },
    { value: 50, label: "50/页" },
  ]);
});

test("playlist panel labels preserve playlist title branches", () => {
  const base = {
    isDuplicatePlaylistActive: false,
    isRatingPlaylistActive: false,
    isPlaylistSeriesMode: false,
    playlistVisibleCountLabel: "1-30 / 80",
    duplicateGroupCount: 0,
    activeRatingPlaylistLabel: "评分 > 8",
    modeFilteredVideoCount: 80,
    playlistFilter: "all",
    homeMediaMode: "special",
    homeMediaModeLabel: "特殊模式",
    totalVideoCount: 80,
  };

  assert.deepEqual(uiState.createPlaylistPanelLabels(base), {
    ariaLabel: "播放列表",
    title: "1-30 / 80 个视频",
  });
  assert.deepEqual(uiState.createPlaylistPanelLabels({ ...base, isDuplicatePlaylistActive: true, duplicateGroupCount: 3 }), {
    ariaLabel: "重复视频列表",
    title: "重复列表 · 1-30 / 80 个视频 · 3 组",
  });
  assert.deepEqual(uiState.createPlaylistPanelLabels({ ...base, isRatingPlaylistActive: true }), {
    ariaLabel: "评分视频列表",
    title: "评分列表 · 1-30 / 80 个视频 · 评分 > 8",
  });
  assert.equal(uiState.createPlaylistPanelLabels({ ...base, playlistFilter: "favorites" }).title, "1-30 / 80 / 80 个收藏");
  assert.equal(uiState.createPlaylistPanelLabels({ ...base, homeMediaMode: "anime", homeMediaModeLabel: "追番模式" }).title, "追番模式 · 1-30 / 80 个视频");
  assert.equal(uiState.createPlaylistPanelLabels({ ...base, modeFilteredVideoCount: 0, totalVideoCount: 2, homeMediaModeLabel: "追番模式" }).title, "当前追番模式没有视频");
  assert.equal(uiState.createPlaylistPanelLabels({ ...base, modeFilteredVideoCount: 0, totalVideoCount: 0 }).title, "等待新增媒体库");
});

test("playlist thumbnail helper prioritizes active neighbors and dedupes viewport videos", () => {
  const visibleVideos = Array.from({ length: 8 }, (_, index) => ({ id: `v${index}` }));
  const visibleVideoIndexById = new Map(visibleVideos.map((video, index) => [video.id, index]));

  assert.deepEqual(
    uiState.createPlaylistThumbnailVideos({
      visibleVideos,
      pageVideos: visibleVideos,
      viewportVideos: [visibleVideos[0], visibleVideos[4], visibleVideos[7]],
      visibleVideoIndexById,
      currentVideoId: "v4",
      activeRadius: 1,
    }).map((video) => video.id),
    ["v3", "v4", "v5", "v0", "v7"],
  );
  assert.deepEqual(
    uiState.createPlaylistThumbnailVideos({
      visibleVideos,
      pageVideos: visibleVideos,
      viewportVideos: [visibleVideos[1], visibleVideos[2]],
      visibleVideoIndexById,
      currentVideoId: null,
      activeRadius: 1,
    }).map((video) => video.id),
    ["v1", "v2"],
  );
});

test("playlist thumbnail helper excludes active neighbors outside the current page", () => {
  const visibleVideos = Array.from({ length: 100 }, (_, index) => ({ id: `v${index}` }));
  const pageVideos = visibleVideos.slice(50, 100);

  assert.deepEqual(
    uiState.createPlaylistThumbnailVideos({
      visibleVideos,
      pageVideos,
      viewportVideos: [visibleVideos[50], visibleVideos[51]],
      visibleVideoIndexById: new Map(visibleVideos.map((video, index) => [video.id, index])),
      currentVideoId: "v10",
      activeRadius: 5,
    }).map((video) => video.id),
    ["v50", "v51"],
  );
});

test("thumbnail queue ids prioritize home cards and dedupe playlist entries", () => {
  const videos = ["primary", "next", "recent", "added", "favorite", "activity", "page"].map((id) => ({ id }));
  const modeFilteredVideoById = new Map(videos.map((video) => [video.id, video]));

  // 首页可见时顺序为：主推 → 下一集 → 最近观看 → 最近添加 → 收藏 → 观看活动 → 播放列表，逐项跳过空值并去重
  assert.deepEqual(
    uiState.createThumbnailQueueVideoIds({
      isHomeViewVisible: true,
      primaryHomeVideo: videos[0],
      nextEpisodeVideo: videos[1],
      recentHomeVideos: [videos[2], videos[0]],
      recentlyAddedHomeVideos: [videos[3], null, videos[2]],
      favoriteHomeVideos: [videos[4], null],
      watchActivityCarouselVideoIds: ["activity", "missing", "next"],
      modeFilteredVideoById,
      playlistThumbnailVideos: [videos[6], videos[4]],
    }),
    ["primary", "next", "recent", "added", "favorite", "activity", "page"],
  );

  // 首页不可见时只排播放列表缩略图，最近观看 / 最近添加 / 收藏 / 观看活动都不参与
  assert.deepEqual(
    uiState.createThumbnailQueueVideoIds({
      isHomeViewVisible: false,
      recentHomeVideos: [videos[2]],
      recentlyAddedHomeVideos: [videos[3]],
      favoriteHomeVideos: [videos[4]],
      watchActivityCarouselVideoIds: ["activity"],
      modeFilteredVideoById,
      playlistThumbnailVideos: [videos[6], videos[6]],
    }),
    ["page"],
  );
});

test("watch activity helpers build carousel and selected day cards", () => {
  const videos = [
    { id: "a", relativePath: "Show/02.mkv" },
    { id: "b", relativePath: "Show/01.mkv" },
    { id: "c", relativePath: "Show/03.mkv" },
  ];
  const createCard = (video) => ({ video, title: video.id });
  const days = [
    { date: "2026-01-01", watchedSeconds: 0, playCount: 0, completedCount: 0, emissionCount: 0, videoIds: [] },
    { date: "2026-01-02", watchedSeconds: 30, playCount: 1, completedCount: 0, emissionCount: 0, videoIds: ["missing", "a", "b"] },
    { date: "2026-01-03", watchedSeconds: 0, playCount: 0, completedCount: 0, emissionCount: 0, videoIds: ["c"] },
  ];
  const videoById = new Map(videos.map((video) => [video.id, video]));
  const carouselCardsByDate = uiState.createWatchActivityCarouselCardsByDate({ days, videoById, createCard, maxCardsPerDay: 2 });

  assert.deepEqual(Array.from(carouselCardsByDate.keys()), ["2026-01-02", "2026-01-03"]);
  assert.deepEqual(carouselCardsByDate.get("2026-01-02").map((card) => card.video.id), ["a"]);
  assert.deepEqual(uiState.createWatchActivityCarouselVideoIds(carouselCardsByDate), ["a", "c"]);
  assert.equal(uiState.resolveSelectedWatchActivityDay(days, "missing").date, "2026-01-02");

  assert.deepEqual(
    uiState.createSelectedWatchActivityCards({
      day: days[1],
      videos,
      activityStore: {
        "2026-01-02::a": { watchedSeconds: 10 },
        "2026-01-02::b": { watchedSeconds: 10 },
        "2026-01-02::c": { watchedSeconds: 60 },
      },
      createCard,
    }).map((card) => card.video.id),
    ["b", "a"],
  );
});

test("duplicate playlist helpers dedupe videos and build metadata", () => {
  const videos = [{ id: "a", name: "a.mp4" }, { id: "b", name: "b.mp4" }, { id: "c", name: "c.mp4" }];
  const groups = [
    { videos: [{ id: "a" }, { id: "b" }], severity: "duplicate", reasons: ["same size"] },
    { videos: [{ id: "b" }, { id: "missing" }, { id: "c" }], severity: "suspicious", reasons: ["similar"] },
  ];

  assert.deepEqual(uiState.getDuplicatePlaylistVideos(videos, groups), [videos[0], videos[1], videos[2]]);
  // b 已归入第 1 组，第 2 组实际只剩 c 一部，组内数量不能沿用原始 groups 的 3。
  assert.deepEqual(uiState.createDuplicatePlaylistMetaByVideoId(videos, groups).get("a"), {
    groupIndex: 1,
    groupSize: 2,
    severity: "duplicate",
    reasons: ["same size"],
  });
  assert.deepEqual(uiState.createDuplicatePlaylistMetaByVideoId(videos, groups).get("b"), {
    groupIndex: 1,
    groupSize: 2,
    severity: "duplicate",
    reasons: ["same size"],
  });
  assert.deepEqual(uiState.createDuplicatePlaylistMetaByVideoId(videos, groups).get("c"), {
    groupIndex: 2,
    groupSize: 1,
    severity: "suspicious",
    reasons: ["similar"],
  });
});

test("duplicate playlist group entries keep numbering and sizes consistent with rendered videos", () => {
  const videos = ["a", "b", "c", "d"].map((id) => ({ id, name: `${id}.mp4` }));
  const groups = [
    // 只有一部可用影片的组仍会显示，组内数量必须是 1。
    { videos: [{ id: "a" }, { id: "gone" }], severity: "suspicious", reasons: ["r1"] },
    // 这一组的影片都已归入第 1 组，必须整组消失，组编号不能出现空档。
    { videos: [{ id: "a" }, { id: "gone" }], severity: "suspicious", reasons: ["r2"] },
    { videos: [{ id: "b" }, { id: "c" }], severity: "duplicate", reasons: ["r3"] },
    { videos: [{ id: "d" }], severity: "suspicious", reasons: ["r4"] },
  ];

  const entries = uiState.createDuplicatePlaylistGroupEntries(videos, groups);
  assert.deepEqual(entries.map((entry) => entry.videos.map((video) => video.id)), [["a"], ["b", "c"], ["d"]]);
  assert.deepEqual(entries.map((entry) => entry.severity), ["suspicious", "duplicate", "suspicious"]);

  const metaById = uiState.createDuplicatePlaylistMetaByVideoId(videos, groups);
  assert.deepEqual(Array.from(metaById.entries()), [
    ["a", { groupIndex: 1, groupSize: 1, severity: "suspicious", reasons: ["r1"] }],
    ["b", { groupIndex: 2, groupSize: 2, severity: "duplicate", reasons: ["r3"] }],
    ["c", { groupIndex: 2, groupSize: 2, severity: "duplicate", reasons: ["r3"] }],
    ["d", { groupIndex: 3, groupSize: 1, severity: "suspicious", reasons: ["r4"] }],
  ]);

  // 渲染侧按 groupIndex 连续分组时，每组影片数必须与组头显示的 groupSize 相同。
  const playlistIds = uiState.getDuplicatePlaylistVideos(videos, groups).map((video) => video.id);
  const renderedGroupSizes = playlistIds.reduce((sizes, videoId) => {
    const index = metaById.get(videoId).groupIndex;
    sizes.set(index, (sizes.get(index) ?? 0) + 1);
    return sizes;
  }, new Map());
  metaById.forEach((meta) => {
    assert.equal(renderedGroupSizes.get(meta.groupIndex), meta.groupSize);
  });
  assert.deepEqual(Array.from(renderedGroupSizes.keys()).sort((a, b) => a - b), [1, 2, 3]);
});

test("series helpers derive options and filter selected series", () => {
  const videos = [
    { id: "v1", name: "01.mkv", relativePath: "Show A/01.mkv", mediaRootId: "anime" },
    { id: "v2", name: "02.mkv", relativePath: "Show A/02.mkv", mediaRootId: "anime" },
    { id: "v3", name: "01.mkv", relativePath: "Show B/01.mkv", mediaRootId: "anime" },
  ];
  const options = uiState.createSeriesOptions(videos, [{ id: "anime", label: "Anime" }]);
  const titlesById = uiState.createSeriesTitleByVideoId(videos);

  assert.deepEqual(options, [
    { key: "anime:show a", title: "Show A", count: 2, mediaRootLabel: "Anime" },
    { key: "anime:show b", title: "Show B", count: 1, mediaRootLabel: "Anime" },
  ]);
  assert.equal(titlesById.get("v1"), "Show A");
  assert.deepEqual(uiState.filterVideosBySeries(videos, options, titlesById, true, "anime:show a"), [videos[0], videos[1]]);
  assert.equal(uiState.createSeriesOptionsKey(options), "anime:show a\tShow A\t2\nanime:show b\tShow B\t1");
  assert.equal(uiState.getCurrentSeriesKey(videos[2], titlesById), "anime:show b");
  assert.deepEqual(
    uiState.getActiveSeriesOption(options, { isSeriesMode: true, selectedSeriesKey: "all", currentSeriesKey: "anime:show b" }),
    options[1],
  );
  assert.equal(uiState.getActiveSeriesOption(options, { isSeriesMode: false, selectedSeriesKey: "all", currentSeriesKey: "" }), null);
});

test("stable series titles keep identity while playback rebuilds the playlist array", () => {
  const videos = [
    { id: "v1", name: "01.mkv", relativePath: "Show A/01.mkv", mediaRootId: "anime" },
    { id: "v2", name: "02.mkv", relativePath: "Show B/01.mkv", mediaRootId: "anime" },
  ];
  const first = uiState.createStableSeriesTitleByVideoId(videos, null);
  assert.equal(first.get("v1"), "Show A");

  // 播放进度每 5 秒落一次库 → 排序重算 → 传入的是新数组，但标题没变。
  const rebuilt = videos.map((video) => ({ ...video }));
  assert.equal(uiState.createStableSeriesTitleByVideoId(rebuilt, first), first);

  // 真的改名/换目录时必须换身份，否则系列分组会停留在旧标题。
  const renamed = [{ ...videos[0], relativePath: "Show C/01.mkv" }, videos[1]];
  const next = uiState.createStableSeriesTitleByVideoId(renamed, first);
  assert.notEqual(next, first);
  assert.equal(next.get("v1"), "Show C");

  const shortened = uiState.createStableSeriesTitleByVideoId([videos[0]], first);
  assert.notEqual(shortened, first);
  assert.equal(shortened.size, 1);
});

test("home recap card entry is shown only in anime mode", () => {
  assert.equal(uiState.shouldShowHomeRecapCard("anime"), true);
  assert.equal(uiState.shouldShowHomeRecapCard("special"), false);
});

test("explicit home mode keeps renamed media roots in their original mode", () => {
  assert.equal(uiState.isMediaRootInHomeMode({ label: "我的番剧", homeMode: "anime" }, "anime"), true);
  assert.equal(uiState.isMediaRootInHomeMode({ label: "日系影片", homeMode: "special" }, "special"), true);
  assert.equal(uiState.isMediaRootInHomeMode({ label: "Anime", homeMode: null }, "anime"), false);
});

test("next episode card is hidden in special mode", () => {
  assert.equal(uiState.shouldShowNextEpisodeCard("anime"), true);
  assert.equal(uiState.shouldShowNextEpisodeCard("special"), false);
});

test("anime player entry enables series mode for the current folder series", () => {
  assert.deepEqual(uiState.resolvePlayerEntrySeriesMode("anime", "root-1::show-a"), {
    isSeriesMode: true,
    selectedSeriesKey: "root-1::show-a",
    resetPlaylistFilter: true,
  });
});

test("non-anime player entry uses regular playlist mode", () => {
  assert.deepEqual(uiState.resolvePlayerEntrySeriesMode("special", "root-1::show-a"), {
    isSeriesMode: false,
    selectedSeriesKey: "all",
    resetPlaylistFilter: false,
  });
  assert.equal(uiState.resolvePlayerEntrySeriesMode("special", null).isSeriesMode, false);
});

test("subtitle options include loaded subtitles before manual selection", () => {
  const options = uiState.createSubtitleControlOptions([
    { id: "subtitle:1", name: "Episode 01.ass", isManual: false },
    { id: "manual:1", name: "Manual.srt", isManual: true },
  ]);

  assert.deepEqual(options, [
    { value: "off", label: "字幕关闭" },
    { value: "subtitle:1", label: "Episode 01.ass" },
    { value: "manual:1", label: "手动: Manual.srt" },
    { value: "manual", label: "选择字幕..." },
  ]);
});

test("loaded matching subtitles are applied when current selection is unavailable", () => {
  assert.equal(
    uiState.resolveSubtitleSelection("stale", [
      { id: "subtitle:1", isManual: false },
      { id: "manual:1", isManual: true },
    ]),
    "subtitle:1",
  );
});

test("matching subtitles are auto-selected from off when entering a video", () => {
  assert.equal(
    uiState.resolveSubtitleSelection(
      "off",
      [
        { id: "subtitle:1", isManual: false },
        { id: "manual:1", isManual: true },
      ],
      { autoSelectFromOff: true },
    ),
    "subtitle:1",
  );
});

test("off subtitle selection is preserved outside auto-select window", () => {
  assert.equal(
    uiState.resolveSubtitleSelection("off", [
      { id: "subtitle:1", isManual: false },
      { id: "manual:1", isManual: true },
    ]),
    "off",
  );
});

test("restored embedded subtitles are auto-selected while entering the video", () => {
  assert.equal(
    uiState.resolveRestoredEmbeddedSubtitleSelection(
      "off",
      [
        { id: "embedded:video-1:cache-1", source: "embedded", videoId: "video-1" },
        { id: "embedded:video-2:cache-1", source: "embedded", videoId: "video-2" },
      ],
      "video-1",
      "video-1",
    ),
    "embedded:video-1:cache-1",
  );
});

test("restored embedded subtitles do not override a preserved off selection", () => {
  assert.equal(
    uiState.resolveRestoredEmbeddedSubtitleSelection(
      "off",
      [{ id: "embedded:video-1:cache-1", source: "embedded", videoId: "video-1" }],
      "video-1",
      null,
    ),
    "off",
  );
});

test("existing available subtitle selection is preserved", () => {
  assert.equal(
    uiState.resolveSubtitleSelection("manual:1", [
      { id: "subtitle:1", isManual: false },
      { id: "manual:1", isManual: true },
    ]),
    "manual:1",
  );
});

test("embedded subtitles are converted to persisted restore records", () => {
  assert.deepEqual(
    uiState.createPersistedEmbeddedSubtitles([
      {
        id: "embedded:video-1:cache-1",
        name: "内封字幕 chi CHS",
        relativePath: "Show/E01.mkv#subtitle-2",
        source: "embedded",
        format: "vtt",
        videoId: "video-1",
        embeddedTrack: { streamIndex: 2, codec: "ass", language: "chi", title: "CHS", extractable: true },
      },
      {
        id: "external:1",
        name: "E01.srt",
        relativePath: "Show/E01.srt",
        source: "external",
      },
    ]),
    [
      {
        id: "embedded:video-1:cache-1",
        name: "内封字幕 chi CHS",
        relativePath: "Show/E01.mkv#subtitle-2",
        format: "vtt",
        videoId: "video-1",
        embeddedTrack: { streamIndex: 2, codec: "ass", language: "chi", title: "CHS", extractable: true },
      },
    ],
  );
});
