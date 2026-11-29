/**
 * 看图首页的「书架卡片」：把章节按系列聚起来，顺便算出这张卡要显示的进度。
 *
 * 为什么不在 App.tsx 里现算：首页网格同时要处理分页、封面预取、搜索命中，
 * 系列聚合再把进度/封面口径散进去就会变成四处各写一份「什么算在读」。这里只做纯函数，
 * 服务端与浏览器扫出来的章节都能直接喂进来。
 */

import { comparePhotoChapterTitles, groupPhotoBooksIntoSeries } from "../shared/photoBookModel.mjs";
import type { PhotoAlbum, PhotoAlbumProgress } from "./playerTypes";

export type PhotoSeriesShelfItem = {
  type: "series";
  id: string;
  seriesTitle: string;
  chapters: PhotoAlbum[];
  imageCount: number;
  updatedAt: number;
  coverAlbum: PhotoAlbum;
  readChapterCount: number;
  /** 最近在读的那一话（按 progress.updatedAt 取最新）；全都没读过是 null。 */
  lastReadChapter: PhotoAlbum | null;
  lastReadLabel: string;
  progressPercent: number;
};

export type PhotoAlbumShelfItem = {
  type: "album";
  id: string;
  album: PhotoAlbum;
};

export type PhotoShelfItem = PhotoSeriesShelfItem | PhotoAlbumShelfItem;

function progressPercentOf(album: PhotoAlbum, progress: PhotoAlbumProgress | undefined) {
  if (!progress) return 0;
  return Math.min(100, ((progress.imageIndex + 1) / Math.max(album.imageCount, 1)) * 100);
}

function labelForChapter(album: PhotoAlbum) {
  return album.chapterTitle || album.title || album.relativePath;
}

/**
 * 聚合成书架卡片。
 *
 * 单本（根目录直属的书、没有系列的书）保持一张卡，不会为了「统一」硬塞进一个假系列——
 * 写真集常常就是一本，多一层空系列只会让用户多点一次。
 */
export function buildPhotoShelfItems(
  albums: PhotoAlbum[],
  progress: Record<string, PhotoAlbumProgress | undefined>,
): PhotoShelfItem[] {
  const grouped = groupPhotoBooksIntoSeries(albums) as Array<
    { type: "series"; id: string; seriesTitle: string; chapters: PhotoAlbum[]; imageCount: number; updatedAt: number; coverImageUrl: string }
    | { type: "album"; id: string; album: PhotoAlbum; imageCount: number; updatedAt: number }
  >;

  const items: PhotoShelfItem[] = grouped.map((group) => {
    if (group.type === "album") {
      return { type: "album" as const, id: group.id, album: group.album };
    }
    const chapters = [...group.chapters].sort((a, b) => comparePhotoChapterTitles(labelForChapter(a), labelForChapter(b)));
    let lastReadChapter: PhotoAlbum | null = null;
    let lastReadAt = -1;
    let readChapterCount = 0;
    for (const chapter of chapters) {
      const chapterProgress = progress[chapter.id];
      if (!chapterProgress) continue;
      // 「已读 x/y 话」只算真正翻到末页的那几话：读到一半也算已读就是数字撒谎。
      if (chapterProgress.completed) readChapterCount += 1;
      if (chapterProgress.updatedAt > lastReadAt) {
        lastReadAt = chapterProgress.updatedAt;
        lastReadChapter = chapter;
      }
    }
    const percent = lastReadChapter ? progressPercentOf(lastReadChapter, progress[lastReadChapter.id]) : 0;
    return {
      type: "series" as const,
      id: group.id,
      seriesTitle: group.seriesTitle,
      chapters,
      imageCount: group.imageCount,
      updatedAt: group.updatedAt,
      coverAlbum: chapters[0],
      readChapterCount,
      lastReadChapter,
      lastReadLabel: lastReadChapter
        ? `看到${labelForChapter(lastReadChapter)} · ${Math.round(percent)}%`
        : "",
      progressPercent: percent,
    };
  });

  items.sort((a, b) => {
    const updatedA = a.type === "series" ? a.updatedAt : a.album.updatedAt;
    const updatedB = b.type === "series" ? b.updatedAt : b.album.updatedAt;
    if (updatedB !== updatedA) return updatedB - updatedA;
    const titleA = a.type === "series" ? a.seriesTitle : labelForChapter(a.album);
    const titleB = b.type === "series" ? b.seriesTitle : labelForChapter(b.album);
    return comparePhotoChapterTitles(titleA, titleB);
  });
  return items;
}

/** 首页封面预取用：系列卡取第一章，单本取自己。 */
export function shelfItemCoverAlbums(items: PhotoShelfItem[]): PhotoAlbum[] {
  return items.map((item) => (item.type === "series" ? item.coverAlbum : item.album));
}
