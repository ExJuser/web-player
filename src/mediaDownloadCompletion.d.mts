// src/mediaDownloadCompletion.mjs 的类型声明。
import type { MediaDownloadItem } from "./mediaDownloadTypes";
import type { VideoItem } from "./playerTypes";

export function selectRemovedDownloadItems(
  previousItems: readonly MediaDownloadItem[],
  nextItems: readonly MediaDownloadItem[],
): MediaDownloadItem[];

export function resolveDownloadCompletionVideos(options?: {
  removedItems?: readonly MediaDownloadItem[];
  previousVideos?: readonly VideoItem[];
  nextVideos?: readonly VideoItem[];
}): VideoItem[];
