/**
 * 看图首页的「书架卡片」：把章节按系列聚起来，顺便算出这张卡要显示的进度。
 *
 * 为什么不在 App.tsx 里现算：首页网格同时要处理分页、封面预取、搜索命中，
 * 系列聚合再把进度/封面口径散进去就会变成四处各写一份「什么算在读」。这里只做纯函数，
 * 服务端与浏览器扫出来的章节都能直接喂进来。
 */

import { comparePhotoChapterTitles, groupPhotoBooksIntoSeries } from "../shared/photoBookModel.mjs";
import type { PhotoAlbum, PhotoAlbumProgress, PhotoAlbumSortDirection, PhotoAlbumSortMode } from "./playerTypes";
import { matchesPhotoAlbumQuery, parsePhotoAlbumQueryTokens } from "./photoAlbumStorage";
import { normalizeTagKey } from "./tagUtils";
import {
  createPhotoShelfStatusCounts,
  countPhotoShelfFacet,
  describePhotoReadState,
  describePhotoSeriesReadState,
  getPhotoReadPercent,
  matchesPhotoShelfStatus,
  type PhotoReadState,
  type PhotoShelfStatus,
  type PhotoShelfStatusCounts,
} from "./photoShelfState";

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
  /** 系列读状态（口径只有 src/photoShelfState.ts 一份）。 */
  readState: PhotoReadState;
};

export type PhotoAlbumShelfItem = {
  type: "album";
  id: string;
  album: PhotoAlbum;
  /** 单本读状态（口径只有 src/photoShelfState.ts 一份）。 */
  readState: PhotoReadState;
};

export type PhotoShelfItem = PhotoSeriesShelfItem | PhotoAlbumShelfItem;

