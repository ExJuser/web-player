import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const {
  assertUniqueCommandIds,
  createAppCommands,
  findCommandById,
  getRunnableCommands,
} = await importTsModule(new URL("../src/commandRegistry.ts", import.meta.url));
const {
  holdRates,
  playbackModeOptions,
  playlistPageSizeOptions,
  playlistSortOptions,
  rates,
  seekSteps,
} = await importTsModule(new URL("../src/playerConstants.ts", import.meta.url));
const { createCommandIntentCandidates } = await importTsModule(new URL("../src/commandTypes.ts", import.meta.url));

/** 记录所有被调用的动作，便于断言命令确实委派给了正确的回调 */
function createHarness(overrides = {}) {
  const calls = [];
  const record = (name) => (...args) => {
    calls.push([name, ...args]);
  };
  const context = {
    activeView: "home",
    hasCurrentVideo: false,
    currentVideoLabel: "",
    currentVideoActorNames: [],
    isCurrentVideoFavorite: false,
    isAiConfigured: false,
    isAiLoading: false,
    cancelAiGeneration: record("cancelAiGeneration"),
    isPrivacyMode: false,
    isPictureInPicture: false,
    isDocumentPictureInPicture: false,
    isDocumentPictureInPictureMinimized: false,
    togglePictureInPictureMinimize: record("togglePictureInPictureMinimize"),
    isCinemaMode: false,
    theme: "dark",
    playbackMode: "sequential",
    playbackRate: 1,
    seekStep: 15,
    holdPlaybackRate: 4,
    playlistSortMode: "name",
    isPlaylistSortReversed: false,
    playlistPageSize: 50,
    isStartFromHighEnergy: false,
    hasSelectedSubtitle: false,
    canGenerateHighlightMontage: false,
    canRestoreWithLada: false,
    canDeleteCompatibleMedia: false,
    canCreateCompatibleMedia: false,
    compatibleMediaDisabledReason: undefined,
    hasActiveCompatibleMediaTask: false,
    hasPausedCompatibleMediaTask: false,
    hasMediaProcessingTask: false,
    hasActiveMediaProcessingTask: false,
    hasQueuedMediaProcessingTask: false,
    canRetryMediaProcessingTask: false,
    thumbnailQueueFailedCount: 0,
    retryFailedThumbnails: record("retryFailedThumbnails"),
    isMediaScanRunning: false,
    cancelMediaScan: record("cancelMediaScan"),
    detachedCastSessions: [],
    stopDetachedCast: record("stopDetachedCast"),
    castEnhancementMode: "off",
    castEnhancementDisabledReason: undefined,
    castEnhancementProfiles: { anime: true, general: true },
    setCastEnhancementMode: record("setCastEnhancementMode"),
    hasRatingEntry: false,
    hasSelectedPhotoAlbum: false,
    hasAvailablePhotoAlbums: false,
    duplicateVideoCandidateCount: 0,
    isDuplicateVideoDetectionRunning: false,
    isPhotoImmersive: false,
    canDeleteCurrentPhoto: false,
    goHome: record("goHome"),
    goLibrary: record("goLibrary"),
    goRecommendationFeed: record("goRecommendationFeed"),
    openIdleCurrentVideo: record("openIdleCurrentVideo"),
    removableMediaRoots: [{ id: "root-a", label: "待整理", basename: "待整理", path: "D:/media" }],
    isLibraryScanning: false,
    requestRemoveMediaRoot: record("requestRemoveMediaRoot"),
    retryRecommendationAnalysis: record("retryRecommendationAnalysis"),
    failedRecommendationAnalysisCount: 0,
    startRecommendationUpgrade: record("startRecommendationUpgrade"),
    recommendationUpgradeCount: 0,
    toggleRecommendationAnalysisPause: record("toggleRecommendationAnalysisPause"),
    isRecommendationAnalysisPaused: false,
    hasRecommendationAnalysisWork: false,
    goExplore: record("goExplore"),
    goExploreSection: record("goExploreSection"),
    goPhotos: record("goPhotos"),
    goPhotoAlbumList: record("goPhotoAlbumList"),
    updatePlaylistSortMode: record("updatePlaylistSortMode"),
    togglePlaylistSortDirection: record("togglePlaylistSortDirection"),
    updatePlaylistPageSize: record("updatePlaylistPageSize"),
    updatePlaybackMode: record("updatePlaybackMode"),
    updateSeekStep: record("updateSeekStep"),
    updateHoldPlaybackRate: record("updateHoldPlaybackRate"),
    toggleStartFromHighEnergy: record("toggleStartFromHighEnergy"),
    setPlaybackRate: record("setPlaybackRate"),
    toggleTheme: record("toggleTheme"),
    toggleCinemaMode: record("toggleCinemaMode"),
    togglePrivacyMode: record("togglePrivacyMode"),
    togglePlay: record("togglePlay"),
    seekBy: record("seekBy"),
    seekTo: record("seekTo"),
    playNextInContext: record("playNextInContext"),
    playPreviousInContext: record("playPreviousInContext"),
    toggleCurrentFavorite: record("toggleCurrentFavorite"),
    toggleMute: record("toggleMute"),
    toggleFullscreen: record("toggleFullscreen"),
    togglePictureInPicture: record("togglePictureInPicture"),
    openPlayerView: record("openPlayerView"),
    rotateVideoClockwise: record("rotateVideoClockwise"),
    openCurrentVideoTags: record("openCurrentVideoTags"),
    openTagManager: record("openTagManager"),
    managedVideoTagCount: 0,
    videoSearchHistoryCount: 0,
    clearVideoSearchHistory: record("clearVideoSearchHistory"),
    startVideoSearch: record("startVideoSearch"),
    openCurrentVideoRating: record("openCurrentVideoRating"),
    copyCurrentVideoActorNames: record("copyCurrentVideoActorNames"),
    openCurrentVideoActorList: record("openCurrentVideoActorList"),
    requestRenameCurrentVideo: record("requestRenameCurrentVideo"),
    requestDeleteCurrentVideo: record("requestDeleteCurrentVideo"),
    chooseSubtitleFile: record("chooseSubtitleFile"),
    probeEmbeddedSubtitles: record("probeEmbeddedSubtitles"),
    openAiSubtitlePanel: record("openAiSubtitlePanel"),
    loadSubtitleSummary: record("loadSubtitleSummary"),
    askSubtitleQuestion: record("askSubtitleQuestion"),
    loadProgressRecap: record("loadProgressRecap"),
    markHighEnergySegment: record("markHighEnergySegment"),
    openHighlightMontage: record("openHighlightMontage"),
    openLadaRestoration: record("openLadaRestoration"),
    openCompatibleMediaDelete: record("openCompatibleMediaDelete"),
    openCompatibleMediaCreate: record("openCompatibleMediaCreate"),
    pauseCompatibleMediaTask: record("pauseCompatibleMediaTask"),
    resumeCompatibleMediaTask: record("resumeCompatibleMediaTask"),
    cancelCompatibleMediaTask: record("cancelCompatibleMediaTask"),
    reopenMediaProcessingTask: record("reopenMediaProcessingTask"),
    cancelMediaProcessingTask: record("cancelMediaProcessingTask"),
    moveQueuedMediaProcessingTaskToFront: record("moveQueuedMediaProcessingTaskToFront"),
    retryMediaProcessingTask: record("retryMediaProcessingTask"),
    openShortcutDialog: record("openShortcutDialog"),
    openCacheStatusDialog: record("openCacheStatusDialog"),
    requestAddMediaLibrary: record("requestAddMediaLibrary"),
    openClipboardIntent: record("openClipboardIntent"),
    isClipboardIntentBusy: false,
    runDuplicateVideoDetection: record("runDuplicateVideoDetection"),
    openRandomPhotoAlbum: record("openRandomPhotoAlbum"),
    movePhoto: record("movePhoto"),
    togglePhotoAlbumFavorite: record("togglePhotoAlbumFavorite"),
    setPhotoImmersive: record("setPhotoImmersive"),
    markPhotoAlbumCompleted: record("markPhotoAlbumCompleted"),
    resetPhotoAlbumProgress: record("resetPhotoAlbumProgress"),
    requestDeleteCurrentPhoto: record("requestDeleteCurrentPhoto"),
    hasMediaRoots: true,
    goCleanup: record("goCleanup"),
    rescanCleanupMediaRoots: record("rescanCleanupMediaRoots"),
    cleanupState: {
      phase: "idle",
      isStale: false,
      suggestedCount: 0,
      failedCount: 0,
      pageSelectableCount: 0,
      pagePendingCount: 0,
      canGoBack: false,
      canGoForward: false,
      canGoUp: false,
      canUseDirectory: false,
      canOpenDirectory: false,
    },
    pauseCleanup: record("pauseCleanup"),
    resumeCleanup: record("resumeCleanup"),
    cancelCleanup: record("cancelCleanup"),
    retryCleanupFailed: record("retryCleanupFailed"),
    selectCleanupSuggested: record("selectCleanupSuggested"),
    selectCleanupPage: record("selectCleanupPage"),
    cleanupBack: record("cleanupBack"),
    cleanupForward: record("cleanupForward"),
    cleanupUp: record("cleanupUp"),
    showCleanupFolders: record("showCleanupFolders"),
    showCleanupList: record("showCleanupList"),
    selectCleanupCurrentDirectory: record("selectCleanupCurrentDirectory"),
    openCleanupCurrentDirectory: record("openCleanupCurrentDirectory"),
    ...overrides,
  };
  return { context, calls, commands: createAppCommands(context), run: (id, payload) => {
    const command = findCommandById(createAppCommands(context), id);
    assert.ok(command, `命令 ${id} 应存在`);
    command.run(payload);
    return command;
  } };
}

