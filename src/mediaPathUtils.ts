import { baseNameWithoutExtension } from "./videoAvidCore.mjs";

export type MediaPathVideo = {
  relativePath: string;
  mediaRootId?: string;
};

// 口径搬到前后端共用的 videoAvidCore.mjs（迅雷下载监测在服务端也要按扩展名去尾巴），
// 这里继续导出同一个函数，避免出现第二份实现。
export { baseNameWithoutExtension };

export function directoryPartsOf(path: string) {
  return path.replace(/\\/g, "/").split("/").filter(Boolean).slice(0, -1);
}

export type MediaRootPathFields = {
  /** browser 源是浏览器给的目录名，local 源才是服务端扫描用的绝对路径。 */
  path?: string;
  localPath?: string;
  source?: "browser" | "local";
};

/**
 * 媒体库根目录在**本机磁盘**上的绝对路径：browser 源在 `localPath` 上，local 源的 `path`
 * 本身就是要给 ffmpeg / 文件管理器用的绝对路径。拿不到时统一返回 `null`。
 *
 * 「打开所在文件夹」的可用性、播放列表里的完整路径都按这一份口径判断：
 * 各写一份就会出现"local 源明明有路径却按 browser 的字段找 `localPath`，按钮永远是灰的"。
 */
export function localRootPathForMediaRoot(root: MediaRootPathFields | null | undefined): string | null {
  if (!root) return null;
  const value = root.source === "browser" ? root.localPath : root.path;
  const trimmed = typeof value === "string" ? value.trim() : "";
  return trimmed || null;
}

export function joinLocalFilePath(rootPath: string | undefined | null, relativePath: string): string | null {
  if (!rootPath) return null;
  const root = rootPath.replace(/[\\/]+$/u, "");
  const relative = relativePath.replace(/^[\\/]+/u, "");
  if (!relative) return root;
  const separator = root.includes("\\") ? "\\" : "/";
  return `${root}${separator}${relative}`;
}

export function fallbackMediaRootLabelForVideo(video: MediaPathVideo) {
  return video.mediaRootId ?? directoryPartsOf(video.relativePath)[0] ?? "临时媒体";
}
