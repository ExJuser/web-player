// playerDataApiPlugin 的 HTTP 冒烟测试：用 mock req/res 直接驱动 middleware，
// 覆盖主要数据路由的 200/404 语义与持久化往返。
// 不触达 ffmpeg/lada/媒体文件等外部依赖（那些路由需要真实文件）。
import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";
import { fileURLToPath } from "node:url";

import * as esbuild from "esbuild";

// playerDataApiPlugin.mjs 直接 import 了 src 下的 TS 模块（danmakuUtils 等），
// node 原生解析不了，先用 esbuild 打成单文件 ESM 再加载。
// 注意必须写到真实文件再 import：产物内可能用 import.meta.url 做相对路径解析，
// data: URL 的 import.meta.url 无法解析相对路径。
async function loadBundledPlugin() {
  const bundled = await esbuild.build({
    bundle: true,
    entryPoints: [fileURLToPath(new URL("../server/playerDataApiPlugin.mjs", import.meta.url))],
    format: "esm",
    platform: "node",
    target: "node22",
    write: false,
    logLevel: "silent",
  });
  const bundlePath = path.join(await mkdtemp(path.join(tmpdir(), "web-player-api-bundle-")), "playerDataApiPlugin.mjs");
  await writeFile(bundlePath, bundled.outputFiles[0].text);
  const module = await import(pathToFileURL(bundlePath).href);
  return module.playerDataApiPlugin;
}

function createMockRequest({ method, url, headers = {}, body = null }) {
  return {
    method,
    url,
    headers,
    on(event, callback) {
      if (event === "data" && body !== null) callback(Buffer.from(body));
      if (event === "end") callback();
      return this;
    },
    destroy() {},
  };
}

function createMockResponse() {
  const headers = {};
  let body = "";
  return {
    statusCode: 0,
    headers,
    body,
    setHeader(name, value) {
      headers[name.toLowerCase()] = value;
    },
    write(chunk) {
      body += chunk;
    },
    end(chunk) {
      if (chunk) body += chunk;
    },
    getBody() {
      return body;
    },
  };
}

async function createPluginFixture() {
  const playerDataApiPlugin = await loadBundledPlugin();
  const projectRoot = await mkdtemp(path.join(tmpdir(), "web-player-api-plugin-"));
  await mkdir(path.join(projectRoot, "config"), { recursive: true });
  await writeFile(
    path.join(projectRoot, "config", "app.json"),
    JSON.stringify({ server: { port: 3001 }, media: { roots: [] }, photoAlbums: { roots: [] } }),
  );
  // 缓存状态会列出全部缓存项（空项也列，0 条如实展示）：预置一份缩略图用于校验磁盘统计口径。
  const thumbnailsRoot = path.join(projectRoot, ".local-web-player-data", "thumbnails");
  await mkdir(thumbnailsRoot, { recursive: true });
  await writeFile(path.join(thumbnailsRoot, "seed.blob"), Buffer.from("seed"));
  const captured = { middleware: null };
  const plugin = playerDataApiPlugin({ projectRoot, env: {} });
  await plugin.configureServer({
    middlewares: {
      use: (handler) => {
        captured.middleware = handler;
      },
    },
  });
  return { middleware: captured.middleware, projectRoot };
}

async function requestJson(middleware, { method = "GET", url, body = null }) {
  const response = createMockResponse();
  let nextCalled = false;
  await middleware(
    createMockRequest({ method, url, body: body === null ? null : JSON.stringify(body), headers: { "content-type": "application/json" } }),
    response,
    () => {
      nextCalled = true;
    },
  );
  let payload = null;
  try {
    payload = response.getBody() ? JSON.parse(response.getBody()) : null;
  } catch {
    payload = null;
  }
  return { status: response.statusCode, payload, nextCalled, body: response.getBody() };
}

// 原始字节请求（缩略图/封面 PUT 使用 readBody 而非 parseJsonBody，不做 JSON 包装）。
async function requestRaw(middleware, { method = "GET", url, body = null, headers = {} }) {
  const response = createMockResponse();
  await middleware(
    createMockRequest({ method, url, body, headers: { "content-type": "application/octet-stream", ...headers } }),
    response,
    () => {},
  );
  return { status: response.statusCode, body: response.getBody() };
}

