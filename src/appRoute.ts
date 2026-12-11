import type { ActiveView, PhotoAlbumSortDirection, PhotoAlbumSortMode } from "./playerTypes";
import { parsePhotoAlbumSortDirection, parsePhotoAlbumSortMode } from "./photoAlbumStorage";
import { parsePhotoShelfStatus, type PhotoShelfStatus } from "./photoShelfState";

export type ExploreSection = "overview" | "actors";
export type PhotoViewerReturnTarget = "photos";

/**
 * 书架这一层的位置。
 *
 * 为什么筛选 / 排序 / 搜索词也要进 URL：刷新、分享、浏览器后退都得停在原处。
 * 参数顺序固定（status, root, tag, sort, dir, q, page, series），方便人工比对与 diff。
 */
export type PhotosRoute = {
  kind: "photos";
  status: PhotoShelfStatus;
  /** 来源库 id；null = 全部库。 */
  rootId: string | null;
  /** 归一化之后的标签 key；null = 不筛标签。 */
  tagKey: string | null;
  sortMode: PhotoAlbumSortMode;
  sortDirection: PhotoAlbumSortDirection;
  /** 已提交的搜索词（不是输入框里的草稿）。 */
  query: string;
  page: number;
  /** 进到哪一部系列；null = 书架根层。 */
  seriesId: string | null;
};

export const defaultPhotosRoute: PhotosRoute = {
  kind: "photos",
  status: "all",
  rootId: null,
  tagKey: null,
  sortMode: "updated",
  sortDirection: "desc",
  query: "",
  page: 1,
  seriesId: null,
};

/** 带默认值的构造函数：调用点只写要改的那一项。 */
export function createPhotosRoute(patch: Partial<Omit<PhotosRoute, "kind">> = {}): PhotosRoute {
  return { ...defaultPhotosRoute, ...patch, kind: "photos" };
}

/** 只在参数与默认值不同的时候写进 URL —— 默认地址保持 `#/photos` 这种短形态。 */
export function serializePhotosRoute(route: PhotosRoute) {
  const params = new URLSearchParams();
  if (route.status !== "all") params.set("status", route.status);
  if (route.rootId) params.set("root", route.rootId);
  if (route.tagKey) params.set("tag", route.tagKey);
  if (route.sortMode !== "updated") params.set("sort", route.sortMode);
  if (route.sortDirection !== "desc") params.set("dir", route.sortDirection);
  if (route.query.trim()) params.set("q", route.query.trim());
  if (route.page > 1) params.set("page", String(route.page));
  if (route.seriesId) params.set("series", route.seriesId);
  return params.size ? `#/photos?${params}` : "#/photos";
}

export type ExploreRoute =
  | { kind: "explore"; section: "overview" }
  /**
   * `fromVideoId` 记住"从哪里点进档案的"：播放器里点演员名进来时，详情页会多一个
   * 「返回播放」出口；刷新或分享后仍能回去，所以它必须进 URL 而不是只留在内存里。
   */
  | { kind: "explore"; section: "actors"; actorId?: string; fromVideoId?: string };

export type AppRoute =
  | { kind: "home" }
  /**
   * 片库：以作品封面为入口浏览全部影片，不依附播放器侧栏。
   *
   * `directorKey` / `seriesKey` 让"从演员页看这位导演"或"从详情看这个系列"能落到可刷新、可分享的地址上；
   * 只带归一化 key，展示名由 NFO 数据反查，避免同一个条目出现两份名字。
   */
  | { kind: "library"; directorKey?: string; seriesKey?: string }
  | ExploreRoute
  | { kind: "player"; videoId: string }
  | PhotosRoute
  | {
      kind: "photoViewer";
      albumId: string;
      imageId?: string;
      returnTo: PhotoViewerReturnTarget;
    };

const homeRoute: AppRoute = { kind: "home" };

function parseHashParts(hash: string) {
  const value = hash.startsWith("#") ? hash.slice(1) : hash;
  const [rawPath = "", rawQuery = ""] = value.split("?", 2);
  const path = rawPath.replace(/\/+$/, "") || "/";
  return { path, params: new URLSearchParams(rawQuery) };
}

