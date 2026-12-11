import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const routes = await importTsModule(new URL("../src/appRoute.ts", import.meta.url));

test("parses and serializes every supported route", () => {
  const cases = [
    [{ kind: "home" }, "#/home"],
    [{ kind: "library" }, "#/library"],
    [{ kind: "library" }, "#/library"],
    [{ kind: "explore", section: "overview" }, "#/explore/overview"],
    [{ kind: "explore", section: "actors" }, "#/explore/actors"],
    [routes.defaultPhotosRoute, "#/photos"],
    [{ kind: "explore", section: "actors", actorId: "actor-1" }, "#/explore/actors?actor=actor-1"],
    [
      { kind: "explore", section: "actors", actorId: "actor-1", fromVideoId: "video-1" },
      "#/explore/actors?actor=actor-1&from=video-1",
    ],
    [{ kind: "player", videoId: "video-1" }, "#/player?video=video-1"],
    [{ kind: "photoViewer", albumId: "album-1", returnTo: "photos" }, "#/photos/viewer?album=album-1&from=photos"],
  ];

  cases.forEach(([route, hash]) => {
    assert.equal(routes.serializeAppRoute(route), hash);
    assert.deepEqual(routes.parseAppRoute(hash), route);
  });
});

test("round trips resource ids containing paths, separators, spaces, and Chinese", () => {
  const cases = [
    { kind: "explore", section: "actors", actorId: "actor:张 三/测试|演员" },
    { kind: "player", videoId: "root|电影/示例 01.mkv|1024|99" },
    {
      kind: "photoViewer",
      albumId: "root|写真/第一册",
      imageId: "root|写真/第一册/01 图.jpg|2048|100",
      returnTo: "photos",
    },
  ];

  cases.forEach((route) => {
    assert.deepEqual(routes.parseAppRoute(routes.serializeAppRoute(route)), route);
  });
});

test("round trips the library director filter through the url", () => {
  assert.equal(
    routes.serializeAppRoute({ kind: "library", directorKey: "肉尊" }),
    "#/library?director=%E8%82%89%E5%B0%8A",
  );
  assert.deepEqual(routes.parseAppRoute("#/library?director=moodyz"), { kind: "library", directorKey: "moodyz" });
  assert.deepEqual(
    routes.parseAppRoute(routes.serializeAppRoute({ kind: "library", directorKey: "肉尊" })),
    { kind: "library", directorKey: "肉尊" },
  );
  // 不带参数时仍是干净地址，避免每个片库链接都挂一个空的 ?director=
  assert.equal(routes.serializeAppRoute({ kind: "library", directorKey: "  " }), "#/library");
  assert.deepEqual(routes.parseAppRoute("#/library?director="), { kind: "library" });
});

test("round trips the library series filter through the url", () => {
  assert.equal(
    routes.serializeAppRoute({ kind: "library", seriesKey: "系列a" }),
    "#/library?series=%E7%B3%BB%E5%88%97a",
  );
  assert.deepEqual(routes.parseAppRoute("#/library?series=seriesa"), { kind: "library", seriesKey: "seriesa" });
  assert.deepEqual(
    routes.parseAppRoute(routes.serializeAppRoute({ kind: "library", seriesKey: "系列a" })),
    { kind: "library", seriesKey: "系列a" },
  );
  // 空值不写参数，避免生成 `?series=` 这种假地址。
  assert.equal(routes.serializeAppRoute({ kind: "library", seriesKey: "  " }), "#/library");
  assert.deepEqual(routes.parseAppRoute("#/library?series="), { kind: "library" });
  // 导演与系列可以同时出现，顺序固定：director 在前、series 在后。
  assert.equal(
    routes.serializeAppRoute({ kind: "library", directorKey: "肉尊", seriesKey: "系列a" }),
    "#/library?director=%E8%82%89%E5%B0%8A&series=%E7%B3%BB%E5%88%97a",
  );
});

test("falls back safely for unknown routes and missing required ids", () => {
  assert.deepEqual(routes.parseAppRoute(""), { kind: "home" });
  assert.deepEqual(routes.parseAppRoute("#/unknown"), { kind: "home" });
  assert.deepEqual(routes.parseAppRoute("#/explore/unknown"), { kind: "home" });
  assert.deepEqual(routes.parseAppRoute("#/player"), { kind: "home" });
  assert.deepEqual(routes.parseAppRoute("#/photos/viewer?image=orphan"), routes.defaultPhotosRoute);
  assert.deepEqual(routes.parseAppRoute("#/photos/viewer?album=album-1&from=invalid"), {
    kind: "photoViewer",
    albumId: "album-1",
    returnTo: "photos",
  });
});

test("maps routes to existing view names", () => {
  assert.equal(routes.activeViewForRoute({ kind: "home" }), "home");
  assert.equal(routes.activeViewForRoute({ kind: "library" }), "library");
  assert.equal(routes.activeViewForRoute({ kind: "explore", section: "actors" }), "explore");
  assert.equal(routes.activeViewForRoute({ kind: "player", videoId: "v1" }), "player");
  assert.equal(routes.activeViewForRoute(routes.defaultPhotosRoute), "photos");
  assert.equal(
    routes.activeViewForRoute({ kind: "photoViewer", albumId: "a1", returnTo: "photos" }),
    "photoViewer",
  );
});

test("书架地址：默认值不写进 URL，参数按固定顺序排，并且能原样读回来", () => {
  assert.equal(routes.serializePhotosRoute(routes.defaultPhotosRoute), "#/photos");
  const full = routes.createPhotosRoute({
    status: "reading",
    rootId: "root-1",
    tagKey: "neigntagged",
    sortMode: "name",
    sortDirection: "asc",
    query: "夜行 列车",
    page: 3,
    seriesId: "root-1|series:夜行列车",
  });
  assert.equal(
    routes.serializePhotosRoute(full),
    "#/photos?status=reading&root=root-1&tag=neigntagged&sort=name&dir=asc&q=%E5%A4%9C%E8%A1%8C+%E5%88%97%E8%BD%A6&page=3&series=root-1%7Cseries%3A%E5%A4%9C%E8%A1%8C%E5%88%97%E8%BD%A6",
  );
  assert.deepEqual(routes.parseAppRoute(routes.serializePhotosRoute(full)), full);
});

test("书架地址：非法参数各自回落到默认，而不是让整条链接失效", () => {
  assert.deepEqual(routes.parseAppRoute("#/photos?status=archived"), routes.defaultPhotosRoute);
  assert.deepEqual(routes.parseAppRoute("#/photos?sort=random&dir=sideways"), routes.defaultPhotosRoute);
  assert.deepEqual(routes.parseAppRoute("#/photos?page=0"), routes.defaultPhotosRoute);
  assert.deepEqual(routes.parseAppRoute("#/photos?page=abc"), routes.defaultPhotosRoute);
  // 只有一个参数坏掉时，其余参数照常生效
  assert.deepEqual(
    routes.parseAppRoute("#/photos?status=done&sort=random"),
    routes.createPhotosRoute({ status: "done" }),
  );
  assert.deepEqual(
    routes.parseAppRoute("#/photos?root=root-1&tag=neigntagged&q=%E5%A4%9C"),
    routes.createPhotosRoute({ rootId: "root-1", tagKey: "neigntagged", query: "夜" }),
  );
});