/** 一部影片可用的完整上下文 */
const withVideo = {
  hasCurrentVideo: true,
  currentVideoLabel: "第 03 集.mkv",
  isCurrentVideoFavorite: true,
  isAiConfigured: true,
  hasSelectedSubtitle: true,
  canGenerateHighlightMontage: true,
  canRestoreWithLada: true,
  canDeleteCompatibleMedia: true,
  canCreateCompatibleMedia: true,
  hasMediaProcessingTask: true,
  hasRatingEntry: true,
};

test("idle commands guard inactive, preparing, casting and empty states", () => {
  let skips = 0;
  const idle = { current: null, devices: [], phase: "preparing", castBusy: false, volume: 0.7, canSetVolume: true, skip: () => { skips++; } };
  const off = createHarness({ idle });
  assert.ok(findCommandById(createAppCommands(off.context), "idle.skip").disabledReason);
  off.run("idle.skip");
  assert.equal(skips, 0);
  const preparing = createHarness({ ...withVideo, activeView: "idle", idle });
  const commands = createAppCommands(preparing.context);
  assert.equal(findCommandById(commands, "idle.togglePause").disabledReason, undefined);
  assert.ok(findCommandById(commands, "idle.skip").disabledReason);
  assert.match(findCommandById(commands, "player.togglePlay").disabledReason, /挂机/);
  const playing = createHarness({ activeView: "idle", idle: { ...idle, phase: "ready", current: { id: "a" } } });
  playing.run("idle.skip");
  assert.equal(skips, 1);
  const busy = createHarness({ activeView: "idle", idle: { ...idle, current: { id: "a" }, castBusy: true } });
  busy.run("idle.skip");
  assert.equal(skips, 1);

  // "回到当前片段所属影片"共用同一套守卫：不在挂机 / 队列为空 / 正在控制电视时保留条目并给出原因。
  assert.ok(findCommandById(createAppCommands(off.context), "idle.openVideo").disabledReason);
  off.run("idle.openVideo");
  assert.equal(off.calls.filter(([name]) => name === "openIdleCurrentVideo").length, 0);
  playing.run("idle.openVideo");
  assert.equal(playing.calls.filter(([name]) => name === "openIdleCurrentVideo").length, 1);
  assert.ok(findCommandById(createAppCommands(busy.context), "idle.openVideo").disabledReason);
  busy.run("idle.openVideo");
  assert.equal(busy.calls.filter(([name]) => name === "openIdleCurrentVideo").length, 0, "正在控制电视时不应放行");
});

