// shared/photoBookModel.mjs 的类型声明。
// 书架模型（系列 / 章节 / 页）本体在 .mjs：服务端扫路径与浏览器扫句柄必须用同一套判定。

export type PhotoBookKind = "folder" | "archive";

export type PhotoBookLocation = {
  kind: PhotoBookKind;
  relativePath: string;
  archivePath: string | null;
  seriesId: string | null;
  seriesTitle: string | null;
  chapterTitle: string;
};

export type PhotoShelfChapter = {
  type: "album";
  id: string;
  album: unknown;
  updatedAt: number;
  imageCount: number;
};

export type PhotoShelfSeries = {
  type: "series";
  id: string;
  seriesTitle: string;
  chapters: unknown[];
  imageCount: number;
  updatedAt: number;
  coverImageUrl: string;
  order: number;
};

export type PhotoShelfCard = PhotoShelfSeries | PhotoShelfChapter;

export const PHOTO_ARCHIVE_EXTENSIONS: readonly string[];

export function normalizePhotoRelativePath(relativePath: string | null | undefined): string;
export function isPhotoArchiveName(name: string | null | undefined): boolean;
export function stripPhotoArchiveExtension(name: string | null | undefined): string;
export function isPhotoPageEntryName(name: string | null | undefined): boolean;
export function comparePhotoPageNames(a: string, b: string): number;
export function comparePhotoChapterTitles(a: string | null | undefined, b: string | null | undefined): number;

export function describePhotoBook(input: {
  rootId: string;
  rootLabel?: string | null;
  relativePath: string | null | undefined;
}): PhotoBookLocation;

export function groupPhotoBooksIntoSeries<T extends {
  id: string;
  seriesId?: string | null;
  seriesTitle?: string | null;
  chapterTitle?: string | null;
  title?: string | null;
  coverImageUrl?: string | null;
  imageCount?: number;
  updatedAt?: number;
}>(albums: readonly T[]): Array<PhotoShelfSeries & { chapters: T[] } | PhotoShelfChapter & { album: T }>;

export function comparePhotoShelfCards(a: PhotoShelfCard, b: PhotoShelfCard): number;
