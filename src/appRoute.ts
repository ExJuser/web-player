import type { ActiveView } from "./playerTypes";

export type ExploreSection = "overview" | "actors";
export type PhotoViewerReturnTarget = "photos";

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
   * `directorKey` 让"从演员页看这位导演的全部作品"能落到可刷新、可分享的地址上；
   * 只带归一化 key，展示名由 NFO 数据反查，避免同一个导演出现两份名字。
   */
  | { kind: "library"; directorKey?: string }
  | ExploreRoute
  | { kind: "player"; videoId: string }
  | { kind: "photos" }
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

export function parseAppRoute(hash: string): AppRoute {
  const { path, params } = parseHashParts(hash);

  if (path === "/home") return homeRoute;
  if (path === "/library") {
    const directorKey = params.get("director")?.trim();
    return { kind: "library", ...(directorKey ? { directorKey } : {}) };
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
  if (path === "/photos") return { kind: "photos" };
  if (path === "/photos/viewer") {
    const albumId = params.get("album")?.trim();
    if (!albumId) return { kind: "photos" };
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
      if (directorKey) params.set("director", directorKey);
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
      return "#/photos";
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
