// 「库外文件清理」的分类与保护判定单一事实来源。
//
// 这个模块必须同时被服务端（server/mediaRoots.mjs、server/libraryCleanup.mjs）和
// 客户端（src/libraryCleanup.ts、src/LibraryCleanup*.tsx）使用，所以是纯 JS 且不依赖
// node: 内置模块以外的东西——不对，它连 node:path 都不用，路径一律按 "/" 归一化。
//
// ⚠️ 常量在三处各有副本，改动必须同步：
//   1. src/playerConstants.ts     （MIN_LOCAL_VIDEO_SIZE_BYTES / IGNORED_VIDEO_BASENAMES）
//   2. server/mediaRoots.mjs      （videoExtensions / smallVideoFileThresholdBytes / ignoredVideoBasenames）
//   3. 本模块                     （CLEANUP_* 常量）
// tests/library-cleanup-classify.test.mjs 里有一条「两端口径一致」的用例守着这件事。

export const CLEANUP_SMALL_VIDEO_THRESHOLD_BYTES = 50 * 1024 * 1024;

/** 与 server/mediaRoots.mjs 的 videoExtensions 同集合（库内影片）。 */
export const CLEANUP_VIDEO_EXTENSIONS = Object.freeze([
  ".mp4", ".webm", ".ogg", ".mov", ".m4v", ".mkv", ".wmv", ".avi", ".flv",
]);

/** 是视频，但不在白名单里：库看不见，浏览器入口也不认。 */
export const CLEANUP_OTHER_VIDEO_EXTENSIONS = Object.freeze([
  ".rm", ".rmvb", ".ts", ".m2ts", ".mts", ".mpg", ".mpeg", ".vob", ".iso", ".f4v", ".3gp", ".asf", ".divx", ".ogv", ".m2v",
]);

export const CLEANUP_ARCHIVE_EXTENSIONS = Object.freeze([
  ".rar", ".zip", ".7z", ".tar", ".gz", ".bz2", ".xz", ".tgz",
]);

/** 下载器特有的临时文件后缀：这几个才能断言「属于某个下载任务」。 */
export const CLEANUP_TEMP_DOWNLOAD_EXTENSIONS = Object.freeze([
  ".xltd", ".!qb", ".crdownload", ".downloading", ".aria2",
]);

/** 通用临时/备份后缀：不指向任何下载任务，只作为「其他」列出。 */
export const CLEANUP_GENERIC_TEMP_EXTENSIONS = Object.freeze([
  ".tmp", ".bak", ".old", ".part",
]);

/** 库不支持、但对用户有真实价值的字幕：删了对应剧集就没字幕了。 */
export const CLEANUP_OTHER_SUBTITLE_EXTENSIONS = Object.freeze([
  ".ass", ".ssa", ".sub", ".idx", ".sup", ".smi",
]);

/** 库内字幕（受保护）。 */
export const CLEANUP_SUBTITLE_EXTENSIONS = Object.freeze([".srt", ".vtt"]);

export const CLEANUP_AUDIO_EXTENSIONS = Object.freeze([
  ".mp3", ".flac", ".aac", ".wav", ".m4a", ".ape", ".ogg", ".opus", ".wma",
]);

export const CLEANUP_FONT_EXTENSIONS = Object.freeze([
  ".ttf", ".otf", ".ttc", ".woff", ".woff2", ".fon",
]);

export const CLEANUP_IMAGE_EXTENSIONS = Object.freeze([
  ".jpg", ".jpeg", ".png", ".webp", ".gif", ".avif", ".bmp", ".tif", ".tiff",
]);

/**
 * 是图片，但浏览器解不了，必须由服务端 ffmpeg 转成 PNG 才能预览（目前只有 TIFF）。
 * 这些扩展名既不能进 `/api/media` 的 photoExtensions，也不能靠 `<img>` 直接显示。
 */
export const CLEANUP_SERVER_TRANSCODE_IMAGE_EXTENSIONS = Object.freeze([".tif", ".tiff"]);