let fixture;

test.before(async () => {
  fixture = await createPluginFixture();
});

test.after(async () => {
  // sqlite 连接保持打开，Windows 上递归删除可能 EBUSY；清理失败可忽略（临时目录由系统回收）。
  try {
    await rm(fixture.projectRoot, { recursive: true, force: true });
  } catch {
    // ignore
  }
});

test("non-api urls fall through to next middleware", async () => {
  const { status, nextCalled } = await requestJson(fixture.middleware, { url: "/index.html" });
  assert.equal(status, 0);
  assert.equal(nextCalled, true);
});

test("unknown api routes return 404", async () => {
  const { status } = await requestJson(fixture.middleware, { url: "/api/does-not-exist" });
  assert.equal(status, 404);
});

test("GET global player data returns 404 before any data exists", async () => {
  const { status } = await requestJson(fixture.middleware, { url: "/api/player-data/global" });
  assert.equal(status, 404);
});

test("progress write round trips through the global store", async () => {
  const videoId = "root|视频A.mp4|1|2";
  const put = await requestJson(fixture.middleware, {
    method: "PUT",
    url: `/api/player-data/progress/${encodeURIComponent(videoId)}`,
    body: { currentTime: 120, duration: 3600, completed: false, updatedAt: 1700000000000 },
  });
  assert.equal(put.status, 200);

  const { status, payload } = await requestJson(fixture.middleware, { url: "/api/player-data/global" });
  assert.equal(status, 200);
  // 服务端 store 的 progress 字段序列化为 items（客户端 parse 时再归一化为 progress）。
  assert.equal(payload.items[videoId].currentTime, 120);
});

test("favorite and tags writes round trip through the global store", async () => {
  const videoId = "root|视频B.mp4|3|4";
  await requestJson(fixture.middleware, { method: "PUT", url: `/api/player-data/favorites/${encodeURIComponent(videoId)}` });
  await requestJson(fixture.middleware, {
    method: "PUT",
    url: `/api/player-data/tags/${encodeURIComponent(videoId)}`,
    body: { tags: ["动作", "悬疑"] },
  });

  const { payload } = await requestJson(fixture.middleware, { url: "/api/player-data/global" });
  assert.ok(payload.favorites.includes(videoId));
  assert.deepEqual(payload.videoTags[videoId], ["动作", "悬疑"]);
});

test("video version relation API round trips groups and supports member removal", async () => {
  const originalId = "root|Movie.mkv|100|200";
  const editId = "root|Movie-edit.mp4|120|220";
  const group = {
    id: "vvg-test",
    sourceVideoId: originalId,
    confidence: "manual",
    createdAt: 10,
    updatedAt: 20,
    members: [
      { videoId: originalId, role: "original", sequence: 1, source: "manual" },
      { videoId: editId, role: "edit", sequence: 1, source: "manual" },
    ],
  };
  const put = await requestJson(fixture.middleware, {
    method: "PUT",
    url: "/api/player-data/video-version-relations/vvg-test",
    body: { group },
  });
  assert.equal(put.status, 200);
  const get = await requestJson(fixture.middleware, { url: "/api/player-data/video-version-relations" });
  assert.equal(get.status, 200);
  assert.deepEqual(get.payload.groups, [group]);

  const remove = await requestJson(fixture.middleware, {
    method: "DELETE",
    url: `/api/player-data/video-version-relations/vvg-test/members/${encodeURIComponent(editId)}`,
  });
  assert.equal(remove.status, 200);
  const afterRemove = await requestJson(fixture.middleware, { url: "/api/player-data/video-version-relations" });
  assert.deepEqual(afterRemove.payload.groups[0].members, [group.members[0]]);
});

test("startup view excludes deferred player-only data", async () => {
  const { status, payload } = await requestJson(fixture.middleware, { url: "/api/player-data/global?view=startup" });
  assert.equal(status, 200);
  assert.equal(payload.version, 6);
  // 启动视图含 items/favorites，但不含 deferred 字段（progress 归入 items）。
  assert.ok("items" in payload);
  assert.ok(!("videoHighlights" in payload));
  assert.ok(!("embeddedSubtitles" in payload));
});

