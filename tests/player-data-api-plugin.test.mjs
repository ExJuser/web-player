// playerDataApiPlugin 的 HTTP 冒烟测试：用 mock req/res 直接驱动 middleware，
// 覆盖主要数据路由的 200/404 语义与持久化往返。
// 不触达 ffmpeg/媒体文件等外部依赖（那些路由需要真实文件）。
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, readdir, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Writable } from "node:stream";
import { pathToFileURL } from "node:url";
import test from "node:test";
import { fileURLToPath } from "node:url";

import * as esbuild from "esbuild";

import { runProcess } from "../server/processRunner.mjs";
import { LocalDataSqliteStore } from "../server/sqliteStorage.mjs";
import { createThumbnailCacheId } from "../shared/thumbnailCacheContract.mjs";

// playerDataApiPlugin.mjs 依赖图里有 TS 模块（`src/` 下几个纯逻辑模块），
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
    // NDJSON 路由会挂 response.on("close") 来移除订阅者。
    on() {},
    getBody() {
      return body;
    },
  };
}

async function createPluginFixture({ prepare } = {}) {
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
  // 启动前的现场（上一次进程留下的任务快照与残留产物）必须在插件起来之前摆好：
  // 认领与清扫是"服务启动即执行一次"的。
  if (prepare) await prepare(projectRoot);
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

// 完全自定义请求头：用来驱动来源校验（审计文档 A-1）。
async function requestWithHeaders(middleware, { method = "GET", url, headers = {}, body = null }) {
  const response = createMockResponse();
  await middleware(createMockRequest({ method, url, body, headers }), response, () => {});
  let payload = null;
  try {
    payload = response.getBody() ? JSON.parse(response.getBody()) : null;
  } catch {
    payload = null;
  }
  return { status: response.statusCode, payload };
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

test("metadata scrape task routes expose the queue and 404 missing tasks", async () => {
  const list = await requestJson(fixture.middleware, { url: "/api/metadata/tasks" });
  assert.equal(list.status, 200);
  assert.deepEqual(list.payload?.tasks, []);
  assert.equal(list.payload?.task, null);

  const missing = await requestJson(fixture.middleware, { method: "DELETE", url: "/api/metadata/tasks/not-exist" });
  assert.equal(missing.status, 404);
  assert.match(missing.payload?.error ?? "", /不存在/u);
});

test("metadata scrape start fails closed when Amane is not configured", async () => {
  const status = await requestJson(fixture.middleware, { url: "/api/metadata/provider-status" });
  assert.equal(status.status, 200);
  assert.equal(status.payload?.configured, false);

  const start = await requestJson(fixture.middleware, {
    method: "POST",
    url: "/api/metadata/tasks",
    body: {
      rootId: "missing-root",
      relativePath: "A/ABC-123.mp4",
      videoId: "video-1",
    },
  });
  assert.equal(start.status, 409);
  assert.equal(start.payload?.code, "METADATA_PROVIDER_NOT_CONFIGURED");
});

test("rejects cross-site requests before dispatch", async () => {
  const { status, payload } = await requestWithHeaders(fixture.middleware, {
    url: "/api/player-data/global",
    headers: { "sec-fetch-site": "cross-site" },
  });
  assert.equal(status, 403);
  assert.match(payload.error, /跨站/);
});

test("rejects requests whose Host is not trusted (DNS rebinding)", async () => {
  const { status, payload } = await requestWithHeaders(fixture.middleware, {
    url: "/api/player-data/global",
    headers: { host: "evil.example:3001" },
  });
  assert.equal(status, 403);
  assert.match(payload.error, /evil\.example/);
});

test("rejects another local port driving the API", async () => {
  const { status } = await requestWithHeaders(fixture.middleware, {
    url: "/api/player-data/global",
    headers: { host: "127.0.0.1:3001", origin: "http://127.0.0.1:8080" },
  });
  assert.equal(status, 403);
});

test("accepts same-origin browser requests", async () => {
  const { status } = await requestWithHeaders(fixture.middleware, {
    url: "/api/does-not-exist",
    headers: { host: "127.0.0.1:3001", origin: "http://127.0.0.1:3001", "sec-fetch-site": "same-origin" },
  });
  assert.equal(status, 404);
});

test("cancelling a media scan without one running says so instead of pretending", async () => {
  // 没有扫描在跑时不能假装"已取消"：要给 409 + 说清原因（审计文档 D-3 的出口）。
  const { status, payload } = await requestWithHeaders(fixture.middleware, {
    method: "DELETE",
    url: "/api/media-roots/scan",
    headers: { "content-type": "application/json" },
  });
  assert.equal(status, 409);
  assert.match(payload.error, /没有正在进行的媒体库扫描/);
});

test("thunder link route rejects empty input before touching the client", async () => {
  const { status, payload } = await requestJson(fixture.middleware, {
    method: "POST",
    url: "/api/thunder/links/open",
    body: { links: [] },
  });
  assert.equal(status, 400);
  assert.equal(payload.code, "INVALID_THUNDER_LINK");
  assert.match(payload.error, /没有可用的下载链接/);
});

test("media root scan cache exposes a DELETE exit", async () => {
  const cleared = await requestWithHeaders(fixture.middleware, {
    method: "DELETE",
    url: "/api/media-roots/scan-cache",
    headers: { "content-type": "application/json" },
  });
  assert.equal(cleared.status, 200);
  assert.equal(cleared.payload.ok, true);
  // 清过之后确实读不到了（缓存以前只能靠强制重扫覆盖）。
  const read = await requestWithHeaders(fixture.middleware, { url: "/api/media-roots/scan-cache" });
  assert.equal(read.status, 404);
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

test("POST thumbnail query answers ready/queued/failed in one batch", async () => {
  const readyId = "query.1.ready";
  await requestRaw(fixture.middleware, {
    method: "PUT",
    url: `/api/player-data/thumbnails/${readyId}`,
    body: "thumb",
  });

  const { status, payload } = await requestJson(fixture.middleware, {
    method: "POST",
    url: "/api/player-data/thumbnails/query",
    body: {
      items: [
        { thumbnailId: readyId, rootId: "missing", relativePath: "x.mp4" },
        { thumbnailId: "", rootId: "missing", relativePath: "x.mp4" },
        { thumbnailId: "../../evil", rootId: "missing", relativePath: "x.mp4" },
        { thumbnailId: "query.1.missing", rootId: "no-such-root", relativePath: "x.mp4" },
      ],
    },
  });

  assert.equal(status, 200);
  const [ready, invalid, traversal, unknownRoot] = payload.items;
  assert.equal(ready.state, "ready");
  assert.equal(ready.url, `/api/player-data/thumbnails/${readyId}`);
  assert.equal(invalid.state, "failed");
  assert.match(invalid.reason, /缩略图 id/u);
  assert.equal(traversal.state, "failed");
  assert.match(traversal.reason, /Invalid thumbnail id/u);
  assert.equal(unknownRoot.state, "failed");
  assert.equal(unknownRoot.retryable, false);
  assert.match(unknownRoot.reason, /Unknown media root/u);
  assert.equal(typeof payload.queue?.queued, "number");
  assert.equal(typeof payload.queue?.rendering, "number");
});

test("thumbnail diagnostics reports queue, ffmpeg and real coverage", async () => {
  const videoA = "root|a.mp4|100|200";
  const videoB = "root|b.mp4|100|200";
  await requestJson(fixture.middleware, {
    method: "PUT",
    url: "/api/media-roots/scan-cache",
    body: {
      videos: [{ id: videoA }, { id: videoB }],
      subtitles: [],
      scannedFiles: 2,
      filteredSmallVideos: 0,
      metadata: { id: "global", name: "global", mediaRoots: [] },
      updatedAt: Date.now(),
    },
  });
  const standardId = createThumbnailCacheId("global", videoA, "standard");
  await requestRaw(fixture.middleware, {
    method: "PUT",
    url: `/api/player-data/thumbnails/${standardId}`,
    body: "thumb",
  });

  const { status, payload } = await requestJson(fixture.middleware, {
    url: "/api/player-data/thumbnails/diagnostics",
  });

  assert.equal(status, 200);
  assert.equal(payload.coverage.videos, 2);
  assert.equal(payload.coverage.standard, 1);
  assert.equal(payload.coverage.playlist, 0);
  assert.equal(payload.coverage.both, 0);
  assert.equal(payload.coverage.missingBoth, 1, "video B 两个槽位都没有，必须算进 missingBoth");
  assert.equal(typeof payload.ffmpeg, "boolean");
  assert.ok(payload.queue);
  assert.ok(Array.isArray(payload.failures));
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

function parseNdjson(body) {
  return body
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

// 库外文件清理的 HTTP 端到端：用真实临时媒体库走 扫描 → 清单 → prepare → 删除 → 清单收敛。
// 不碰真实媒体库（设计文档明确要求），也不删任何仓库里的文件。
test("库外文件清理：扫描后有清单，prepare 后的删除会真的删文件并收敛清单", async () => {
  const cleanupFixture = await createPluginFixture();
  const mediaRootPath = path.join(cleanupFixture.projectRoot, "library");
  await mkdir(path.join(mediaRootPath, "behind the scenes"), { recursive: true });
  await writeFile(path.join(mediaRootPath, "keep-me.mp4"), "");
  await writeFile(path.join(mediaRootPath, "behind the scenes", "shot.jpg"), "art");
  await writeFile(path.join(mediaRootPath, "old.rar"), "archive");
  await writeFile(path.join(mediaRootPath, "notes.nfo"), "<movie/>");

  const added = await requestJson(cleanupFixture.middleware, {
    method: "POST",
    url: "/api/local-config/media-root",
    body: { label: "Cleanup", path: mediaRootPath, source: "local" },
  });
  assert.equal(added.status, 200);
  const rootId = added.payload.mediaRoot.id;

  const scan = await requestJson(cleanupFixture.middleware, { url: "/api/media-roots/scan" });
  assert.equal(scan.status, 200);
  const scanRoot = scan.payload.roots.find((root) => root.root.id === rootId);
  assert.equal(scanRoot.status.status, "ready");
  assert.equal(scanRoot.outOfLibrary.count, 2, "素材目录里的图片 + 压缩包进库外汇总");
  assert.equal(scanRoot.status.outOfLibrary.count, scanRoot.outOfLibrary.count, "状态里的汇总与根结果必须同源");
  assert.equal(scanRoot.status.outOfLibrary.bytes, scanRoot.outOfLibrary.bytes);
  assert.equal(scanRoot.status.scanIssueCount, 0);

  const inventory = await requestJson(cleanupFixture.middleware, {
    url: `/api/media-roots/cleanup-inventory?rootId=${encodeURIComponent(rootId)}`,
  });
  assert.equal(inventory.status, 200);
  assert.ok(inventory.payload.inventoryId.startsWith("cleanup-inventory-"));
  assert.equal(inventory.payload.isStale, false);
  const byPath = new Map(inventory.payload.items.map((item) => [item.relativePath, item]));
  assert.ok(byPath.has("old.rar"), "压缩包要在清单里");
  assert.ok(byPath.has("behind the scenes/shot.jpg"), "素材目录里的图片要在清单里");
  assert.equal(byPath.has("notes.nfo"), false, ".nfo 是元数据来源，受保护不进清单");
  assert.equal(byPath.has("keep-me.mp4"), false, "0 字节视频是被过滤的小文件，不是可删条目");
  assert.equal(byPath.get("old.rar").selectable, true);
  assert.equal(byPath.get("behind the scenes/shot.jpg").selectionRisk, "low");
  assert.equal(byPath.get("behind the scenes/shot.jpg").previewable, true, "常见图片可就地预览");

  // 媒体库筛选支持多选：同名参数可以重复出现，非法 id 丢掉后不影响已选中的库。
  const multiRoot = await requestJson(cleanupFixture.middleware, {
    url: `/api/media-roots/cleanup-inventory?rootId=${encodeURIComponent(rootId)}&rootId=missing`,
  });
  assert.equal(multiRoot.status, 200);
  assert.deepEqual(multiRoot.payload.filter.rootIds, [rootId]);
  assert.equal(multiRoot.payload.page.total, inventory.payload.page.total);

  // 空筛选结果不是错误：回一份 0 的汇总即可（统计已选会照常请求这个接口），
  // 不能弹「选中的文件都不可删除」——用户什么都没选。
  const emptyPrepare = await requestJson(cleanupFixture.middleware, {
    method: "POST",
    url: "/api/media-roots/cleanup/prepare",
    body: { inventoryId: inventory.payload.inventoryId, selection: { mode: "query", filter: { category: "audio" }, excluded: [] } },
  });
  assert.equal(emptyPrepare.status, 200);
  assert.equal(emptyPrepare.payload.summary.count, 0);
  assert.deepEqual(emptyPrepare.payload.summary.samples, []);

  // 拿这份空确认去删：必须拒绝，不能起一个「已完成 0/0」的空任务。
  const emptyDelete = await requestJson(cleanupFixture.middleware, {
    method: "POST",
    url: "/api/media-roots/cleanup",
    body: { confirmationId: emptyPrepare.payload.confirmationId },
  });
  assert.equal(emptyDelete.status, 400);

  // 换一个不存在的 inventoryId：必须冲突，不能删到别的东西
  const stalePrepare = await requestJson(cleanupFixture.middleware, {
    method: "POST",
    url: "/api/media-roots/cleanup/prepare",
    body: { inventoryId: "cleanup-inventory-nope|other:run-x", selection: { mode: "explicit", items: [{ rootId, relativePath: "old.rar" }] } },
  });
  assert.equal(stalePrepare.status, 409);
  assert.equal(stalePrepare.payload.code, "inventoryStale");

  const prepare = await requestJson(cleanupFixture.middleware, {
    method: "POST",
    url: "/api/media-roots/cleanup/prepare",
    body: {
      inventoryId: inventory.payload.inventoryId,
      selection: { mode: "explicit", items: [{ rootId, relativePath: "old.rar", size: byPath.get("old.rar").size, mtime: byPath.get("old.rar").lastModified }] },
    },
  });
  assert.equal(prepare.status, 200);
  assert.equal(prepare.payload.summary.count, 1);
  assert.equal(prepare.payload.summary.samples[0].name, "old.rar");

  const deletion = await requestJson(cleanupFixture.middleware, {
    method: "POST",
    url: "/api/media-roots/cleanup",
    body: { confirmationId: prepare.payload.confirmationId },
  });
  assert.equal(deletion.status, 200);
  const events = parseNdjson(deletion.body);
  assert.equal(events[0].type, "started");
  assert.equal(events[0].total, 1);
  assert.equal(events.at(-1).type, "done");
  assert.equal(events.at(-1).deleted, 1);
  assert.equal(events.at(-1).failed, 0);
  await assert.rejects(stat(path.join(mediaRootPath, "old.rar")), /ENOENT/);
  assert.equal(await readFile(path.join(mediaRootPath, "notes.nfo"), "utf8"), "<movie/>", "受保护文件必须原样还在");

  const after = await requestJson(cleanupFixture.middleware, {
    url: `/api/media-roots/cleanup-inventory?rootId=${encodeURIComponent(rootId)}`,
  });
  assert.equal(after.status, 200);
  assert.equal(after.payload.items.some((item) => item.relativePath === "old.rar"), false, "清单要立刻收敛");
  assert.equal(after.payload.page.total, inventory.payload.page.total - 1);

  // 同一个确认不能再用第二次
  const replay = await requestJson(cleanupFixture.middleware, {
    method: "POST",
    url: "/api/media-roots/cleanup",
    body: { confirmationId: prepare.payload.confirmationId },
  });
  assert.equal(replay.status, 409);
  assert.equal(replay.payload.code, "confirmationConsumed");

  const taskState = await requestJson(cleanupFixture.middleware, { url: "/api/media-roots/cleanup-task" });
  assert.equal(taskState.status, 200);
  assert.equal(taskState.payload.status, "completed");
  assert.equal(taskState.payload.result.deleted, 1);

  try {
    await rm(cleanupFixture.projectRoot, { recursive: true, force: true });
  } catch {
    // Windows 上 sqlite 连接仍开着时可能 EBUSY，临时目录由系统回收。
  }
});

// sendMediaFile 会把缓存文件流 pipe 回响应，所以媒体路由的响应必须是真正的 Writable；
// 共享的 createMockResponse 只覆盖走 JSON 的路由，不要为这一个用例改它。
function createStreamingResponse() {
  const chunks = [];
  const response = new Writable({
    write(chunk, _encoding, callback) {
      chunks.push(Buffer.from(chunk));
      callback();
    },
  });
  response.statusCode = 0;
  response.headers = {};
  response.setHeader = (name, value) => {
    response.headers[String(name).toLowerCase()] = value;
  };
  // createReadStream().pipe() 是异步的：断言前要等 'finish'，否则拿到的是空 body。
  response.finished = new Promise((resolve) => response.once("finish", resolve));
  response.getBody = () => Buffer.concat(chunks);
  return response;
}

// 库外文件清理里的 TIFF：浏览器不解码，预览必须由服务端 ffmpeg 转成 PNG。
// 这里只验证 HTTP 接线（参数名、状态码、Content-Type、缓存落点），转码算法本身在
// tests/image-preview-service.test.mjs 里测。
test("TIFF 预览：转码接口返回 PNG，并把产物落到本地缓存目录", async (t) => {
  const previewFixture = await createPluginFixture();
  const mediaRootPath = path.join(previewFixture.projectRoot, "library");
  await mkdir(mediaRootPath, { recursive: true });
  const sourcePath = path.join(mediaRootPath, "scan.tif");
  try {
    await runProcess("ffmpeg", [
      "-v", "error", "-y",
      "-f", "lavfi", "-i", "testsrc=size=64x48:rate=1",
      "-frames:v", "1",
      sourcePath,
    ], { timeoutMs: 30_000 });
  } catch (error) {
    try { await rm(previewFixture.projectRoot, { recursive: true, force: true }); } catch { /* 临时目录由系统回收 */ }
    t.skip(`本机 ffmpeg 无法生成测试用的 TIFF：${error.message}`);
    return;
  }
  await writeFile(path.join(mediaRootPath, "cover.jpg"), "not-really-a-jpeg");

  const added = await requestJson(previewFixture.middleware, {
    method: "POST",
    url: "/api/local-config/media-root",
    body: { label: "Preview", path: mediaRootPath, source: "local" },
  });
  assert.equal(added.status, 200);
  const rootId = added.payload.mediaRoot.id;

  try {
    // 参数名口径要靠具体错误消息守住：查询参数读错了只会得到「Invalid relative path」。
    const rejected = await requestJson(previewFixture.middleware, {
      url: `/api/media/image-preview?rootId=${encodeURIComponent(rootId)}&relativePath=${encodeURIComponent("cover.jpg")}`,
    });
    assert.equal(rejected.status, 400);
    assert.equal(rejected.payload.error, "Unsupported image preview file.");
    const unknownRoot = await requestJson(previewFixture.middleware, {
      url: "/api/media/image-preview?rootId=missing&relativePath=scan.tif",
    });
    assert.equal(unknownRoot.status, 400);

    const response = createStreamingResponse();
    await previewFixture.middleware(createMockRequest({
      method: "GET",
      url: `/api/media/image-preview?rootId=${encodeURIComponent(rootId)}&relativePath=${encodeURIComponent("scan.tif")}`,
      headers: {},
    }), response, () => {});
    await response.finished;
    assert.equal(response.statusCode, 200);
    assert.equal(response.headers["content-type"], "image/png");
    const bytes = response.getBody();
    assert.deepEqual(
      bytes.subarray(0, 8),
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      "返回的必须是真 PNG 字节流",
    );

    // 缓存产物要落在项目本地缓存目录，并在「本地缓存状态」里有自己的一条。
    const cacheRoot = path.join(previewFixture.projectRoot, ".local-web-player-data", "image-previews");
    const cachedFiles = (await readdir(cacheRoot)).filter((name) => name.endsWith(".png"));
    assert.equal(cachedFiles.length, 1, "同一张图只留一份缓存");
    const cacheStatus = await requestJson(previewFixture.middleware, { url: "/api/cache-status" });
    const cacheItem = cacheStatus.payload.items.find((entry) => entry.id === "image-previews");
    assert.ok(cacheItem, "本地缓存状态必须列出「图片预览转码」");
    assert.equal(cacheItem.path, cacheRoot);
    assert.ok(cacheItem.bytes > 0, "缓存体积要按实测统计");
  } finally {
    try {
      await rm(previewFixture.projectRoot, { recursive: true, force: true });
    } catch {
      // Windows 上 sqlite 连接仍开着时可能 EBUSY，临时目录由系统回收。
    }
  }
});

test("服务重启后第一次查询就能看到上次中断的影片处理任务，并清掉它的残留产物", async () => {
  const leftoverName = ".Movie-lada-zzzzzz";
  const recoveryFixture = await createPluginFixture({
    prepare: async (projectRoot) => {
      const dataRoot = path.join(projectRoot, ".local-web-player-data");
      const mediaDirectory = path.join(projectRoot, "media");
      await mkdir(mediaDirectory, { recursive: true });
      const sourcePath = path.join(mediaDirectory, "Movie.mkv");
      await writeFile(sourcePath, "source");
      // 上一版命名（没有 pid）的历史临时目录：清扫靠时间兜底，所以先把它放旧。
      const leftoverDirectory = path.join(mediaDirectory, leftoverName);
      await mkdir(leftoverDirectory);
      const old = new Date(Date.now() - 60 * 60 * 1000);
      await utimes(leftoverDirectory, old, old);

      // 模拟"服务重启前留下的任务快照"：直接写进插件要用的同一个 sqlite 文件。
      const seededStore = new LocalDataSqliteStore({
        dataRoot,
        librariesRoot: path.join(dataRoot, "libraries"),
        photoAlbumsRoot: path.join(dataRoot, "photo-albums"),
        indexPath: path.join(dataRoot, "index.json"),
        globalDataPath: path.join(dataRoot, "global.json"),
      });
      await seededStore.initialize();
      seededStore.saveMediaProcessingTask({
        id: "left-over-task",
        kind: "highlight-analysis",
        videoName: "Movie.mkv",
        sourcePath,
        progress: 12,
        status: "正在识别高能片段 12%",
        state: "running",
        startedAt: 1000,
        updatedAt: 2000,
        finishedAt: null,
        attempt: 1,
      });
      seededStore.close();
    },
  });

  try {
    const { status, payload } = await requestJson(recoveryFixture.middleware, { url: "/api/media/processing-task" });
    assert.equal(status, 200);
    assert.equal(payload.task.id, "left-over-task");
    assert.equal(payload.task.state, "interrupted");
    assert.match(payload.task.error, /服务重启/);
    assert.match(payload.task.error, /已清理 1 个残留临时产物/);
    assert.equal(payload.task.progress, 12, "中断不能顺手改掉已经跑到的进度");
    const leftoverDirectory = path.join(recoveryFixture.projectRoot, "media", leftoverName);
    assert.equal(await stat(leftoverDirectory).then(() => true, () => false), false, "残留临时目录必须被清掉");
  } finally {
    try {
      await rm(recoveryFixture.projectRoot, { recursive: true, force: true });
    } catch {
      // Windows 上 sqlite 连接仍开着时可能 EBUSY，临时目录由系统回收。
    }
  }
});

test("任务队列接口一次给回整条队列，并给出取消与置顶两个出口", async () => {
  const fixture = await createPluginFixture();
  try {
    // 空队列时两个字段都要在：`tasks: []` 是"确实没有任务"，不能靠缺字段表达。
    const empty = await requestJson(fixture.middleware, { url: "/api/media/processing-task" });
    assert.equal(empty.status, 200);
    assert.equal(empty.payload.task, null);
    assert.deepEqual(empty.payload.tasks, []);

    // 不存在的任务：取消与置顶都要给 404（而不是 200 + 空响应，让界面以为成功）。
    const missingCancel = await requestJson(fixture.middleware, { method: "DELETE", url: "/api/media/processing-task", body: { id: "nope" } });
    assert.equal(missingCancel.status, 404);
    assert.match(missingCancel.payload.error, /不存在或已结束/);
    const missingPriority = await requestJson(fixture.middleware, { method: "POST", url: "/api/media/processing-task/priority", body: { id: "nope" } });
    assert.equal(missingPriority.status, 404);
    assert.match(missingPriority.payload.error, /不存在或已结束/);
  } finally {
    try {
      await rm(fixture.projectRoot, { recursive: true, force: true });
    } catch {
      // Windows 上 sqlite 连接仍开着时可能 EBUSY，临时目录由系统回收。
    }
  }
});