/** 光盘/种子附属物。 */
export const CLEANUP_DISC_MISC_EXTENSIONS = Object.freeze([
  ".torrent", ".cue", ".mds", ".mdf", ".sfv",
]);

/** 被按名忽略的库内视频 basename，与 server/mediaRoots.mjs 的 ignoredVideoBasenames 一致。 */
export const CLEANUP_IGNORED_VIDEO_BASENAMES = Object.freeze(["theme_video", "trailer"]);

/** 明确属于「影片素材」的目录名（小写）。 */
export const CLEANUP_MATERIAL_DIRECTORY_NAMES = Object.freeze([
  "behind the scenes", "backdrops", "extrafanart",
]);

/** 明确属于「影片周边」的目录名（小写）。 */
export const CLEANUP_EXTRAS_DIRECTORY_NAMES = Object.freeze([
  "menu", "pv", "sp", "特典", "ncop", "nced", "extras", "bonus",
]);

const videoExtensionSet = new Set(CLEANUP_VIDEO_EXTENSIONS);
// 与 /api/media 的 photoExtensions 保持一致：这几个浏览器能直接显示，走 <img src="/api/media/...">。
const previewImageExtensionSet = new Set([".jpg", ".jpeg", ".png", ".webp", ".gif", ".avif", ".bmp"]);
// 浏览器解不了、要服务端转码的图片（TIFF）：走 /api/media/image-preview。
const serverTranscodeImageExtensionSet = new Set(CLEANUP_SERVER_TRANSCODE_IMAGE_EXTENSIONS);
const otherVideoExtensionSet = new Set(CLEANUP_OTHER_VIDEO_EXTENSIONS);
const archiveExtensionSet = new Set(CLEANUP_ARCHIVE_EXTENSIONS);
const tempDownloadExtensionSet = new Set(CLEANUP_TEMP_DOWNLOAD_EXTENSIONS);
const genericTempExtensionSet = new Set(CLEANUP_GENERIC_TEMP_EXTENSIONS);
const otherSubtitleExtensionSet = new Set(CLEANUP_OTHER_SUBTITLE_EXTENSIONS);
const subtitleExtensionSet = new Set(CLEANUP_SUBTITLE_EXTENSIONS);
const audioExtensionSet = new Set(CLEANUP_AUDIO_EXTENSIONS);
const fontExtensionSet = new Set(CLEANUP_FONT_EXTENSIONS);
const imageExtensionSet = new Set(CLEANUP_IMAGE_EXTENSIONS);
const discMiscExtensionSet = new Set(CLEANUP_DISC_MISC_EXTENSIONS);
const materialDirectoryNameSet = new Set(CLEANUP_MATERIAL_DIRECTORY_NAMES);
const extrasDirectoryNameSet = new Set(CLEANUP_EXTRAS_DIRECTORY_NAMES);

/**
 * 类别定义：展示名、风险文案、选择策略。
 * selectionRisk 是**类别基线**，`metadata-material` 还要看路径是否落在明确素材目录里（见 classify）。
 */