test("preference writes round trip through the global store", async () => {
  await requestJson(fixture.middleware, {
    method: "PUT",
    url: "/api/player-data/preferences/playlistSortMode",
    body: { value: "size" },
  });
  const { payload } = await requestJson(fixture.middleware, { url: "/api/player-data/global" });
  assert.equal(payload.preferences.playlistSortMode, "size");
});

test("GET cache status returns item list including thumbnails", async () => {
  const { status, payload } = await requestJson(fixture.middleware, { url: "/api/cache-status" });
  assert.equal(status, 200);
  assert.ok(Array.isArray(payload.items));
  const thumbnails = payload.items.find((item) => item.id === "thumbnails");
  assert.ok(thumbnails);
  assert.equal(thumbnails.files, 1);
  const castSegments = payload.items.find((item) => item.id === "cast-segments");
  const castWork = payload.items.find((item) => item.id === "cast-work");
  assert.ok(castSegments?.path.startsWith(path.join(fixture.projectRoot, ".local-web-player-data")));
  assert.equal(castSegments.files, 0, "没有连续投屏缓存时也要显示 0");
  assert.ok(castSegments.note);
  assert.ok(castWork?.path.startsWith(path.join(fixture.projectRoot, ".local-web-player-data")));
  assert.equal(castWork.files, 0, "没有连续投屏临时文件时也要显示 0");
  assert.ok(castWork.note);
});

test("GET cache status breaks down database cache groups with row counts", async () => {
  // 前面的进度写入已经落库，数据库分组必须能报出条数，而不是只统计磁盘文件。
  const { status, payload } = await requestJson(fixture.middleware, { url: "/api/cache-status" });
  assert.equal(status, 200);

  const playback = payload.items.find((item) => item.id === "db-playback");
  assert.ok(playback, "数据库播放数据分组应出现在缓存状态里");
  assert.equal(playback.storage, "database");
  assert.equal(playback.countKind, "rows");
  assert.ok(playback.files > 0, "写入过的播放数据应报出记录条数");
  assert.equal(playback.clearable, false);
  assert.match(playback.path, /web-player\.sqlite/);
  assert.ok(playback.note, "数据库分组需要说明用途与是否可清除");

  const diskItem = payload.items.find((item) => item.id === "thumbnails");
  assert.equal(diskItem.storage, "disk");
  assert.ok(
    payload.items.some((item) => item.id === "db-photo-album-scan" && item.storage === "database" && item.clearable === false),
    "看图扫描缓存只做汇总展示",
  );
});

test("POST cache clear deletes a clearable database group but keeps the database file", async () => {
  // media_scan_runs 属于可清除的扫描历史分组：清完只剩空表也无所谓，
  // 关键是别把 sqlite 文件本体删掉。空表分组同样要出现在列表里（0 条也要如实展示）。
  const before = await requestJson(fixture.middleware, { url: "/api/cache-status" });
  const target = before.payload.items.find((item) => item.id === "db-media-scan-runs");
  assert.ok(target, "扫描历史分组应出现在缓存状态里");
  assert.equal(target.clearable, true);
  assert.equal(target.storage, "database");
  assert.equal(target.files, 0);

  const cleared = await requestJson(fixture.middleware, {
    method: "POST",
    url: "/api/cache-status/clear",
    body: { ids: [target.id] },
  });
  assert.equal(cleared.status, 200);
  assert.deepEqual(cleared.payload.cleared, [target.id]);

  const database = cleared.payload.status.items.find((item) => item.id === "sqlite-database");
  assert.ok(database, "数据库文件本身仍在统计列表里");
  assert.ok(database.files > 0);
});

