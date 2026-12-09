// src/videoSidecarCore.mjs 的类型声明。
// "删掉这部影片时哪些附属文件属于它"的口径在 .mjs（服务端磁盘删除与浏览器删除共用），这里只描述公开签名。

export function collectVideoSidecarFileNames(videoName: string, fileNames: string[]): string[];
export function isOnlyVideoInDirectory(videoName: string, fileNames: string[]): boolean;
export function collectVideoSidecarDirectoryNames(
  videoName: string,
  directoryNames: string[],
  fileNames: string[],
): string[];