export const OUT_OF_LIBRARY_CATEGORIES = Object.freeze([
  {
    id: "metadata-material",
    label: "影片素材",
    note: "预告、花絮、主题视频、背景图等 Kodi/Emby 风格素材。应用当前不使用这些素材；仍可能是用户希望保留的预告或花絮。",
    riskNote: "应用当前不使用这些素材；仍可能是用户希望保留的预告或花絮",
    selectionRisk: "medium",
    defaultSuggested: false,
  },
  {
    id: "ephemeral-download",
    label: "下载 / 临时残留",
    note: "下载器未完成任务的临时文件。下载完成后这些临时文件会自动消失，不需要清理。",
    riskNote: "属于下载器未完成的任务，下载完成后会自动消失",
    selectionRisk: "blocked",
    defaultSuggested: false,
  },
  {
    id: "small-unknown",
    label: "未知小视频",
    note: "白名单格式但小于 50 MiB，且不在素材目录里。可能是真短片，建议先试看。",
    riskNote: "可能是真短片，建议先试看",
    selectionRisk: "medium",
    defaultSuggested: false,
  },
  {
    id: "anime-extras",
    label: "影片周边",
    note: "BD 菜单、特典、预告、NCOP/NCED 等。多为 BD 特典/菜单/预告，删了不可恢复。",
    riskNote: "多为 BD 特典/菜单/预告，删了不可恢复",
    selectionRisk: "medium",
    defaultSuggested: false,
  },
  {
    id: "unsupported-video",
    label: "其他视频后缀",
    note: "视频文件，但格式不在媒体库白名单里。媒体库看不见这些文件；删除前确认已另存。",
    riskNote: "媒体库看不见这些文件；删除前确认已另存",
    selectionRisk: "medium",
    defaultSuggested: false,
  },
  {
    id: "archive",
    label: "压缩包",
    note: "压缩包。可能是 BD 原盘/字体包，删除前确认内容。",
    riskNote: "可能是 BD 原盘/字体包，删除前确认内容",
    selectionRisk: "medium",
    defaultSuggested: false,
  },
  {
    id: "subtitle-unsupported",
    label: "其他字幕",
    note: "库不支持的外挂字幕格式。这是外挂字幕，删了对应剧集就没有字幕。",
    riskNote: "这是外挂字幕，删了对应剧集就没有字幕",
    selectionRisk: "medium",
    defaultSuggested: false,
  },
  {
    id: "audio",
    label: "音频",
    note: "音频文件（OST、广播剧等）。与播放无直接关系，删除前确认。",
    riskNote: "与播放无直接关系，删除前确认",
    selectionRisk: "medium",
    defaultSuggested: false,
  },
  {
    id: "font",
    label: "字体",
    note: "字体文件，通常是字幕组附带。与播放无直接关系，删除前确认。",
    riskNote: "与播放无直接关系，删除前确认",
    selectionRisk: "medium",
    defaultSuggested: false,
  },
  {
    id: "image-extra",
    label: "其他图片",
    note: "剧照、封面原图等非 -poster/-fanart/-thumb 命名的图片。与播放无直接关系，删除前确认。",
    riskNote: "与播放无直接关系，删除前确认",
    selectionRisk: "medium",
    defaultSuggested: false,
  },
  {
    id: "disc-misc",
    label: "光盘附属",
    note: "种子、cue、光盘镜像描述等附属文件。与播放无直接关系，删除前确认。",
    riskNote: "与播放无直接关系，删除前确认",
    selectionRisk: "medium",
    defaultSuggested: false,
  },
  {
    id: "other",
    label: "其他",
    note: "未归类的库外文件（含通用 .tmp/.bak/.old）。与播放无直接关系，删除前确认。",
    riskNote: "与播放无直接关系，删除前确认",
    selectionRisk: "medium",
    defaultSuggested: false,
  },
]);

const categoryById = new Map(OUT_OF_LIBRARY_CATEGORIES.map((category) => [category.id, category]));
const categoryIdSet = new Set(categoryById.keys());

export function isOutOfLibraryCategoryId(value) {
  return categoryIdSet.has(value);
}

export function getOutOfLibraryCategory(id) {
  return categoryById.get(id) ?? categoryById.get("other");
}

/** 相对路径按 "/" 归一化：Windows 分隔符、前导 "./"、首尾多余斜杠都吃掉。 */
export function normalizeCleanupRelativePath(value) {
  return String(value ?? "")
    .replace(/\\/g, "/")
    .split("/")
    .filter((segment) => segment && segment !== ".")
    .join("/");
}

function extensionOf(value) {
  const normalized = normalizeCleanupRelativePath(value).toLowerCase();
  const slashIndex = normalized.lastIndexOf("/");
  const dotIndex = normalized.lastIndexOf(".");
  return dotIndex > slashIndex ? normalized.slice(dotIndex) : "";
}

function basenameOf(value) {
  const normalized = normalizeCleanupRelativePath(value);
  const slashIndex = normalized.lastIndexOf("/");
  return slashIndex === -1 ? normalized : normalized.slice(slashIndex + 1);
}