test("idle cast enhancement commands follow capability, queue and session state", () => {
  const enhanceCalls = [];
  const readyIdle = {
    current: { id: "a" },
    devices: [],
    phase: "ready",
    castBusy: false,
    volume: 0.7,
    canSetVolume: true,
    skip: () => {},
    enhancementMode: "off",
    enhancementCapabilities: { available: true, profiles: { anime: { available: true }, general: { available: true } } },
    setEnhancementMode: (mode) => enhanceCalls.push(mode),
    stopCast: () => {},
    discover: () => {},
    startCast: () => {},
  };
  const active = createHarness({ ...withVideo, activeView: "idle", idle: readyIdle });
  const commands = new Map(createAppCommands(active.context).map((command) => [command.id, command]));
  assert.equal(commands.get("idle.cast.enhance.toggle").title, "挂机 · 开启实时画质增强");
  assert.equal(commands.get("idle.cast.enhance.toggle").disabledReason, undefined);
  active.run("idle.cast.enhance.toggle");
  assert.deepEqual(enhanceCalls, ["auto"], "命令不可用时 run 由注册表兜底，可用时必须真的切换");
  active.run("idle.cast.enhance.anime");
  assert.deepEqual(enhanceCalls, ["auto", "anime"]);

  // 本机没有对应档位 / 队列为空 / 不在挂机页 / 逐段回退：条目保留并给出原因。
  const noAnime = new Map(createAppCommands(createHarness({
    ...withVideo,
    activeView: "idle",
    idle: { ...readyIdle, enhancementCapabilities: { available: true, profiles: { anime: { available: false }, general: { available: true } } } },
  }).context).map((command) => [command.id, command]));
  assert.match(noAnime.get("idle.cast.enhance.anime").disabledReason, /不支持该画质增强档位/);
  const offline = new Map(createAppCommands(createHarness({
    ...withVideo,
    activeView: "idle",
    idle: { ...readyIdle, enhancementDisabledReason: "画质增强不可用：未检测到可用的 NVIDIA 硬件编码器" },
  }).context).map((command) => [command.id, command]));
  assert.match(offline.get("idle.cast.enhance.toggle").disabledReason, /NVIDIA/);
  assert.ok(findCommandById(createAppCommands(createHarness({ idle: readyIdle }).context), "idle.cast.enhance.toggle").disabledReason);
});

test("registry exposes a large, unique, well-formed command set", () => {
  const { context } = createHarness(withVideo);
  const commands = createAppCommands(context);
  assert.deepEqual(assertUniqueCommandIds(commands), [], "命令 id 必须唯一");
  assert.ok(commands.length > 60, `命令数量应足够覆盖主要入口，实际 ${commands.length}`);
  commands.forEach((command) => {
    assert.ok(command.id && command.title.trim(), `命令缺少 id/标题：${command.id}`);
    assert.ok(command.group.trim(), `命令缺少分组：${command.id}`);
    assert.equal(typeof command.run, "function");
  });
});

test("every option list from playerConstants is generated", () => {
  const { context } = createHarness(withVideo);
  const ids = new Set(createAppCommands(context).map((command) => command.id));
  playlistSortOptions.forEach((option) => assert.ok(ids.has(`library.sort.${option.value}`), `缺少排序命令 ${option.value}`));
  playbackModeOptions.forEach((option) => assert.ok(ids.has(`playback.mode.${option.value}`), `缺少播放模式 ${option.value}`));
  playlistPageSizeOptions.forEach((size) => assert.ok(ids.has(`library.pageSize.${size}`), `缺少分页命令 ${size}`));
  seekSteps.forEach((step) => assert.ok(ids.has(`playback.seekStep.${step}`), `缺少步长命令 ${step}`));
  holdRates.forEach((rate) => assert.ok(ids.has(`playback.holdRate.${rate}`), `缺少按住倍速 ${rate}`));
  rates.forEach((rate) => assert.ok(ids.has(`player.rate.${rate}`), `缺少倍速命令 ${rate}`));
});

test("片库导航命令始终可用并委派到导航回调", () => {
  const harness = createHarness();
  const byId = new Map(createAppCommands(harness.context).map((command) => [command.id, command]));
  assert.equal(byId.get("view.library").disabledReason, undefined);
  harness.run("view.library");
  assert.deepEqual(harness.calls, [["goLibrary"]]);
});

test("commands requiring a video are disabled with an explicit reason until one is open", () => {
  const { context } = createHarness();
  const commands = createAppCommands(context);
  const byId = new Map(commands.map((command) => [command.id, command]));
  assert.equal(byId.get("player.togglePlay").disabledReason, "先打开一部影片");
  assert.equal(byId.get("player.delete").disabledReason, "先打开一部影片");
  assert.equal(byId.get("player.seekTo").disabledReason, "先打开一部影片");
  assert.equal(byId.get("player.favorite").title, "收藏当前影片");
  assert.equal(byId.get("view.home").disabledReason, undefined, "导航类命令与影片无关");

  const withVideoCommands = createAppCommands(createHarness(withVideo).context);
  const withVideoById = new Map(withVideoCommands.map((command) => [command.id, command]));
  assert.equal(withVideoById.get("player.togglePlay").disabledReason, undefined);
  assert.equal(withVideoById.get("player.favorite").title, "取消收藏当前影片");
  assert.equal(withVideoById.get("player.favorite").hint, "第 03 集.mkv");
});

