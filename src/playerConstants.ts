import type { PlaybackMode, PlayerPreferences, PlaylistSortMode, ShortcutAction, ShortcutMap } from "./playerTypes";
// 跨端口径的常量本体都在 shared/mediaConstants.mjs（服务端同名常量同源），这里只做前端需要的包装。
import {
  IGNORED_VIDEO_BASENAMES as SHARED_IGNORED_VIDEO_BASENAMES,
  PHOTO_EXTENSIONS as SHARED_PHOTO_EXTENSIONS,
  PLAYER_DATA_STORE_VERSION,
  PHOTO_ALBUM_STORE_VERSION,
  SMALL_VIDEO_THRESHOLD_BYTES,
  SUBTITLE_EXTENSIONS as SHARED_SUBTITLE_EXTENSIONS,
  VIDEO_EXTENSIONS as SHARED_VIDEO_EXTENSIONS,
} from "../shared/mediaConstants.mjs";
import { thumbnailCacheVersions } from "../shared/thumbnailCacheContract.mjs";

export const VIDEO_EXTENSIONS = new Set(SHARED_VIDEO_EXTENSIONS);
export const SUBTITLE_EXTENSIONS = new Set(SHARED_SUBTITLE_EXTENSIONS);
export const PHOTO_EXTENSIONS = new Set(SHARED_PHOTO_EXTENSIONS);
// PlayerDataStore 的持久化版本；服务端 sqliteStorage.mjs 的 playerStoreVersion 与它同源。
export const playerDataStoreVersion = PLAYER_DATA_STORE_VERSION;
// 看图全局存档（收藏 / 进度 / 封面 / 标签 / 偏好）的持久化版本。
export const photoAlbumStoreVersion = PHOTO_ALBUM_STORE_VERSION;
export const MIN_LOCAL_VIDEO_SIZE_BYTES = SMALL_VIDEO_THRESHOLD_BYTES;
export const IGNORED_VIDEO_BASENAMES = new Set(SHARED_IGNORED_VIDEO_BASENAMES);
export const PROGRESS_FILE_NAME = ".local-web-player-progress.json";
export const RECENT_FOLDER_DB_NAME = "local-web-player";
export const RECENT_FOLDER_STORE_NAME = "handles";
export const RECENT_FOLDER_KEY = "recent-folder";
export const PHOTO_ALBUM_FOLDER_KEY = "photo-album-folder";
export const PHOTO_ALBUM_FOLDERS_KEY = "photo-album-folders";
// 影片媒体库的目录句柄（rootId → 句柄）。目录名不是身份：F:\学习资料 与 G:\学习资料
// 都叫“学习资料”，只有句柄 isSameEntry 能证明是不是同一个目录。
export const VIDEO_MEDIA_ROOT_HANDLES_KEY = "video-media-root-handles";
export const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
export const rates = [0.5, 1, 1.25, 1.5, 1.75, 2, 2.5, 3];
export const seekSteps = [5, 10, 15];
/**
 * 长按右方向键（或右键）加速的预设档位，也是设置里「长按右方向」下拉的选项。
 *
 * 上限取 8x，而不是继续往 12x/16x 放：
 * - 音频：Chromium 变速时做保持音高的时间伸缩，4x 以上人声已经接近不可辨识，
 *   8x 基本只剩节奏感；再高只是把失真放大，听感不会更好。
 * - 磁盘：4K 原盘常见码率约 100 Mbps，8x 需要约 100 MB/s 的持续读取，
 *   机械硬盘（尤其 2.5 寸盘或碎片化文件）的余量已经不多；12x 以上很容易读不动、频繁缓冲。
 * - 引擎：Chromium 的 playbackRate 上限是 16x，8x 留了一半余量，不碰边界。
 * 普通倍速仍只到 rates 里的 3x，这里只放宽长按加速。
 */
export const holdRates = [1.5, 2, 2.5, 3, 4, 5, 6, 8];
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
export const thumbnailCacheVersion = thumbnailCacheVersions.standard;
export const playlistThumbnailCacheVersion = thumbnailCacheVersions.playlist;
export const resumeThumbnailCacheVersion = thumbnailCacheVersions.resume;
export const thumbnailWidth = 960;
export const thumbnailHeight = 540;
export const playlistThumbnailWidth = 320;
export const playlistThumbnailHeight = 180;
export const thumbnailCacheTimeout = 3000;
export const thumbnailGenerationTimeout = 12000;
export const thumbnailServerGenerationTimeout = 35000;
export const thumbnailEncodeTimeout = 3000;
export const thumbnailLookupConcurrency = 8;
export const thumbnailGenerationConcurrency = 2;
export const thumbnailQueryBatchSize = 50;
export const thumbnailQueryPollDelay = 1000;
export const thumbnailCommitBatchSize = 2;
export const playlistScrollFrameDelay = 16;
export const playlistThumbnailScrollIdleDelay = 140;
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
