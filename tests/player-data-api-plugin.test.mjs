// playerDataApiPlugin 的 HTTP 冒烟测试：用 mock req/res 直接驱动 middleware，
// 覆盖主要数据路由的 200/404 语义与持久化往返。
// 不触达 ffmpeg/媒体文件等外部依赖（那些路由需要真实文件）。
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";
import { fileURLToPath } from "node:url";

import * as esbuild from "esbuild";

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

test("actor profile route fails closed when Amane is not configured", async () => {
  const profile = await requestJson(fixture.middleware, { url: "/api/metadata/actors/18/profile" });
  assert.equal(profile.status, 409);
  assert.equal(profile.payload?.code, "METADATA_PROVIDER_NOT_CONFIGURED");

  // 非数字 id 不落进这条路由，按未知接口 404，避免把任意 path 当演员 id 转给 Amane。
  const malformed = await requestJson(fixture.middleware, { url: "/api/metadata/actors/abc/profile" });
  assert.equal(malformed.status, 404);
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

test("startup view excludes deferred player-only data", async () => {
  const { status, payload } = await requestJson(fixture.middleware, { url: "/api/player-data/global?view=startup" });
  assert.equal(status, 200);
  assert.equal(payload.version, 6);
  // 启动视图含 items/favorites，但不含 deferred 字段（progress 归入 items）。
  assert.ok("items" in payload);
  assert.ok(!("videoHighlights" in payload));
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
  // 连续流投屏已移除，这两个缓存分组不应再出现在清单里。
  assert.equal(payload.items.some((item) => item.id === "cast-segments"), false);
  assert.equal(payload.items.some((item) => item.id === "cast-work"), false);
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

test("missing thumbnail file returns 404", async () => {
  const { status } = await requestJson(fixture.middleware, { url: "/api/player-data/thumbnails/root.1.zzzzzz" });
  assert.equal(status, 404);
});

test("GET local network reports the real port and 仅本机 when bound to loopback", async () => {
  const playerDataApiPlugin = await loadBundledPlugin();
  const projectRoot = await mkdtemp(path.join(tmpdir(), "web-player-api-lan-"));
  await mkdir(path.join(projectRoot, "config"), { recursive: true });
  await writeFile(
    path.join(projectRoot, "config", "app.json"),
    JSON.stringify({ server: { port: 3001 }, media: { roots: [] }, photoAlbums: { roots: [] } }),
  );
  let middleware = null;
  const plugin = playerDataApiPlugin({ projectRoot, env: {}, bindHost: "127.0.0.1" });
  await plugin.configureServer({
    middlewares: {
      use: (handler) => {
        middleware = handler;
      },
    },
    httpServer: {
      address: () => ({ address: "127.0.0.1", family: "IPv4", port: 3001 }),
      once: () => undefined,
    },
  });

  const request = createMockRequest({ method: "GET", url: "/api/local-network" });
  // 端口只从这条连接的 socket 上取，不看 config/app.json。
  request.socket = { localPort: 3001, remoteAddress: "127.0.0.1", localAddress: "127.0.0.1" };
  const response = createMockResponse();
  await middleware(request, response, () => {});
  const payload = JSON.parse(response.getBody());

  assert.equal(response.statusCode, 200);
  assert.equal(payload.port, 3001);
  assert.equal(payload.bindKnown, true);
  // `--local` 只绑回环：如实说只有本机能访问，不列一堆连不上的局域网地址。
  assert.equal(payload.lanEnabled, false);
  assert.deepEqual(payload.addresses, []);
  assert.equal(payload.localUrl, "http://127.0.0.1:3001");

  try {
    await rm(projectRoot, { recursive: true, force: true });
  } catch {
    // sqlite 连接可能仍持有文件，临时目录交给系统回收。
  }
});

test("dev 宿主的 facade 没有 address 时，用 resolveHttpServer 现取真实监听地址", async () => {
  const playerDataApiPlugin = await loadBundledPlugin();
  const projectRoot = await mkdtemp(path.join(tmpdir(), "web-player-api-lan-dev-"));
  await mkdir(path.join(projectRoot, "config"), { recursive: true });
  await writeFile(
    path.join(projectRoot, "config", "app.json"),
    JSON.stringify({ server: { port: 3001 }, media: { roots: [] }, photoAlbums: { roots: [] } }),
  );
  let middleware = null;
  const plugin = playerDataApiPlugin({
    projectRoot,
    env: {},
    bindHost: "",
    // vite dev 传给 configureServer 的 facade.httpServer 只有 once/on/off，没有 address()；
    // 真实监听地址只能请求时向宿主要。
    resolveHttpServer: () => ({ address: () => ({ address: "0.0.0.0", family: "IPv4", port: 3001 }) }),
  });
  await plugin.configureServer({
    middlewares: {
      use: (handler) => {
        middleware = handler;
      },
    },
    httpServer: { once: () => undefined },
  });

  const request = createMockRequest({ method: "GET", url: "/api/local-network" });
  request.socket = { localPort: 3001, remoteAddress: "192.168.5.20", localAddress: "192.168.5.7" };
  const response = createMockResponse();
  await middleware(request, response, () => {});
  const payload = JSON.parse(response.getBody());

  assert.equal(response.statusCode, 200);
  // 0.0.0.0 就是"所有网卡"：必须承认局域网可达，不能因为地址读不到就说只有本机。
  assert.equal(payload.bindAddress, "0.0.0.0");
  assert.equal(payload.bindKnown, true);
  assert.equal(payload.lanEnabled, true);
  assert.equal(payload.localUrl, "http://127.0.0.1:3001");

  try {
    await rm(projectRoot, { recursive: true, force: true });
  } catch {
    // sqlite 连接可能仍持有文件，临时目录交给系统回收。
  }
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


// 回归：`/api/media/fanart-timeline/job` 是 `/api/media/` 下的静态子路径，必须先于 `media` 通配路由处理。
// 之前它被 `/api/media/:rootId/:path` 当成 rootId="fanart-timeline" 的文件请求，前端每次轮询都收到
// 400 "Unknown media root."，界面上整块剧照时间轴直接报错（query/start 是 POST，才没被吞）。
test("fanart timeline job polling is not swallowed by the media wildcard route", async () => {
  const missing = await requestJson(fixture.middleware, {
    url: "/api/media/fanart-timeline/job?jobId=not-a-real-job",
  });
  assert.equal(missing.status, 404, `期望走 job 路由返回 404，实际 ${missing.status} ${JSON.stringify(missing.payload)}`);
  assert.match(missing.payload?.error ?? "", /定位任务不存在/u);

  const noJobId = await requestJson(fixture.middleware, { url: "/api/media/fanart-timeline/job" });
  assert.equal(noJobId.status, 400);
  assert.match(noJobId.payload?.error ?? "", /缺少任务标识/u);
  assert.doesNotMatch(noJobId.payload?.error ?? "", /Unknown media root/u);
});