function basenameWithoutExtension(value) {
  const name = basenameOf(value);
  const extension = extensionOf(name);
  return extension ? name.slice(0, -extension.length) : name;
}

function directorySegments(relativePath) {
  const normalized = normalizeCleanupRelativePath(relativePath);
  const segments = normalized.split("/");
  segments.pop();
  return segments.map((segment) => segment.toLowerCase());
}

/**
 * basename 是否命中影片素材名：fanart / fanart1 / trailer / trailer2 / theme / theme_video。
 * 注意 theme_video 与 theme\d* 都要命中，但 `theme_video_pack.zip` 这种带尾巴的不算。
 */
export function isMetadataMaterialName(name) {
  const baseName = basenameWithoutExtension(name);
  return /^(?:fanart|trailer|theme)(?:\d+|_video)?$/u.test(baseName);
}

function isMaterialDirectory(relativePath) {
  return directorySegments(relativePath).some((segment) => materialDirectoryNameSet.has(segment));
}

function isExtrasDirectory(relativePath) {
  return directorySegments(relativePath).some((segment) => extrasDirectoryNameSet.has(segment));
}

/** 周边命名：ncop / nced / pv / menu / sample / preview / sp01 / oad / 特典。 */
function isAnimeExtrasName(name) {
  const baseName = basenameWithoutExtension(name).toLowerCase();
  return /^(?:ncop|nced|pv|menu|sample|preview|sp|oad|特典)\d*$/u.test(baseName)
    || /(?:^|[_.\-\s])(?:ncop|nced|oad|特典|sample|preview)\d*(?:$|[_.\-\s])/u.test(baseName);
}

/**
 * 库内影片判定：白名单视频扩展名，且不是小文件、不是被按名忽略的 trailer/theme_video。
 * 这正是 server/mediaRoots.mjs 的 isVideoFileEligibleForLibrary() 的语义。
 */
export function isLibraryEligibleVideo(name, size) {
  if (!videoExtensionSet.has(extensionOf(name))) return false;
  const numericSize = Number(size);
  if (!Number.isFinite(numericSize)) return false;
  if (numericSize < CLEANUP_SMALL_VIDEO_THRESHOLD_BYTES) return false;
  return !CLEANUP_IGNORED_VIDEO_BASENAMES.includes(basenameWithoutExtension(name).toLowerCase());
}

/**
 * 受保护文件：永不进清单，也永不可删除。
 * @returns {{ protected: true, reason: string, label: string } | null}
 */
export function isProtectedLibraryFile({ name, relativePath, size } = {}) {
  const fileName = basenameOf(name || relativePath || "");
  const extension = extensionOf(fileName);
  const baseName = basenameWithoutExtension(fileName).toLowerCase();

  if (imageExtensionSet.has(extension) && /-(?:poster|fanart|thumb)$/u.test(baseName)) {
    return { protected: true, reason: "artwork", label: "媒体库封面/背景图" };
  }
  if (extension === ".nfo") {
    // .nfo-md5 之类走 discard-misc，不是元数据来源。
    if (!/\.md5$/u.test(fileName.toLowerCase())) {
      return { protected: true, reason: "metadata", label: "影片元数据（演员名等来源）" };
    }
  }
  if (subtitleExtensionSet.has(extension)) {
    return { protected: true, reason: "subtitle", label: "媒体库字幕" };
  }
  if (isLibraryEligibleVideo(fileName, size)) {
    return { protected: true, reason: "library-video", label: "媒体库影片" };
  }
  return null;
}

/**
 * 分类一条库外文件。调用方必须先确认它不受保护。
 * @returns {{ category: string, selectionRisk: "low" | "medium" | "blocked" }}
 */
