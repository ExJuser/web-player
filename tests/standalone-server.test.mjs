import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  createEmbeddedStaticSite,
  createDiskStaticSite,
  staticRelativePath,
} from "../server/staticSite.mjs";
import {
  ensureStandaloneAppConfig,
  parseStandaloneArgs,
  prependBundledToolPath,
  resolveStandalonePort,
  resolveStandaloneProjectRoot,
  startStandaloneServer,
} from "../server/standaloneServer.mjs";
import { createSeaStaticSite, ensureSeaShaderAssets } from "../server/seaRuntime.mjs";

async function makeTempDir(prefix) {
  return mkdtemp(path.join(os.tmpdir(), prefix));
}

test("parseStandaloneArgs 支持常用参数与 = 形式", () => {
  assert.deepEqual(parseStandaloneArgs(["--local", "--port", "3010", "--no-open"]), {
    host: "127.0.0.1",
    port: "3010",
    root: null,
    open: false,
    help: false,
    error: null,
  });
  assert.deepEqual(parseStandaloneArgs(["--host=0.0.0.0", "--port=0", "--root", "D:\\data"]), {
    host: "0.0.0.0",
    port: "0",
    root: "D:\\data",
    open: true,
    help: false,
    error: null,
  });
  assert.equal(parseStandaloneArgs(["--help"]).help, true);
  assert.match(parseStandaloneArgs(["--port", "--local"]).error, /需要一个值/);
  assert.match(parseStandaloneArgs(["--bogus"]).error, /未知参数/);
});

test("resolveStandaloneProjectRoot 按 SEA / 源码 / env 的优先级解析", () => {
  assert.equal(
    resolveStandaloneProjectRoot({
      sea: true,
      execPath: "D:\\apps\\LocalWebPlayer.exe",
      env: {},
    }),
    "D:\\apps",
  );
  assert.equal(
    resolveStandaloneProjectRoot({
      sea: false,
      argv1: "D:\\code\\web-player\\server\\standaloneMain.mjs",
      env: {},
    }),
    "D:\\code\\web-player",
  );
  assert.equal(
    resolveStandaloneProjectRoot({
      sea: true,
      execPath: "D:\\apps\\LocalWebPlayer.exe",
      env: { LOCAL_WEB_PLAYER_PROJECT_ROOT: "E:\\player-data" },
    }),
    "E:\\player-data",
  );
});

test("resolveStandalonePort 校验覆盖值与配置文件端口", () => {
  assert.equal(resolveStandalonePort({ server: { port: 3001 } }, undefined), 3001);
  assert.equal(resolveStandalonePort({}, undefined), 3001);
  assert.equal(resolveStandalonePort({}, "3010"), 3010);
  assert.equal(resolveStandalonePort({}, 0, { allowZero: true }), 0);
  assert.throws(() => resolveStandalonePort({}, 0), /端口无效/);
  assert.throws(() => resolveStandalonePort({}, 70000), /端口无效/);
  assert.throws(() => resolveStandalonePort({}, "abc"), /端口无效/);
});

test("ensureStandaloneAppConfig 首次创建、已有文件不改、损坏文件报错", async (t) => {
  const root = await makeTempDir("web-player-config-");
  t.after(() => rm(root, { recursive: true, force: true }));

  const created = await ensureStandaloneAppConfig(root);
  assert.equal(created.server.port, 3001);
  const text = await readFile(path.join(root, "config", "app.json"), "utf8");
  assert.equal(JSON.parse(text).server.port, 3001);

  await writeFile(path.join(root, "config", "app.json"), '{"server":{"port":3010}}\n', "utf8");
  const existing = await ensureStandaloneAppConfig(root);
  assert.equal(existing.server.port, 3010);

  await writeFile(path.join(root, "config", "app.json"), "{ 坏掉的 JSON", "utf8");
  await assert.rejects(() => ensureStandaloneAppConfig(root), /无法读取配置文件/);
});