function readRouteParam(params: URLSearchParams, key: string) {
  const value = params.get(key)?.trim();
  return value ? value : null;
}

/**
 * 解析书架的查询参数。非法值一律回落到默认，而不是让整个地址失效 ——
 * 分享出去的链接被聊天软件截断、被用户手改一个字母，都还得能打开书架。
 */
function parsePhotosRoute(params: URLSearchParams): PhotosRoute {
  const page = Number.parseInt(params.get("page") ?? "", 10);
  return createPhotosRoute({
    status: parsePhotoShelfStatus(params.get("status")),
    rootId: readRouteParam(params, "root"),
    tagKey: readRouteParam(params, "tag"),
    sortMode: parsePhotoAlbumSortMode(params.get("sort")),
    sortDirection: parsePhotoAlbumSortDirection(params.get("dir")),
    query: (params.get("q") ?? "").trim(),
    page: Number.isFinite(page) && page > 1 ? page : 1,
    seriesId: readRouteParam(params, "series"),
  });
}

export function parseAppRoute(hash: string): AppRoute {
  const { path, params } = parseHashParts(hash);

  if (path === "/home") return homeRoute;
  if (path === "/library") {
    const directorKey = params.get("director")?.trim();
    const seriesKey = params.get("series")?.trim();
    return {
      kind: "library",
      ...(directorKey ? { directorKey } : {}),
      ...(seriesKey ? { seriesKey } : {}),
    };
  }
  if (path === "/explore/overview") return { kind: "explore", section: "overview" };
  if (path === "/explore/actors") {
    const actorId = params.get("actor")?.trim();
    const fromVideoId = params.get("from")?.trim();
    return {
      kind: "explore",
      section: "actors",
      ...(actorId ? { actorId } : {}),
      ...(fromVideoId ? { fromVideoId } : {}),
    };
  }
  if (path === "/player") {
    const videoId = params.get("video")?.trim();
    return videoId ? { kind: "player", videoId } : homeRoute;
  }
  if (path === "/photos") return parsePhotosRoute(params);
  if (path === "/photos/viewer") {
    const albumId = params.get("album")?.trim();
    if (!albumId) return defaultPhotosRoute;
    const imageId = params.get("image")?.trim();
    return {
      kind: "photoViewer",
      albumId,
      ...(imageId ? { imageId } : {}),
      returnTo: "photos",
    };
  }

  return homeRoute;
}

export function serializeAppRoute(route: AppRoute) {
  const params = new URLSearchParams();

  switch (route.kind) {
    case "home":
      return "#/home";
    case "library": {
      // 归一化 key 里不该有空白；空值不写参数，避免生成 `?director=` 这种假地址。
      const directorKey = route.directorKey?.trim();
      const seriesKey = route.seriesKey?.trim();
      if (directorKey) params.set("director", directorKey);
      if (seriesKey) params.set("series", seriesKey);
      return `#/library${params.size ? `?${params}` : ""}`;
    }
    case "explore":
      if (route.section === "actors") {
        if (route.actorId) params.set("actor", route.actorId);
        if (route.fromVideoId) params.set("from", route.fromVideoId);
        return `#/explore/actors${params.size ? `?${params}` : ""}`;
      }
      return "#/explore/overview";
    case "player":
      params.set("video", route.videoId);
      return `#/player?${params}`;
    case "photos":
      return serializePhotosRoute(route);
    case "photoViewer":
      params.set("album", route.albumId);
      if (route.imageId) params.set("image", route.imageId);
      params.set("from", route.returnTo);
      return `#/photos/viewer?${params}`;
  }
}

export function activeViewForRoute(route: AppRoute): ActiveView {
  switch (route.kind) {
    case "home":
      return "home";
    case "library":
      return "library";
    case "explore":
      return "explore";
    case "player":
      return "player";
    case "photos":
      return "photos";
    case "photoViewer":
      return "photoViewer";
  }
}
