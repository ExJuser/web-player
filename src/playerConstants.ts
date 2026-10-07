import type { DanmakuPreferences, PlaybackMode, PlayerPreferences, PlaylistSortMode, ShortcutAction, ShortcutMap } from "./playerTypes";
import {
  CLEANUP_IGNORED_VIDEO_BASENAMES,
  CLEANUP_SMALL_VIDEO_THRESHOLD_BYTES,
  CLEANUP_VIDEO_EXTENSIONS,
} from "./libraryCleanupCore.mjs";

export const VIDEO_EXTENSIONS = new Set(CLEANUP_VIDEO_EXTENSIONS);
export const SUBTITLE_EXTENSIONS = new Set([".srt", ".vtt"]);
export const PHOTO_EXTENSIONS = new Set([".jpg", ".jpeg", ".png", ".webp", ".gif", ".avif", ".bmp"]);
// PlayerDataStore 的持久化版本；服务端 sqliteStorage.mjs 的 playerStoreVersion 必须与其保持一致。
export const playerDataStoreVersion = 6;
export const MIN_LOCAL_VIDEO_SIZE_BYTES = CLEANUP_SMALL_VIDEO_THRESHOLD_BYTES;
export const IGNORED_VIDEO_BASENAMES = new Set(CLEANUP_IGNORED_VIDEO_BASENAMES);
export const PROGRESS_FILE_NAME = ".local-web-player-progress.json";
export const RECENT_FOLDER_DB_NAME = "local-web-player";
export const RECENT_FOLDER_STORE_NAME = "handles";
export const RECENT_FOLDER_KEY = "recent-folder";
export const PHOTO_ALBUM_FOLDER_KEY = "photo-album-folder";
export const PHOTO_ALBUM_FOLDERS_KEY = "photo-album-folders";
export const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
export const rates = [0.5, 1, 1.25, 1.5, 1.75, 2, 2.5, 3];
export const seekSteps = [5, 10, 15];
export const holdRates = [1.5, 2, 2.5, 3, 4];
export function createPlaybackRateOptions(effectivePlaybackRate: number) {
  if (rates.includes(effectivePlaybackRate)) return rates;
  return [...rates, effectivePlaybackRate].sort((a, b) => a - b);
}

export function createRateSelectOptions(values: number[]) {
  return values.map((rate) => ({ value: rate, label: `${rate}x` }));
}

export function createSeekStepSelectOptions(values = seekSteps) {
  return values.map((step) => ({ value: step, label: `${step}s` }));
}

export const playbackModeOptions: Array<{ value: PlaybackMode; label: string }> = [
  { value: "sequential", label: "顺序播放" },
  { value: "single-loop", label: "单集循环" },
  { value: "list-loop", label: "列表循环" },
  { value: "shuffle", label: "随机播放" },
  { value: "favorites-only", label: "只播收藏" },
];
export const playlistSortOptions: Array<{ value: PlaylistSortMode; label: string }> = [
  { value: "size", label: "大小" },
  { value: "name", label: "文件名" },
  { value: "actor", label: "演员名称" },
  { value: "rating", label: "评分" },
  { value: "modified", label: "修改时间" },
  { value: "releaseDate", label: "发行日期" },
  { value: "playedDuration", label: "播放时长" },
  { value: "playIntensity", label: "播放强度" },
  { value: "playCount", label: "播放次数" },
  { value: "emissionCount", label: "发射次数" },
];
export const playlistPageSizeOptions = [15, 30, 50, 100] as const;
export const volumeStep = 0.05;
export const controlsAutoHideDelay = 2500;
export const autoNextPromptSeconds = 5;
export const rightKeyHoldDelay = 350;
export const doubleClickFeedbackDelay = 650;
export const mediaScanBatchSize = 150;
export const mediaScanBatchDelay = 500;
export const playlistActiveThumbnailRadius = 5;
export const thumbnailCacheVersion = "v4";
export const playlistThumbnailCacheVersion = "v3-list1";
export const resumeThumbnailCacheVersion = "resume1";
export const thumbnailWidth = 960;
export const thumbnailHeight = 540;
export const playlistThumbnailWidth = 240;
export const playlistThumbnailHeight = 135;
export const thumbnailCacheTimeout = 3000;
export const thumbnailGenerationTimeout = 12000;
export const thumbnailServerGenerationTimeout = 35000;
export const thumbnailEncodeTimeout = 3000;
export const thumbnailLookupConcurrency = 8;
export const thumbnailGenerationConcurrency = 2;
export const thumbnailCommitBatchSize = 2;
export const playlistScrollFrameDelay = 16;
export const playlistThumbnailScrollIdleDelay = 140;
export const danmakuSpeedMin = 16;
export const danmakuSpeedMax = 32;
export const danmakuSpeedStep = 4;
export const defaultShortcuts: ShortcutMap = {
  togglePlay: "Space",
  seekBackward: "ArrowLeft",
  seekForward: "ArrowRight",
  holdSpeed: "ArrowRight",
  volumeUp: "ArrowUp",
  volumeDown: "ArrowDown",
  toggleMute: "KeyM",
  toggleFullscreen: "KeyF",
  toggleFavorite: "KeyS",
  playPrevious: "KeyB",
  playNext: "KeyN",
  togglePrivacy: "KeyP",
  toggleCinema: "KeyT",
  toggleShortcuts: "Slash",
};
export const defaultPlayerPreferences: PlayerPreferences = {
  playlistSortMode: "name",
  isPlaylistSortReversed: false,
  playlistPageSize: 50,
  playbackMode: "sequential",
  seekStep: 15,
  holdPlaybackRate: 4,
  shortcuts: defaultShortcuts,
  homeMediaMode: "anime",
  isSeriesMode: false,
  selectedSeriesKey: "all",
  isCinemaMode: false,
  startFromHighEnergy: false,
  subtitleStyle: {
    fontSize: 16,
    fontFamily: "sans-serif",
    fontWeight: 600,
  },
  recentVideoTags: [],
  hiddenVideoTags: [],
};

export const defaultPlayerSettings = {
  volume: 0.85,
  muted: false,
  skipFolderAccessPrompt: false,
};

export const defaultDanmakuPreferences: DanmakuPreferences = {
  enabled: true,
  opacity: 1,
  speed: 24,
  density: 0.7,
  displayArea: 0.55,
  fontSize: 20,
  showSimplified: true,
};

export const shortcutGroups: Array<{ title: string; items: Array<{ action: ShortcutAction; label: string }> }> = [
  {
    title: "播放",
    items: [
      { action: "togglePlay", label: "播放 / 暂停" },
      { action: "seekBackward", label: "快退" },
      { action: "seekForward", label: "快进" },
      { action: "holdSpeed", label: "按住临时倍速" },
      { action: "playPrevious", label: "上一集" },
      { action: "playNext", label: "下一集" },
    ],
  },
  {
    title: "播放状态",
    items: [
      { action: "toggleFullscreen", label: "进入 / 退出全屏" },
      { action: "toggleFavorite", label: "收藏 / 取消收藏" },
      { action: "toggleMute", label: "静音 / 取消静音" },
    ],
  },
  {
    title: "音量与界面",
    items: [
      { action: "volumeUp", label: "调高音量" },
      { action: "volumeDown", label: "调低音量" },
      { action: "togglePrivacy", label: "隐私模式 / 快速清屏" },
      { action: "toggleCinema", label: "影院模式" },
      { action: "toggleShortcuts", label: "打开快捷键设置" },
    ],
  },
];