test("capability guards explain why a command is unavailable", () => {
  const { context } = createHarness({ hasCurrentVideo: true });
  const byId = new Map(createAppCommands(context).map((command) => [command.id, command]));
  assert.equal(byId.get("player.montage").disabledReason, "当前影片没有可混剪的片段");
  assert.equal(byId.get("player.lada").disabledReason, "本机没有可用的 lada-cli");
  assert.equal(byId.get("player.compatible.delete").disabledReason, "当前影片没有兼容格式缓存");
  assert.equal(byId.get("player.compatible.create").disabledReason, "当前影片不需要生成兼容 MP4");
  assert.equal(byId.get("player.compatible.pause").disabledReason, "当前没有可暂停的兼容 MP4 任务");
  assert.equal(byId.get("player.compatible.resume").disabledReason, "当前没有已暂停的兼容 MP4 任务");
  assert.equal(byId.get("player.compatible.cancel").disabledReason, "当前没有正在生成的兼容 MP4");
  assert.equal(byId.get("player.ai.summary").disabledReason, "先在播放器里选择一条字幕");
  assert.equal(byId.get("player.task.reopen").disabledReason, "当前没有后台任务");
  assert.equal(byId.get("player.task.cancel").disabledReason, "当前没有正在运行或排队中的马赛克修复 / 剪辑拼接任务");
  assert.equal(byId.get("player.task.priority").disabledReason, "当前没有排队中的影片处理任务");
  // 没有会话内参数就说清为什么给不出重试，而不是藏起来。
  assert.match(byId.get("player.task.retry").disabledReason, /重试只在本次会话内有效/);
  // 缩略图失败项也要能查出来并重试：没有失败项时给原因，不藏条目。
  assert.equal(byId.get("player.thumbnail.retry").disabledReason, "当前没有生成失败的缩略图");
  // 媒体库扫描的取消入口：没有扫描在跑时给原因，不藏条目。
  assert.equal(byId.get("system.scan.cancel").disabledReason, "当前没有正在进行的媒体库扫描");
  const scanning = new Map(createAppCommands(createHarness({ isMediaScanRunning: true }).context).map((command) => [command.id, command]));
  assert.equal(scanning.get("system.scan.cancel").disabledReason, undefined);
  // AI 生成中不能重入（两轮流会往同一个 state 拼答案），但取消入口必须可用。
  assert.equal(byId.get("player.ai.cancel").disabledReason, "当前没有正在生成的 AI 结果");
  const aiBusy = new Map(createAppCommands(createHarness({
    isAiConfigured: true,
    hasSelectedSubtitle: true,
    isAiLoading: true,
  }).context).map((command) => [command.id, command]));
  assert.match(aiBusy.get("player.ai.summary").disabledReason, /AI 正在生成/);
  assert.match(aiBusy.get("player.ai.ask").disabledReason, /AI 正在生成/);
  assert.match(aiBusy.get("player.ai.recap").disabledReason, /AI 正在生成/);
  assert.equal(aiBusy.get("player.ai.cancel").disabledReason, undefined);
  const aiIdle = new Map(createAppCommands(createHarness({
    isAiConfigured: true,
    hasSelectedSubtitle: true,
    isAiLoading: false,
  }).context).map((command) => [command.id, command]));
  assert.equal(aiIdle.get("player.ai.summary").disabledReason, undefined);
  assert.equal(aiIdle.get("player.ai.cancel").disabledReason, "当前没有正在生成的 AI 结果");
  assert.equal(byId.get("player.cinema").disabledReason, undefined);
  assert.equal(byId.get("system.duplicate").disabledReason, "当前媒体库视频不足 2 个");
  assert.equal(byId.get("photos.random").disabledReason, "当前没有可打开的图集");
  assert.equal(byId.get("system.shortcuts").disabledReason, undefined);
  // 统一剪贴板入口：空状态也可用；正在读取/拉起时保留条目但给禁用原因。
  assert.equal(byId.get("system.clipboardIntent").disabledReason, undefined);
  const clipboardBusy = new Map(createAppCommands(createHarness({ isClipboardIntentBusy: true }).context).map((command) => [command.id, command]));
  assert.match(clipboardBusy.get("system.clipboardIntent").disabledReason, /正在读取剪贴板或拉起迅雷/);
  const clipboardInvocation = createHarness();
  clipboardInvocation.run("system.clipboardIntent");
  assert.equal(clipboardInvocation.calls.some(([name]) => name === "openClipboardIntent"), true);
  // 旧的并列入口已被统一入口取代，不能再出现。
  assert.equal(byId.get("system.thunderMagnet"), undefined);
  assert.equal(byId.get("system.avidCheck"), undefined);
  // 媒体模式概念已移除：不再有切换追番 / 特殊模式的命令。
  assert.equal(byId.get("library.mode.anime"), undefined);
  assert.equal(byId.get("library.mode.special"), undefined);

  const withoutVideo = new Map(createAppCommands(createHarness().context).map((command) => [command.id, command]));
  assert.equal(withoutVideo.get("player.cinema").disabledReason, "先打开一部影片");

  const aiOff = new Map(createAppCommands(createHarness({ ...withVideo, isAiConfigured: false }).context).map((command) => [command.id, command]));
  assert.equal(aiOff.get("player.ai.summary").disabledReason, "未配置 DEEPSEEK_API_KEY");
  assert.equal(aiOff.get("player.ai.panel").disabledReason, "未配置 DEEPSEEK_API_KEY");

  const available = new Map(createAppCommands(createHarness({
    ...withVideo,
    hasAvailablePhotoAlbums: true,
    duplicateVideoCandidateCount: 2,
  }).context).map((command) => [command.id, command]));
  assert.equal(available.get("player.cinema").disabledReason, undefined);
  assert.equal(available.get("system.duplicate").disabledReason, undefined);
  assert.equal(available.get("photos.random").disabledReason, undefined);
});