test("staticRelativePath 拒绝越界与盘符路径", () => {
  assert.equal(staticRelativePath("/"), "index.html");
  assert.equal(staticRelativePath("/assets/app.js"), "assets/app.js");
  assert.equal(staticRelativePath("/assets/"), "assets/index.html");
  assert.equal(staticRelativePath("/%E4%B8%AD%E6%96%87.txt"), "中文.txt");
  assert.equal(staticRelativePath("/../secret"), null);
  assert.equal(staticRelativePath("/..%2fsecret"), null);
  assert.equal(staticRelativePath("/assets/..%5c..%5csecret"), null);
  assert.equal(staticRelativePath("/C:/Windows/win.ini"), null);
  assert.equal(staticRelativePath("/%E0%A4%A"), null);
});

test("磁盘静态站点：首页、资源缓存头、API 交接、404 与 304", async (t) => {
  const root = await makeTempDir("web-player-static-");
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, "assets"), { recursive: true });
  await writeFile(path.join(root, "index.html"), "<title>Web Player</title>", "utf8");
  await writeFile(path.join(root, "assets", "app.js"), "console.log(1);", "utf8");

  const instance = await startStandaloneServer({
    projectRoot: root,
    staticSite: createDiskStaticSite(root),
    host: "127.0.0.1",
    port: 0,
    apiPluginFactory: () => ({
      configureServer({ middlewares }) {
        middlewares.use((request, response, next) => {
          if (request.url === "/api/ping") {
            response.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
            response.end('{"ok":true}');
            return;
          }
          next();
        });
      },
    }),
  });
  t.after(() => instance.close());

  const home = await fetch(`${instance.origin}/`);
  assert.equal(home.status, 200);
  assert.match(await home.text(), /Web Player/);

  const asset = await fetch(`${instance.origin}/assets/app.js`);
  assert.equal(asset.status, 200);
  assert.match(asset.headers.get("cache-control"), /immutable/);
  const etag = asset.headers.get("etag");
  assert.ok(etag);

  const cached = await fetch(`${instance.origin}/assets/app.js`, { headers: { "If-None-Match": etag } });
  assert.equal(cached.status, 304);

  const head = await fetch(`${instance.origin}/assets/app.js`, { method: "HEAD" });
  assert.equal(head.status, 200);
  assert.equal(head.headers.get("content-length"), "15");

  const api = await fetch(`${instance.origin}/api/ping`);
  assert.equal(api.status, 200);
  assert.deepEqual(await api.json(), { ok: true });

  const missing = await fetch(`${instance.origin}/assets/missing.js`);
  assert.equal(missing.status, 404);
});

test("内嵌静态站点按需读取，并支持无扩展名回退", async () => {
  const files = new Map([
    ["index.html", { size: 7, read: () => Buffer.from("<html>") }],
    ["assets/app.js", { size: 3, read: () => Buffer.from("1;\n") }],
  ]);
  const site = createEmbeddedStaticSite({ buildId: "b-1", files });

  const home = await site.resolve("/");
  assert.equal(home.relativePath, "index.html");
  assert.equal(home.etag, 'W/"b-1-7"');
  assert.equal(home.read().toString("utf8"), "<html>");

  assert.equal((await site.resolve("/library")).relativePath, "index.html");
  assert.equal((await site.resolve("/assets/missing.js")), null);
  assert.equal(await site.resolve("/../secret"), null);
});

test("createSeaStaticSite 从 SEA 资源表读取 dist", async () => {
  const manifest = {
    buildId: "b-2",
    staticFiles: [{ path: "index.html", size: 4 }],
    shaderFiles: [],
  };
  const site = createSeaStaticSite(manifest, {
    getRawAssetImpl: (key) => {
      assert.equal(key, "dist/index.html");
      return new TextEncoder().encode("<html>");
    },
  });
  const entry = await site.resolve("/");
  assert.equal(entry.relativePath, "index.html");
  assert.equal(entry.read().toString("utf8"), "<html>");
});