/** 一话/一本的显示名。卡面、菜单、面包屑都用这一份。 */
export function labelForChapter(album: PhotoAlbum) {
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
      return {
        type: "album" as const,
        id: group.id,
        album: group.album,
        readState: describePhotoReadState(progress[group.album.id], group.album.imageCount),
      };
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
    const percent = lastReadChapter
      ? getPhotoReadPercent(progress[lastReadChapter.id], lastReadChapter.imageCount)
      : 0;
    const { state: readState } = describePhotoSeriesReadState(chapters, progress);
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
      readState,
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

export type PhotoResumeItem = {
  album: PhotoAlbum;
  /** 主标题：系列名优先，没有系列就用这一话/这本书的名字。 */
  title: string;
  /** 副标题：有系列时才写章节名，没有系列时为空（避免同一句话显示两遍）。 */
  chapterLabel: string;
  /** 「看到 3 / 20 页」或「已读完」。 */
  progressLabel: string;
  progressPercent: number;
  updatedAt: number;
  isCompleted: boolean;
};

/**
 * 首页「最近在读」条目：只挑真的翻过页的书，按最后阅读时间倒序。
 *
 * 为什么排除 imageIndex === 0 且未完成的记录：那种进度只是「打开过一次、停在第一页」，
 * 把它放进「最近在读」会让首页一直挂着几本没真正开始看的书，点进去也只是回到封面。
 */
export function buildPhotoResumeItems(
  albums: PhotoAlbum[],
  progress: Record<string, PhotoAlbumProgress | undefined>,
  limit = 3,
): PhotoResumeItem[] {
  const items: PhotoResumeItem[] = [];
  for (const album of albums) {
    const albumProgress = progress[album.id];
    if (!albumProgress) continue;
    if (!albumProgress.completed && albumProgress.imageIndex <= 0) continue;
    const title = album.seriesTitle?.trim() || labelForChapter(album);
    const chapterLabel = album.seriesTitle?.trim() ? labelForChapter(album) : "";
    items.push({
      album,
      title,
      chapterLabel,
      progressLabel: albumProgress.completed
        ? "已读完"
        : `看到 ${Math.min(albumProgress.imageIndex + 1, Math.max(album.imageCount, 1))} / ${album.imageCount} 页`,
      progressPercent: getPhotoReadPercent(albumProgress, album.imageCount),
      updatedAt: albumProgress.updatedAt,
      isCompleted: Boolean(albumProgress.completed),
    });
  }
  items.sort((a, b) => b.updatedAt - a.updatedAt);
  return items.slice(0, Math.max(1, limit));
}

/** 一张书架卡背后的原始图集：系列卡是它所有的话，单本卡是它自己。 */
export function shelfItemAlbums(item: PhotoShelfItem): PhotoAlbum[] {
  return item.type === "series" ? item.chapters : [item.album];
}

/** 收藏按图集记：系列里任何一话被收藏，这张系列卡就显示已收藏。 */
export function isPhotoShelfItemFavorite(
  item: PhotoShelfItem,
  favoriteAlbumIds: ReadonlySet<string>,
): boolean {
  return shelfItemAlbums(item).some((album) => favoriteAlbumIds.has(album.id));
}

export type PhotoShelfFacets = {
  status: PhotoShelfStatus;
  rootId: string | null;
  tagKey: string | null;
  /** 已提交的搜索词（回车之后的那个，不是输入框里的草稿）。 */
  query: string;
  albumTags: Record<string, string[] | undefined>;
  favoriteAlbumIds: ReadonlySet<string>;
};

function photoShelfItemMatchesQuery(
  item: PhotoShelfItem,
  queryTokens: readonly string[],
  albumTags: Record<string, string[] | undefined>,
) {
  if (!queryTokens.length) return true;
  if (item.type === "series") {
    // 系列名自己也该能搜到：用户经常只记得系列名，不记得第几话。
    const seriesText = normalizeTagKey(item.seriesTitle);
    if (queryTokens.every((token) => {
      const tokenKey = normalizeTagKey(token);
      return Boolean(tokenKey && seriesText.includes(tokenKey));
    })) {
      return true;
    }
  }
  return shelfItemAlbums(item).some((album) => matchesPhotoAlbumQuery(album, { queryTokens, albumTags }));
}

function photoShelfItemHasTag(
  item: PhotoShelfItem,
  tagFilterKey: string,
  albumTags: Record<string, string[] | undefined>,
) {
  return shelfItemAlbums(item).some((album) =>
    matchesPhotoAlbumQuery(album, { queryTokens: [], tagFilterKey, albumTags }));
}

type PhotoShelfSortFields = {
  updatedAt: number;
  folderModifiedAt: number;
  name: string;
  imageCount: number;
};

function photoShelfItemSortFields(item: PhotoShelfItem): PhotoShelfSortFields {
  const albums = shelfItemAlbums(item);
  return {
    updatedAt: item.type === "series" ? item.updatedAt : item.album.updatedAt,
    folderModifiedAt: albums.reduce((latest, album) => Math.max(latest, album.folderModifiedAt ?? album.updatedAt), 0),
    name: item.type === "series" ? item.seriesTitle : labelForChapter(item.album),
    imageCount: item.type === "series" ? item.imageCount : item.album.imageCount,
  };
}

export function sortPhotoShelfItems(
  items: readonly PhotoShelfItem[],
  sortMode: PhotoAlbumSortMode,
  sortDirection: PhotoAlbumSortDirection,
): PhotoShelfItem[] {
  return [...items].sort((a, b) => {
    const fieldA = photoShelfItemSortFields(a);
    const fieldB = photoShelfItemSortFields(b);
    let comparison: number;
    if (sortMode === "name") {
      comparison = comparePhotoChapterTitles(fieldA.name, fieldB.name);
    } else if (sortMode === "count") {
      comparison = fieldA.imageCount - fieldB.imageCount || comparePhotoChapterTitles(fieldA.name, fieldB.name);
    } else if (sortMode === "folderModified") {
      comparison = fieldA.folderModifiedAt - fieldB.folderModifiedAt || comparePhotoChapterTitles(fieldA.name, fieldB.name);
    } else {
      comparison = fieldA.updatedAt - fieldB.updatedAt || comparePhotoChapterTitles(fieldA.name, fieldB.name);
    }
    return sortDirection === "asc" ? comparison : -comparison;
  });
}

export type PhotoShelfView = {
  /** 过滤并排序之后的卡片，直接喂给分页。 */
  items: PhotoShelfItem[];
  /** 状态分面计数：跑在全量上，「未读 21」说的是库里还有 21 本没读。 */
  statusCounts: PhotoShelfStatusCounts;
  /** 来源分面计数：其余分面已生效，真实还能选到多少。 */
  rootCounts: Map<string, number>;
  /** 标签分面计数：同上。 */
  tagCounts: Map<string, number>;
};

/**
 * 书架的一次完整求值：全量 → 卡 → 计数 → 分面过滤 → 排序。
 *
 * 分面过滤必须在聚合之后做。先按图集过滤再聚合，会把一个系列拆成「剩下的那几话」，
 * 系列卡上的「24 话」当场变成假数字。
 */
export function buildPhotoShelfView(input: {
  albums: PhotoAlbum[];
  progress: Record<string, PhotoAlbumProgress | undefined>;
  facets: PhotoShelfFacets;
  sortMode: PhotoAlbumSortMode;
  sortDirection: PhotoAlbumSortDirection;
}): PhotoShelfView {
  const { facets } = input;
  const allItems = buildPhotoShelfItems(input.albums, input.progress);
  const queryTokens = parsePhotoAlbumQueryTokens(facets.query);
  const tagFilterKey = facets.tagKey?.trim() || null;

  const isFavorite = (item: PhotoShelfItem) => isPhotoShelfItemFavorite(item, facets.favoriteAlbumIds);
  const statusOk = (item: PhotoShelfItem) => matchesPhotoShelfStatus(item.readState, isFavorite(item), facets.status);
  const rootOk = (item: PhotoShelfItem) => !facets.rootId
    || shelfItemAlbums(item).some((album) => album.mediaRootId === facets.rootId);
  const tagOk = (item: PhotoShelfItem) => !tagFilterKey
    || photoShelfItemHasTag(item, tagFilterKey, facets.albumTags);
  const queryOk = (item: PhotoShelfItem) => photoShelfItemMatchesQuery(item, queryTokens, facets.albumTags);

  const statusCounts = createPhotoShelfStatusCounts(
    allItems.map((item) => ({ state: item.readState, isFavorite: isFavorite(item) })),
  );

  const rootCounts = countPhotoShelfFacet(
    allItems.filter((item) => statusOk(item) && tagOk(item) && queryOk(item)),
    (item) => shelfItemAlbums(item).map((album) => album.mediaRootId),
  );
  const tagCounts = countPhotoShelfFacet(
    allItems.filter((item) => statusOk(item) && rootOk(item) && queryOk(item)),
    (item) => {
      const keys = new Set<string>();
      for (const album of shelfItemAlbums(item)) {
        for (const tag of facets.albumTags[album.id] ?? []) {
          const key = normalizeTagKey(tag);
          if (key) keys.add(key);
        }
      }
      return [...keys];
    },
  );

  const items = sortPhotoShelfItems(
    allItems.filter((item) => statusOk(item) && rootOk(item) && tagOk(item) && queryOk(item)),
    input.sortMode,
    input.sortDirection,
  );

  return { items, statusCounts, rootCounts, tagCounts };
}