test("影片处理任务命令按状态给出取消、置顶与重试入口", () => {
  const idle = new Map(createAppCommands(createHarness({ ...withVideo }).context).map((command) => [command.id, command]));
  assert.match(idle.get("player.task.cancel").disabledReason, /没有正在运行或排队中/);
  assert.match(idle.get("player.task.priority").disabledReason, /没有排队中/);
  assert.ok(idle.get("player.task.retry").disabledReason);

  const active = createHarness({ ...withVideo, hasActiveMediaProcessingTask: true, canRetryMediaProcessingTask: false });
  const activeCommands = new Map(createAppCommands(active.context).map((command) => [command.id, command]));
  assert.equal(activeCommands.get("player.task.cancel").disabledReason, undefined);
  assert.ok(activeCommands.get("player.task.retry").disabledReason, "在跑的任务不该给重试");
  active.run("player.task.cancel");
  assert.equal(active.calls.filter(([name]) => name === "cancelMediaProcessingTask").length, 1);

  // 排队中的任务既占取消入口也占置顶入口：队列里等着的东西必须收得回、挪得动。
  const queued = createHarness({ ...withVideo, hasQueuedMediaProcessingTask: true, hasActiveMediaProcessingTask: false });
  const queuedCommands = new Map(createAppCommands(queued.context).map((command) => [command.id, command]));
  assert.equal(queuedCommands.get("player.task.cancel").disabledReason, undefined);
  assert.equal(queuedCommands.get("player.task.priority").disabledReason, undefined);
  queued.run("player.task.priority");
  assert.equal(queued.calls.filter(([name]) => name === "moveQueuedMediaProcessingTaskToFront").length, 1);

  // 失败/中断留下的记录允许按原参数重试（前端只在会话内留着参数）。
  const retryable = createHarness({ ...withVideo, canRetryMediaProcessingTask: true, hasMediaProcessingTask: true });
  const retryCommands = new Map(createAppCommands(retryable.context).map((command) => [command.id, command]));
  assert.equal(retryCommands.get("player.task.retry").disabledReason, undefined);
  retryable.run("player.task.retry");
  assert.equal(retryable.calls.filter(([name]) => name === "retryMediaProcessingTask").length, 1);
});

test("compatible media task commands expose pause resume and cancel by state", () => {
  const active = new Map(createAppCommands(createHarness({ ...withVideo, hasActiveCompatibleMediaTask: true }).context)
    .map((command) => [command.id, command]));
  assert.equal(active.get("player.compatible.pause").disabledReason, undefined);
  assert.equal(active.get("player.compatible.cancel").disabledReason, undefined);

  const paused = new Map(createAppCommands(createHarness({ ...withVideo, hasPausedCompatibleMediaTask: true }).context)
    .map((command) => [command.id, command]));
  assert.equal(paused.get("player.compatible.resume").disabledReason, undefined);
  assert.equal(paused.get("player.compatible.cancel").disabledReason, undefined);
});

test("feed analysis commands stay listed with a state-aware reason", () => {
  const idle = new Map(createAppCommands(createHarness().context).map((command) => [command.id, command]));
  assert.equal(idle.get("feed.retry-failed-analysis").disabledReason, "当前没有分析失败的影片");
  assert.equal(idle.get("feed.upgrade-library").disabledReason, "当前媒体库没有需要升级的影片");
  assert.equal(idle.get("feed.toggle-analysis").title, "刷片 · 暂停片段分析");
  assert.equal(idle.get("feed.toggle-analysis").disabledReason, "当前没有正在进行的片段分析");

  const running = createHarness({
    failedRecommendationAnalysisCount: 2,
    recommendationUpgradeCount: 40,
    isRecommendationAnalysisPaused: true,
    hasRecommendationAnalysisWork: true,
  });
  const byId = new Map(createAppCommands(running.context).map((command) => [command.id, command]));
  assert.equal(byId.get("feed.upgrade-library").disabledReason, undefined);
  assert.equal(byId.get("feed.toggle-analysis").title, "刷片 · 继续片段分析");
  assert.equal(byId.get("feed.toggle-analysis").disabledReason, undefined);
  running.run("feed.upgrade-library");
  running.run("feed.toggle-analysis");
  assert.deepEqual(running.calls, [["startRecommendationUpgrade"], ["toggleRecommendationAnalysisPause"]]);
});

test("tag manager command stays listed with a count hint and a state-aware reason", () => {
  const empty = new Map(createAppCommands(createHarness().context).map((command) => [command.id, command]));
  assert.equal(empty.get("library.tags.manage").disabledReason, "当前媒体库还没有影片标签");
  assert.equal(empty.get("library.tags.manage").hint, undefined);

  const withTags = createHarness({ managedVideoTagCount: 12 });
  const byId = new Map(createAppCommands(withTags.context).map((command) => [command.id, command]));
  assert.equal(byId.get("library.tags.manage").disabledReason, undefined);
  assert.equal(byId.get("library.tags.manage").hint, "12 个标签");
  withTags.run("library.tags.manage");
  assert.deepEqual(withTags.calls, [["openTagManager"]]);
});

test("search history command keeps a count hint and a state-aware reason", () => {
  const empty = new Map(createAppCommands(createHarness().context).map((command) => [command.id, command]));
  // 没有历史时条目保留并说明原因，而不是给一个点进去什么也没发生的入口。
  assert.equal(empty.get("library.search.clearHistory").disabledReason, "还没有搜索历史");
  assert.equal(empty.get("library.search.clearHistory").hint, undefined);
  assert.equal(empty.get("library.search").disabledReason, undefined, "搜索影片与有没有历史无关");

  const withHistory = createHarness({ videoSearchHistoryCount: 3 });
  const byId = new Map(createAppCommands(withHistory.context).map((command) => [command.id, command]));
  assert.equal(byId.get("library.search.clearHistory").disabledReason, undefined);
  assert.equal(byId.get("library.search.clearHistory").hint, "3 条");
  withHistory.run("library.search.clearHistory");
  assert.deepEqual(withHistory.calls, [["clearVideoSearchHistory"]]);

  // AI 意图带来的 text 要原样交给搜索；没有 text 时也要走同一条（聚焦搜索框）。
  const search = createHarness();
  search.commands.find((command) => command.id === "library.search").run({ text: "无职转生" });
  search.commands.find((command) => command.id === "library.search").run();
  assert.deepEqual(search.calls, [["startVideoSearch", "无职转生"], ["startVideoSearch", ""]]);
  assert.equal(createAppCommands(createHarness().context).find((command) => command.id === "library.search").input, "text");

  const blocked = createHarness({ videoSearchHistoryCount: 0 });
  blocked.run("library.search.clearHistory");
  assert.deepEqual(blocked.calls, [], "没有历史时不允许真清空");
});