test("ensureSeaShaderAssets 解压着色器、写标记并在升级后覆盖", async (t) => {
  const root = await makeTempDir("web-player-sea-");
  t.after(() => rm(root, { recursive: true, force: true }));

  const payload = new Map([
    ["cast-general.hook", "hook"],
    ["anime4k/Anime4K_Upscale_CNN_x2_S.glsl", "shader"],
  ]);
  const getRawAssetImpl = (key) => {
    const relative = key.replace("assets/shaders/", "");
    return new TextEncoder().encode(payload.get(relative));
  };

  const manifest = {
    buildId: "build-a",
    shaderFiles: [
      { path: "cast-general.hook", size: 4 },
      { path: "anime4k/Anime4K_Upscale_CNN_x2_S.glsl", size: 6 },
    ],
  };

  const shaderRoot = await ensureSeaShaderAssets(manifest, { projectRoot: root, getRawAssetImpl });
  assert.equal(await readFile(path.join(shaderRoot, "cast-general.hook"), "utf8"), "hook");
  assert.equal(await readFile(path.join(shaderRoot, "anime4k", "Anime4K_Upscale_CNN_x2_S.glsl"), "utf8"), "shader");

  const marker = JSON.parse(
    await readFile(path.join(root, ".local-web-player-data", "runtime-shaders.json"), "utf8"),
  );
  assert.equal(marker.buildId, "build-a");

  const upgraded = await ensureSeaShaderAssets(
    { ...manifest, buildId: "build-b" },
    { projectRoot: root, getRawAssetImpl },
  );
  assert.equal(upgraded, shaderRoot);

  await rm(path.join(shaderRoot, "cast-general.hook"), { force: true });
  await assert.rejects(
    () => ensureSeaShaderAssets({ buildId: "build-c", shaderFiles: [] }, { projectRoot: root, getRawAssetImpl }),
    /着色器解压不完整/,
  );
});

test("prependBundledToolPath 把便携 ffmpeg 目录排到 PATH 最前且不重复", async () => {
  const root = await makeTempDir("lwp-tools-");
  const originalPath = process.env.PATH ?? "";
  try {
    assert.equal(prependBundledToolPath(root), null);
    assert.equal(process.env.PATH, originalPath);

    const binDir = path.join(root, "tools", "ffmpeg", "bin");
    await mkdir(binDir, { recursive: true });

    assert.equal(prependBundledToolPath(root), binDir);
    assert.equal(process.env.PATH.split(path.delimiter)[0], binDir);

    prependBundledToolPath(root);
    assert.equal(
      process.env.PATH.split(path.delimiter).filter((entry) => entry === binDir).length,
      1,
    );
  } finally {
    process.env.PATH = originalPath;
    await rm(root, { recursive: true, force: true });
  }
});

test("托盘控制接口只接受回环地址与正确 token，且只能触发一次", async (t) => {
  const root = await makeTempDir("lwp-control-");
  t.after(() => rm(root, { recursive: true, force: true }));
  let shutdownCalls = 0;
  const instance = await startStandaloneServer({
    projectRoot: root,
    staticSite: createDiskStaticSite(root),
    host: "127.0.0.1",
    port: 0,
    apiPluginFactory: () => ({
      configureServer({ middlewares }) {
        middlewares.use((request, response, next) => next());
      },
    }),
    controlToken: "test-control-token",
    onShutdown: () => {
      shutdownCalls += 1;
    },
  });
  t.after(() => instance.close());

  const endpoint = `${instance.origin}/api/standalone/shutdown`;
  assert.equal((await fetch(endpoint, { method: "POST" })).status, 403);
  assert.equal(
    (await fetch(endpoint, { method: "GET", headers: { "x-standalone-token": "test-control-token" } })).status,
    405,
  );
  assert.equal(
    (await fetch(endpoint, { method: "POST", headers: { "x-standalone-token": "wrong" } })).status,
    403,
  );

  const accepted = await fetch(endpoint, {
    method: "POST",
    headers: { "x-standalone-token": "test-control-token" },
  });
  assert.equal(accepted.status, 204);
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(shutdownCalls, 1);

  const repeated = await fetch(endpoint, {
    method: "POST",
    headers: { "x-standalone-token": "test-control-token" },
  });
  assert.equal(repeated.status, 409);
});
