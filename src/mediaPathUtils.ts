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
