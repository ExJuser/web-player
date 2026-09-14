// src/libraryCleanupCore.mjs 的类型声明。
// 分类口径的单一事实来源在 .mjs（前后端共用），这里只描述它的公开签名。

export type CleanupSelectionRisk = "low" | "medium" | "blocked";

export type OutOfLibraryCategory = {
  id: string;
  label: string;
  note: string;
  riskNote: string;
  selectionRisk: CleanupSelectionRisk;
  defaultSuggested: boolean;
};

export const CLEANUP_SMALL_VIDEO_THRESHOLD_BYTES: number;
export const CLEANUP_VIDEO_EXTENSIONS: readonly string[];
export const CLEANUP_OTHER_VIDEO_EXTENSIONS: readonly string[];
export const CLEANUP_ARCHIVE_EXTENSIONS: readonly string[];
export const CLEANUP_TEMP_DOWNLOAD_EXTENSIONS: readonly string[];
export const CLEANUP_GENERIC_TEMP_EXTENSIONS: readonly string[];
export const CLEANUP_OTHER_SUBTITLE_EXTENSIONS: readonly string[];
export const CLEANUP_SUBTITLE_EXTENSIONS: readonly string[];
export const CLEANUP_AUDIO_EXTENSIONS: readonly string[];
export const CLEANUP_FONT_EXTENSIONS: readonly string[];
export const CLEANUP_IMAGE_EXTENSIONS: readonly string[];
export const CLEANUP_SERVER_TRANSCODE_IMAGE_EXTENSIONS: readonly string[];
export const CLEANUP_DISC_MISC_EXTENSIONS: readonly string[];
export const CLEANUP_IGNORED_VIDEO_BASENAMES: readonly string[];
export const CLEANUP_MATERIAL_DIRECTORY_NAMES: readonly string[];
export const CLEANUP_EXTRAS_DIRECTORY_NAMES: readonly string[];
export const OUT_OF_LIBRARY_CATEGORIES: readonly OutOfLibraryCategory[];

export function isOutOfLibraryCategoryId(value: unknown): boolean;
export function getOutOfLibraryCategory(id: unknown): OutOfLibraryCategory;
export function normalizeCleanupRelativePath(value: unknown): string;
export function isMetadataMaterialName(name: unknown): boolean;
export function isLibraryEligibleVideo(name: unknown, size: unknown): boolean;
export function isProtectedLibraryFile(input: {
  name?: string;
  relativePath?: string;
  size?: number;
}): { protected: true; reason: string; label: string } | null;
export function classifyOutOfLibraryEntry(input: {
  name?: string;
  relativePath?: string;
  size?: number;
}): { category: string; selectionRisk: CleanupSelectionRisk };
/** `image` = 浏览器直接显示；`image-transcode` = 服务端先转成 PNG（TIFF）。 */
export type CleanupPreviewKind = "video" | "image" | "image-transcode";

export function canPreviewCleanupEntry(input: { name?: string }): boolean;
export function getCleanupPreviewKind(input: { name?: string }): CleanupPreviewKind | null;
export function summarizeOutOfLibraryEntries(entries: Array<{
  category?: string;
  selectionRisk?: string;
  size?: number;
}>): {
  count: number;
  bytes: number;
  suggestedCount: number;
  suggestedBytes: number;
  byCategory: Map<string, { count: number; bytes: number; suggestedCount: number; suggestedBytes: number }>;
};