test("photo commands follow the current album and viewing context", () => {
  const viewer = createHarness({ activeView: "photoViewer", hasSelectedPhotoAlbum: true, canDeleteCurrentPhoto: true });
  const byId = new Map(createAppCommands(viewer.context).map((command) => [command.id, command]));
  assert.equal(byId.get("photos.next").disabledReason, undefined);
  assert.equal(byId.get("photos.deleteCurrent").disabledReason, undefined);

  const home = new Map(createAppCommands(createHarness().context).map((command) => [command.id, command]));
  assert.equal(home.get("photos.next").disabledReason, "先打开一本图集");
  assert.equal(home.get("photos.deleteCurrent").disabledReason, "当前没有可删除的图片");
});

test("picture-in-picture command follows the live pip state", () => {
  const idle = new Map(createAppCommands(createHarness(withVideo).context).map((command) => [command.id, command]));
  assert.equal(idle.get("player.pip").title, "画中画");
  assert.equal(idle.get("player.pip").hint, undefined);

  const active = new Map(createAppCommands(createHarness({ ...withVideo, isPictureInPicture: true }).context).map((command) => [command.id, command]));
  assert.equal(active.get("player.pip").title, "退出画中画");
  assert.equal(active.get("player.pip").hint, "正在画中画窗口播放");
});

test("picture-in-picture minimize command is only for the custom window", () => {
  // 原生小窗由浏览器绘制，页面没有可收起的控件；命令保留但说清原因。
  const nativeOnly = createHarness({ ...withVideo, isPictureInPicture: true, isDocumentPictureInPicture: false });
  const nativeById = new Map(createAppCommands(nativeOnly.context).map((command) => [command.id, command]));
  assert.equal(nativeById.get("player.pipMinimize").disabledReason, "当前没有定制画中画小窗");

  const open = createHarness({ ...withVideo, isPictureInPicture: true, isDocumentPictureInPicture: true });
  const openById = new Map(createAppCommands(open.context).map((command) => [command.id, command]));
  assert.equal(openById.get("player.pipMinimize").title, "最小化画中画小窗");
  assert.equal(openById.get("player.pipMinimize").hint, "收成置顶细条，不挡桌面");
  open.run("player.pipMinimize");
  assert.deepEqual(open.calls, [["togglePictureInPictureMinimize"]]);

  // 已经在细条里时，同一条命令变成还原，不能让用户再"最小化"一次。
  const minimized = new Map(createAppCommands(createHarness({
    ...withVideo,
    isPictureInPicture: true,
    isDocumentPictureInPicture: true,
    isDocumentPictureInPictureMinimized: true,
  }).context).map((command) => [command.id, command]));
  assert.equal(minimized.get("player.pipMinimize").title, "还原画中画小窗");
  assert.equal(minimized.get("player.pipMinimize").hint, "当前已是最小化");
});

test("return-to-player command guards the video and the current view", () => {
  // 后台任务里的画中画行给的就是这个出口，命令面板必须同源、同守卫。
  const noVideo = createHarness();
  const noVideoById = new Map(createAppCommands(noVideo.context).map((command) => [command.id, command]));
  assert.equal(noVideoById.get("player.returnToPlayer").disabledReason, "先打开一部影片");
  noVideo.run("player.returnToPlayer");
  assert.deepEqual(noVideo.calls, []);

  const alreadyThere = createHarness({ ...withVideo, activeView: "player", isPictureInPicture: true });
  const alreadyThereById = new Map(createAppCommands(alreadyThere.context).map((command) => [command.id, command]));
  assert.equal(alreadyThereById.get("player.returnToPlayer").disabledReason, "已经在播放器视图");
  alreadyThere.run("player.returnToPlayer");
  assert.deepEqual(alreadyThere.calls, []);

  const fromHome = createHarness({ ...withVideo, activeView: "home", isPictureInPicture: true });
  const fromHomeById = new Map(createAppCommands(fromHome.context).map((command) => [command.id, command]));
  assert.equal(fromHomeById.get("player.returnToPlayer").disabledReason, undefined);
  assert.equal(fromHomeById.get("player.returnToPlayer").hint, "第 03 集.mkv");
  fromHome.run("player.returnToPlayer");
  assert.deepEqual(fromHome.calls, [["openPlayerView"]]);
});

test("copy-actor and actor-list commands follow the current video's actor data", () => {
  const noActor = createHarness({ hasCurrentVideo: true });
  const noActorById = new Map(createAppCommands(noActor.context).map((command) => [command.id, command]));
  assert.equal(noActorById.get("player.copyActorName").disabledReason, "当前影片没有演员数据");
  assert.equal(noActorById.get("player.actorList").disabledReason, "当前影片没有演员数据");
  noActor.run("player.copyActorName");
  noActor.run("player.actorList");
  assert.deepEqual(noActor.calls, []);

  const singleActor = createHarness({ hasCurrentVideo: true, currentVideoActorNames: ["演员甲"] });
  const singleById = new Map(createAppCommands(singleActor.context).map((command) => [command.id, command]));
  assert.equal(singleById.get("player.copyActorName").disabledReason, undefined);
  assert.equal(singleById.get("player.copyActorName").hint, "演员甲");
  assert.equal(singleById.get("player.actorList").disabledReason, undefined);
  assert.equal(singleById.get("player.actorList").hint, "1 位");
  singleActor.run("player.copyActorName");
  assert.deepEqual(singleActor.calls, [["copyCurrentVideoActorNames"]]);
  singleActor.run("player.actorList");
  assert.deepEqual(singleActor.calls.at(-1), ["openCurrentVideoActorList"]);

  const multiActor = createHarness({ hasCurrentVideo: true, currentVideoActorNames: ["演员甲", "演员乙", "演员丙"] });
  const multiById = new Map(createAppCommands(multiActor.context).map((command) => [command.id, command]));
  assert.equal(multiById.get("player.copyActorName").disabledReason, undefined);
  assert.equal(multiById.get("player.copyActorName").hint, "共 3 位");
  assert.equal(multiById.get("player.actorList").disabledReason, undefined);
  assert.equal(multiById.get("player.actorList").hint, "3 位");
  multiActor.run("player.copyActorName");
  assert.deepEqual(multiActor.calls, [["copyCurrentVideoActorNames"]]);

  const videoClosed = createHarness({ currentVideoActorNames: ["演员甲"] });
  const closedById = new Map(createAppCommands(videoClosed.context).map((command) => [command.id, command]));
  assert.equal(closedById.get("player.copyActorName").disabledReason, "先打开一部影片");
  assert.equal(closedById.get("player.actorList").disabledReason, "先打开一部影片");
});