test("POST cache clear keeps read-only database groups untouched", async () => {
  const before = await requestJson(fixture.middleware, { url: "/api/cache-status" });
  const readonly = before.payload.items.find((item) => item.id === "db-playback");
  assert.ok(readonly);
  assert.equal(readonly.clearable, false);

  const cleared = await requestJson(fixture.middleware, {
    method: "POST",
    url: "/api/cache-status/clear",
    body: { ids: [readonly.id] },
  });
  assert.equal(cleared.status, 500);
  assert.match(cleared.payload.error, /read-only/);

  const after = await requestJson(fixture.middleware, { url: "/api/cache-status" });
  const playback = after.payload.items.find((item) => item.id === "db-playback");
  assert.ok(playback);
  assert.ok(playback.files > 0, "只读分组被拒绝清除后记录必须原样保留");
});

test("GET mosaics lists an empty store", async () => {
  const { status, payload } = await requestJson(fixture.middleware, { url: "/api/mosaics" });
  assert.equal(status, 200);
  assert.deepEqual(payload, []);
});

test("GET photo album store returns a shaped store after a write", async () => {
  const put = await requestJson(fixture.middleware, {
    method: "PUT",
    url: "/api/photo-albums/global",
    body: { favorites: ["album-1"] },
  });
  assert.equal(put.status, 200);

  const { status, payload } = await requestJson(fixture.middleware, { url: "/api/photo-albums/global" });
  assert.equal(status, 200);
  assert.deepEqual(payload.favorites, ["album-1"]);
});

test("GET local config reflects external edits through the mtime cache", async () => {
  const first = await requestJson(fixture.middleware, { url: "/api/local-config" });
  assert.equal(first.status, 200);
  assert.equal(first.payload.mediaRoots.length, 0);

  // 直接改磁盘上的 config/app.json，mtime 变化应使缓存失效
  const configPath = path.join(fixture.projectRoot, "config", "app.json");
  await writeFile(
    configPath,
    JSON.stringify({
      server: { port: 3001 },
      media: { roots: [{ id: "root-1", label: "影片", path: "E:\\影片", source: "local" }] },
      photoAlbums: { roots: [] },
    }),
  );

  const second = await requestJson(fixture.middleware, { url: "/api/local-config" });
  assert.equal(second.status, 200);
  assert.equal(second.payload.mediaRoots.length, 1);
  assert.equal(second.payload.mediaRoots[0].id, "root-1");
});

test("AI command intent endpoint degrades to an empty intent without an API key", async () => {
  const { status, payload } = await requestJson(fixture.middleware, {
    method: "POST",
    url: "/api/ai/command/intent",
    body: { query: "跳到 12 分钟", commands: [{ id: "player.seekTo", title: "跳转到指定时间", input: "seconds" }] },
  });
  assert.equal(status, 200);
  assert.deepEqual(payload, { commandId: null, reason: "" });
});

test("missing thumbnail file returns 404", async () => {
  const { status } = await requestJson(fixture.middleware, { url: "/api/player-data/thumbnails/root.1.zzzzzz" });
  assert.equal(status, 404);
});

test("thumbnail PUT then GET round trips bytes and serves ETag 304", async () => {
  const thumbnailId = "root.1.abcdef";
  const put = await requestRaw(fixture.middleware, {
    method: "PUT",
    url: `/api/player-data/thumbnails/${thumbnailId}`,
    body: "thumbdata",
  });
  assert.equal(put.status, 200);

  const get = await requestRaw(fixture.middleware, { url: `/api/player-data/thumbnails/${thumbnailId}` });
  assert.equal(get.status, 200);
  assert.equal(get.body, "thumbdata");

  // 命中 ETag 返回 304
  const response = createMockResponse();
  await fixture.middleware(
    createMockRequest({ method: "GET", url: `/api/player-data/thumbnails/${thumbnailId}`, headers: { "if-none-match": `"${thumbnailId}"` } }),
    response,
    () => {},
  );
  assert.equal(response.statusCode, 304);
});

test("actor cover PUT then GET round trips bytes", async () => {
  const coverId = "actor-cover.1.abcdef";
  const put = await requestRaw(fixture.middleware, {
    method: "PUT",
    url: `/api/player-data/actor-covers/${coverId}`,
    body: "coverdata",
  });
  assert.equal(put.status, 200);

  const get = await requestRaw(fixture.middleware, { url: `/api/player-data/actor-covers/${coverId}` });
  assert.equal(get.status, 200);
  assert.equal(get.body, "coverdata");
});