export function classifyOutOfLibraryEntry({ name, relativePath, size } = {}) {
  const fileName = basenameOf(name || relativePath || "");
  const extension = extensionOf(fileName);

  // 1. 下载器临时残留：唯一能断言「属于某个下载任务」的类别，优先级最高。
  if (tempDownloadExtensionSet.has(extension)) {
    return { category: "ephemeral-download", selectionRisk: "blocked" };
  }

  // 2. 影片素材：位于明确素材目录时是低风险建议项，仅按名命中只列出。
  const materialDirectory = isMaterialDirectory(relativePath || fileName);
  if (isMetadataMaterialName(fileName) || materialDirectory) {
    return { category: "metadata-material", selectionRisk: materialDirectory ? "low" : "medium" };
  }

  // 3. 影片周边：命名或目录都算。
  if (isAnimeExtrasName(fileName) || isExtrasDirectory(relativePath || fileName)) {
    return { category: "anime-extras", selectionRisk: "medium" };
  }

  // 4. 白名单格式的小视频（大文件已经在保护判定里被挡掉）。
  if (videoExtensionSet.has(extension)) {
    return { category: "small-unknown", selectionRisk: "medium" };
  }
  if (otherVideoExtensionSet.has(extension)) {
    return { category: "unsupported-video", selectionRisk: "medium" };
  }
  if (archiveExtensionSet.has(extension)) {
    return { category: "archive", selectionRisk: "medium" };
  }
  if (otherSubtitleExtensionSet.has(extension)) {
    return { category: "subtitle-unsupported", selectionRisk: "medium" };
  }
  if (audioExtensionSet.has(extension)) {
    return { category: "audio", selectionRisk: "medium" };
  }
  if (fontExtensionSet.has(extension)) {
    return { category: "font", selectionRisk: "medium" };
  }
  if (imageExtensionSet.has(extension)) {
    return { category: "image-extra", selectionRisk: "medium" };
  }
  if (discMiscExtensionSet.has(extension)) {
    return { category: "disc-misc", selectionRisk: "medium" };
  }
  if (genericTempExtensionSet.has(extension)) {
    return { category: "other", selectionRisk: "medium" };
  }
  return { category: "other", selectionRisk: "medium" };
}

/**
 * 就地预览：视频与浏览器可显示的常见图片复用既有 /api/media 入口；
 * TIFF 这类浏览器解不了的图片走服务端转码入口（见 server/imagePreviewService.mjs）。
 */
export function canPreviewCleanupEntry({ name } = {}) {
  return getCleanupPreviewKind({ name }) !== null;
}

/**
 * @returns {"video" | "image" | "image-transcode" | null}
 *   `image` = 浏览器直接显示；`image-transcode` = 服务端先转成 PNG。
 */
export function getCleanupPreviewKind({ name } = {}) {
  const extension = extensionOf(basenameOf(name || ""));
  if (videoExtensionSet.has(extension)) return "video";
  if (previewImageExtensionSet.has(extension)) return "image";
  if (serverTranscodeImageExtensionSet.has(extension)) return "image-transcode";
  return null;
}

/**
 * 汇总一组库外条目（每个条目形如 { category, selectionRisk, size }）。
 * `suggested` 只统计 selectionRisk === "low" 的静态低风险项（即位于明确素材目录里的素材文件）；
 * 动态禁用（进行中下载、下载监控不可读）由服务端在查询后减掉，见 server/libraryCleanup.mjs。
 */
export function summarizeOutOfLibraryEntries(entries) {
  const byCategory = new Map();
  let count = 0;
  let bytes = 0;
  let suggestedCount = 0;
  let suggestedBytes = 0;
  for (const entry of Array.isArray(entries) ? entries : []) {
    const category = isOutOfLibraryCategoryId(entry?.category) ? entry.category : "other";
    const size = Number(entry?.size) || 0;
    const bucket = byCategory.get(category) ?? { count: 0, bytes: 0, suggestedCount: 0, suggestedBytes: 0 };
    bucket.count += 1;
    bucket.bytes += size;
    if (entry?.selectionRisk === "low") {
      bucket.suggestedCount += 1;
      bucket.suggestedBytes += size;
    }
    byCategory.set(category, bucket);
    count += 1;
    bytes += size;
    if (entry?.selectionRisk === "low") {
      suggestedCount += 1;
      suggestedBytes += size;
    }
  }
  return { count, bytes, suggestedCount, suggestedBytes, byCategory };
}