test("actor profile refresh command follows Amane availability and delegates when runnable", () => {
  const disconnected = new Map(createAppCommands(createHarness().context).map((command) => [command.id, command]));
  assert.equal(disconnected.get("actor.refreshProfiles").disabledReason, "尚未连接 Amane 刮削服务");

  let refreshed = 0;
  const unconfigured = createHarness({ refreshActorProfiles: () => { refreshed += 1; }, isActorProfileSyncConfigured: false });
  const unconfiguredById = new Map(createAppCommands(unconfigured.context).map((command) => [command.id, command]));
  assert.equal(unconfiguredById.get("actor.refreshProfiles").disabledReason, "未配置 Amane 刮削服务");
  unconfigured.run("actor.refreshProfiles");
  assert.equal(refreshed, 0);

  const ready = createHarness({ refreshActorProfiles: () => { refreshed += 1; }, isActorProfileSyncConfigured: true });
  const readyById = new Map(createAppCommands(ready.context).map((command) => [command.id, command]));
  assert.equal(readyById.get("actor.refreshProfiles").disabledReason, undefined);
  ready.run("actor.refreshProfiles");
  assert.equal(refreshed, 1);
});

test("running a command delegates to the matching callback", () => {
  const harness = createHarness({ ...withVideo, activeView: "photoViewer", hasSelectedPhotoAlbum: true, canDeleteCurrentPhoto: true });
  harness.run("view.home");
  harness.run("view.explore.actors");
  harness.run("library.sort.size");
  harness.run("library.pageSize.100");
  harness.run("playback.mode.shuffle");
  harness.run("playback.holdRate.2.5");
  harness.run("player.rate.1.5");
  harness.run("player.seekForward");
  harness.run("player.seekTo", { seconds: 750.6 });
  harness.run("player.seekTo");
  harness.run("player.favorite");
  harness.run("photos.next");
  harness.run("photos.previous");
  harness.run("photos.immersive");
  assert.deepEqual(harness.calls, [
    ["goHome"],
    ["goExploreSection", "actors"],
    ["updatePlaylistSortMode", "size"],
    ["updatePlaylistPageSize", 100],
    ["updatePlaybackMode", "shuffle"],
    ["updateHoldPlaybackRate", 2.5],
    ["setPlaybackRate", 1.5],
    ["seekBy", 15],
    ["seekTo", 750.6],
    ["seekTo", 0],
    ["toggleCurrentFavorite"],
    ["movePhoto", 1],
    ["movePhoto", -1],
    ["setPhotoImmersive", true],
  ]);
});

test("running a disabled command is a no-op and does not call its callback", () => {
  const harness = createHarness();
  harness.run("player.delete");
  harness.run("player.seekTo", { seconds: 100 });
  assert.deepEqual(harness.calls, []);
});

test("every removable media root gets its own command, disabled while scanning", () => {
  const harness = createHarness();
  const rootCommand = harness.commands.find((command) => command.id === "library.remove.root-a");
  assert.ok(rootCommand, "可移除的媒体库应有对应命令（新增用户入口要同时进动作总线）");
  assert.match(rootCommand.title, /待整理/);

  harness.run("library.remove.root-a");
  assert.deepEqual(harness.calls, [["requestRemoveMediaRoot", { id: "root-a", label: "待整理", basename: "待整理", path: "D:/media" }]]);

  // 扫描期间服务端会拒绝（409），命令要提前给出禁用原因。
  const scanning = createHarness({ isLibraryScanning: true });
  const scanningCommand = scanning.commands.find((command) => command.id === "library.remove.root-a");
  assert.equal(scanningCommand.disabledReason, "媒体库正在扫描，请扫描完成后再移除");
  scanning.run("library.remove.root-a");
  assert.deepEqual(scanning.calls, []);
});

test("每条失去界面掌控的投屏会话都有自己的断开命令", () => {
  const harness = createHarness({
    detachedCastSessions: [{ id: "session-a", label: "挂机连播（客厅电视）" }],
  });
  const command = findCommandById(harness.commands, "cast.stop.session-a");
  assert.ok(command, "后台任务里的断开入口必须同时进动作总线");
  assert.match(command.title, /客厅电视/);
  harness.run("cast.stop.session-a");
  assert.deepEqual(harness.calls, [["stopDetachedCast", "session-a"]]);

  // 没有失去掌控的会话时不留一条永远禁用的死条目（条目按会话生成，与会话本身同生命周期）。
  assert.equal(findCommandById(createHarness().commands, "cast.stop.session-a"), null);
});

test("投屏画质增强命令保留入口并按能力守卫", () => {
  const harness = createHarness();
  harness.run("player.cast.enhance.toggle");
  harness.run("player.cast.enhance.anime");
  assert.deepEqual(harness.calls, [
    ["setCastEnhancementMode", "auto"],
    ["setCastEnhancementMode", "anime"],
  ]);

  const unsupported = createHarness({
    castEnhancementDisabledReason: "画质增强不可用：未检测到 NVIDIA 硬件编码器",
  });
  const toggle = findCommandById(unsupported.commands, "player.cast.enhance.toggle");
  assert.match(toggle.disabledReason, /不可用/);
  unsupported.run("player.cast.enhance.toggle");
  assert.deepEqual(unsupported.calls, []);

  const noAnime = createHarness({ castEnhancementProfiles: { anime: false, general: true } });
  assert.equal(findCommandById(noAnime.commands, "player.cast.enhance.anime").disabledReason, "本机不支持该画质增强档位");
});

