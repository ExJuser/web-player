import type { TagMergeSuggestion } from "./tagUtils";
import type { LocalMediaRoot } from "./mediaRootScanCache";
import type { VideoMetadata, VideoPlayability } from "./playerTypes";

export type AiTagMergeSuggestionResponse = {
  existingTag?: string;
  newTag?: string;
  reason?: string;
};

export type TagMergePrompt = {
  pendingTags: string[];
  suggestion: TagMergeSuggestion;
  markAsActor?: boolean;
};

export type ExistingMediaRootPrompt = {
  directoryName: string;
  mediaRootLabel: string;
  mediaKind?: "video" | "photo";
  resolve: (shouldRescan: boolean) => void;
};

/**
 * 同名目录裁决：目录名相同不代表同一个文件夹（F:\学习资料 vs G:\学习资料）。
 * 浏览器句柄证明不了身份时不能替用户认定“已添加”，只能问。
 */
export type AmbiguousMediaRootResolution = "existing" | "new" | null;

export type AmbiguousMediaRootPrompt = {
  directoryName: string;
  candidates: LocalMediaRoot[];
  resolve: (resolution: AmbiguousMediaRootResolution) => void;
};

export type MediaRootLabelPrompt = {
  directoryName: string;
  mediaKind?: "video" | "photo";
  value: string;
  resolve: (value: string | null) => void;
};

export type MediaRootEditDialog = {
  root: LocalMediaRoot;
  label: string;
  serverPath: string;
  error: string;
  isSaving: boolean;
};

export type AiStreamEvent =
  | { type: "delta"; text: string }
  | { type: "result"; text: string }
  | { type: "message"; text: string }
  | { type: "error"; error: string }
  | { type: "done" };

export type CompatibleMediaResponse = {
  cacheId: string;
  compatibleUrl: string;
  playability: VideoPlayability;
};

export type CompatibleMediaDeleteResponse = {
  deleted: boolean;
  cacheId: string;
};

export type CompatibleMediaStreamEvent =
  | { type: "progress"; percent?: number; processedBytes?: number; message?: string }
  | { type: "done"; result: CompatibleMediaResponse }
  | { type: "error"; error: string };

export type MediaProbeResponse = {
  playability: VideoPlayability;
  metadata?: VideoMetadata;
};

export type PlaybackSourceChoice = "original" | "compatible";
