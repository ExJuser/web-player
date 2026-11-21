/**
 * 前后端共用的媒体常量与持久化版本号（审计文档 C-4 / D-B7 / D-B8 / D-B15）。
 *
 * 这些值以前在 `src/` 与 `server/` 各写一份，只靠注释约定同步：改一侧、忘另一侧的编译与
 * 测试都是绿的，只会在运行时静默错配——最典型的是客户端拿自己的版本号去校验服务端返回的
 * `version`，不相等就把整份缓存判废，界面上表现为"缓存永远是空的"，且不给任何提示。
 *
 * 所以它们属于**跨端口径**：只允许在这里定义一次，两侧 import。
 * 纯 JS、不依赖任何框架与 `node:` 内置模块，既能被 Vite 打进前端包，也能被 `server/*.mjs` 直接 import。
 */

/** 库内影片扩展名（`.wmv/.avi/.flv` 也入库：能不能播由 ffprobe 判定，不由扩展名猜）。 */
export const VIDEO_EXTENSIONS = Object.freeze([
  ".mp4", ".webm", ".ogg", ".mov", ".m4v", ".mkv", ".wmv", ".avi", ".flv",
]);

/** 小于这个体积的本地视频不进媒体库（预告片、样片、残留碎片）。 */
export const SMALL_VIDEO_THRESHOLD_BYTES = 50 * 1024 * 1024;

/** 按名忽略的库内视频 basename（去扩展名后比较，小写）。 */
export const IGNORED_VIDEO_BASENAMES = Object.freeze(["theme_video", "trailer"]);

/** 库内字幕（同目录 `-translated` 派生的系统标签也靠它判定）。ASS/SSA 只取文字与时间轴。 */
export const SUBTITLE_EXTENSIONS = Object.freeze([".srt", ".vtt", ".ass", ".ssa"]);

/** 看图媒体库与照片型资源的扩展名。 */
export const PHOTO_EXTENSIONS = Object.freeze([
  ".jpg", ".jpeg", ".png", ".webp", ".gif", ".avif", ".bmp",
]);

/**
 * 是图片，但浏览器解不了，必须由服务端 ffmpeg 转成 PNG 才能预览（目前只有 TIFF）。
 * 这些扩展名不能进 `PHOTO_EXTENSIONS`：放进 `/api/media` 只会得到一张裂图。
 */
export const IMAGE_PREVIEW_EXTENSIONS = Object.freeze([".tif", ".tiff"]);

/** PlayerDataStore（播放进度 / 收藏 / 标签 / 高能片段…）的持久化版本。 */
export const PLAYER_DATA_STORE_VERSION = 6;

/** 看图全局存档（收藏 / 进度 / 封面 / 标签 / 偏好）的持久化版本。 */
export const PHOTO_ALBUM_STORE_VERSION = 1;

/** 看图扫描缓存（相册清单）的版本；客户端按它校验服务端返回的缓存。 */
export const PHOTO_ALBUM_SCAN_CACHE_VERSION = 1;

/** sqlite 库结构版本。改它必须同时给出迁移步骤（审计文档 B-1），不是单纯的数字。 */
export const SCHEMA_VERSION = 12;