test("AI intent candidates only include runnable commands", () => {
  const commands = createAppCommands(createHarness(withVideo).context);
  const candidates = createCommandIntentCandidates(commands);
  assert.equal(candidates.length, getRunnableCommands(commands).length);
  assert.ok(candidates.length > 0);
  assert.ok(candidates.every((candidate) => candidate.id && candidate.title && !("run" in candidate)));
  assert.ok(candidates.some((candidate) => candidate.id === "player.seekTo" && candidate.input === "seconds"));
  assert.ok(!createCommandIntentCandidates(createAppCommands(createHarness().context)).some((candidate) => candidate.id === "player.delete"));
});

test("findCommandById returns null for unknown ids", () => {
  const commands = createAppCommands(createHarness(withVideo).context);
  assert.equal(findCommandById(commands, "does.not.exist"), null);
  assert.equal(findCommandById(commands, "view.home").title, "返回首页");
});

test("媒体库清理命令按状态给 disabledReason，且不可用时不会真的执行", () => {
  const idle = createHarness();
  assert.equal(findCommandById(idle.commands, "system.cleanup").disabledReason, undefined);
  assert.equal(findCommandById(idle.commands, "cleanup.rescan").disabledReason, undefined);
  assert.equal(findCommandById(idle.commands, "cleanup.pause").disabledReason, "清理任务没有在运行");
  assert.equal(findCommandById(idle.commands, "cleanup.resume").disabledReason, "清理任务没有暂停");
  assert.equal(findCommandById(idle.commands, "cleanup.cancel").disabledReason, "清理任务没有在运行");
  assert.equal(findCommandById(idle.commands, "cleanup.retryFailed").disabledReason, "没有失败项");
  assert.equal(findCommandById(idle.commands, "cleanup.selectSuggested").disabledReason, "没有低风险项");
  assert.equal(findCommandById(idle.commands, "cleanup.selectPage").disabledReason, "当前列表没有可选的待清理项");

  // 不可用时 run 由注册表统一兜底：被 AI 意图或程序化调用也不会执行
  idle.run("cleanup.pause");
  idle.run("cleanup.selectSuggested");
  idle.run("cleanup.selectPage");
  assert.deepEqual(idle.calls, []);

  const running = createHarness({
    cleanupState: {
      phase: "running",
      isStale: false,
      suggestedCount: 12,
      failedCount: 0,
      pageSelectableCount: 50,
      pagePendingCount: 50,
    },
  });
  assert.equal(findCommandById(running.commands, "cleanup.pause").disabledReason, undefined);
  assert.equal(findCommandById(running.commands, "cleanup.cancel").disabledReason, undefined);
  assert.equal(findCommandById(running.commands, "cleanup.resume").disabledReason, "清理任务没有暂停");
  assert.equal(findCommandById(running.commands, "cleanup.selectSuggested").disabledReason, undefined);
  assert.equal(findCommandById(running.commands, "cleanup.selectPage").disabledReason, undefined);
  running.run("cleanup.pause");
  running.run("cleanup.cancel");
  running.run("cleanup.selectSuggested");
  running.run("cleanup.selectPage");
  assert.deepEqual(running.calls, [["pauseCleanup"], ["cancelCleanup"], ["selectCleanupSuggested"], ["selectCleanupPage"]]);

  const paused = createHarness({
    cleanupState: {
      phase: "paused",
      isStale: false,
      suggestedCount: 0,
      failedCount: 2,
      pageSelectableCount: 50,
      pagePendingCount: 50,
    },
  });
  assert.equal(findCommandById(paused.commands, "cleanup.resume").disabledReason, undefined);
  assert.equal(findCommandById(paused.commands, "cleanup.pause").disabledReason, "清理任务没有在运行");
  assert.equal(findCommandById(paused.commands, "cleanup.retryFailed").disabledReason, undefined);

  // 「全选当前列表」已经全选过（没有新增）时不给点：说清是"都已经在已选里"，不是含糊地灰掉。
  const pageAllSelected = createHarness({
    cleanupState: {
      phase: "idle",
      isStale: false,
      suggestedCount: 0,
      failedCount: 0,
      pageSelectableCount: 50,
      pagePendingCount: 0,
    },
  });
  assert.equal(findCommandById(pageAllSelected.commands, "cleanup.selectPage").disabledReason, "当前列表里的可选文件都已经在已选里");
  pageAllSelected.run("cleanup.selectPage");
  assert.deepEqual(pageAllSelected.calls, []);

  const stale = createHarness({
    cleanupState: {
      phase: "idle",
      isStale: true,
      suggestedCount: 50,
      failedCount: 3,
      pageSelectableCount: 50,
      pagePendingCount: 50,
    },
  });
  assert.match(findCommandById(stale.commands, "cleanup.selectSuggested").disabledReason, /重新扫描/);
  assert.match(findCommandById(stale.commands, "cleanup.selectPage").disabledReason, /重新扫描/);
  assert.equal(findCommandById(stale.commands, "cleanup.retryFailed").disabledReason, undefined);

  const noRoots = createHarness({ hasMediaRoots: false });
  assert.equal(findCommandById(noRoots.commands, "system.cleanup").disabledReason, "还没有可扫描的媒体库");
  assert.equal(findCommandById(noRoots.commands, "cleanup.rescan").disabledReason, "还没有可扫描的媒体库");
  noRoots.run("system.cleanup");
  assert.deepEqual(noRoots.calls, []);

  // 全部 id 唯一、标题可检索
  const ids = idle.commands.filter((command) => command.id.startsWith("cleanup.")).map((command) => command.id);
  assert.deepEqual(ids, [
    "cleanup.rescan", "cleanup.pause", "cleanup.resume", "cleanup.cancel", "cleanup.retryFailed",
    "cleanup.selectPage", "cleanup.selectSuggested", "cleanup.view.folders", "cleanup.view.list",
    "cleanup.navigation.back", "cleanup.navigation.forward", "cleanup.navigation.up",
    "cleanup.selectDirectory", "cleanup.openDirectory",
  ]);
  assert.equal(new Set(ids).size, ids.length);
  for (const id of [...ids, "system.cleanup"]) {
    const command = findCommandById(idle.commands, id);
    assert.ok(command.title.length > 0, `${id} 要有标题`);
    assert.equal(command.group, "系统");
    assert.ok((command.keywords ?? []).length > 0, `${id} 要有检索关键字`);
  }
});
