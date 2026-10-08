// dev server「API 运行时热加载」的判定口径与宿主行为。
//
// 这里用一个假的项目根（`<tmp>/server/...`）装一份假运行时，验证四件事：
// 换一代运行时能拿到叶子模块的新代码（靠 `module.registerHooks()` 的代次查询串）、
// 有长任务在跑时排队等待并在任务结束后自动补上、装载失败保留上一份运行时、收尾真的跑到。
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { createApiRuntimeHost } from "../scripts/devApiRuntimeReload.mjs";
import {
  createApiRuntimeReloadPlan,
  describeApiRuntimeBlockers,
  isApiRuntimeReloadableModulePath,
  isApiRuntimeWatchedPath,
  planApiRuntimeConfigDependencies,
  summarizeApiRuntimeFiles,
} from "../scripts/devApiRuntimePlan.mjs";

const fixturePluginSource = `
import { version } from "./leaf.mjs";

export function playerDataApiPlugin() {
  return {
    name: "fixture-api",
    async describeDevRuntimeWork() {
      return {
        mediaProcessingTasks: globalThis.__fixtureTasks ?? [],
        cleanupStatus: globalThis.__fixtureCleanupStatus ?? "idle",
        castSessions: globalThis.__fixtureCastSessions ?? 0,
      };
    },
    async configureServer(server) {
      server.middlewares.use((request, response, next) => {
        if (!String(request.url ?? "").startsWith("/api/")) {
          next();
          return;
        }
        response.statusCode = 200;
        response.end(version);
      });
      server.httpServer?.once("close", () => {
        globalThis.__fixtureDisposeCount = (globalThis.__fixtureDisposeCount ?? 0) + 1;
      });
    },
  };
}
`;

const leafSource = (version) => `export const version = ${JSON.stringify(version)};\n`;

/** 假项目根：`<tmp>/server/playerDataApiPlugin.mjs` + `<tmp>/server/leaf.mjs`。 */
async function createFixture(version = "A") {
  const root = await mkdtemp(path.join(tmpdir(), "web-player-dev-api-runtime-"));
  const serverDir = path.join(root, "server");
  await mkdir(serverDir, { recursive: true });
  const entryPath = path.join(serverDir, "playerDataApiPlugin.mjs");
  const leafPath = path.join(serverDir, "leaf.mjs");
  await writeFile(entryPath, fixturePluginSource, "utf8");
  await writeFile(leafPath, leafSource(version), "utf8");
  const plan = planApiRuntimeConfigDependencies({ projectRoot: root, configFileDependencies: [entryPath, leafPath] });
  return { root, entryPath, leafPath, plan };
}

async function createHost(fixture) {
  const entries = [];
  const host = createApiRuntimeHost({
    projectRoot: fixture.root,
    entryPath: fixture.entryPath,
    plan: fixture.plan,
    debounceMs: 5,
    blockedRetryMs: 20,
    logger: {
      info: (message) => entries.push({ level: "info", message }),
      warn: (message) => entries.push({ level: "warn", message }),
      error: (message) => entries.push({ level: "error", message }),
    },
  });
  await host.initialize();
  return { host, entries };
}

/** 直接驱动运行时中间件，返回响应正文（假 req/res，和 player-data-api-plugin 测试同一套做法）。 */
function callApi(host, url = "/api/ping") {
  return new Promise((resolve, reject) => {
    const chunks = [];
    const request = { method: "GET", url, headers: {} };
    const response = {
      statusCode: 0,
      setHeader() {},
      write(chunk) {
        chunks.push(String(chunk));
      },
      end(chunk) {
        if (chunk) chunks.push(String(chunk));
        resolve({ statusCode: response.statusCode, body: chunks.join("") });
      },
    };
    const handler = host.getHandler();
    if (!handler) {
      resolve({ statusCode: 0, body: "" });
      return;
    }
    try {
      handler(request, response, (error) => (error ? reject(error) : resolve({ statusCode: 404, body: "" })));
    } catch (error) {
      reject(error);
    }
  });
}

async function waitFor(check, { timeoutMs = 2000, intervalMs = 10 } = {}) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > deadline) throw new Error("等待条件超时");
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
}

test("config 依赖分区：运行时模块摘出，热加载器自己的壳留给 vite", () => {
  const root = path.resolve("D:/repo");
  const plan = planApiRuntimeConfigDependencies({
    projectRoot: root,
    configFileDependencies: [
      path.join(root, "server", "playerDataApiPlugin.mjs"),
      path.join(root, "shared", "mediaIdentity.mjs"),
      path.join(root, "src", "videoAvidCore.mjs"),
      path.join(root, "scripts", "devApiRuntimePlugin.mjs"),
      path.join(root, "vite.config.ts"),
    ],
  });
  assert.deepEqual(
    plan.excludedConfigDependencies.map((entry) => path.relative(root, entry).replace(/\\/gu, "/")),
    ["server/playerDataApiPlugin.mjs", "shared/mediaIdentity.mjs", "src/videoAvidCore.mjs"],
  );
  // 壳留在 config 依赖里：改壳（或 vite.config.ts）仍然整机重启，这是有意的。
  assert.deepEqual(
    plan.keptConfigDependencies.map((entry) => path.relative(root, entry).replace(/\\/gu, "/")),
    ["scripts/devApiRuntimePlugin.mjs", "vite.config.ts"],
  );
});

test("监听口径：只认服务端运行时模块，前端文件不触发热加载", () => {
  const root = path.resolve("D:/repo");
  const plan = createApiRuntimeReloadPlan({
    projectRoot: root,
    configFileDependencies: [path.join(root, "src", "videoAvidCore.mjs")],
  });
  assert.equal(isApiRuntimeWatchedPath(plan, path.join(root, "server", "casting", "castService.mjs")), true);
  assert.equal(isApiRuntimeWatchedPath(plan, path.join(root, "shared", "hashUtils.mjs")), true);
  assert.equal(isApiRuntimeWatchedPath(plan, path.join(root, "src", "videoAvidCore.mjs")), true);
  // 前端组件不是服务端运行时：改它不该把正在跑的任务收掉。
  assert.equal(isApiRuntimeWatchedPath(plan, path.join(root, "src", "App.tsx")), false);
  assert.equal(isApiRuntimeWatchedPath(plan, path.join(root, ".local-web-player-data", "server", "x.mjs")), false);
  // Windows 盘符路径大小写不敏感：同一个文件换个大小写写法仍然是它。
  assert.equal(isApiRuntimeWatchedPath(plan, "d:/REPO/server/mediaRoots.mjs"), true);
  // 换代码时要重新求值的范围更宽：新加进依赖图的 `src/*.mjs` 内核也要换代次，不能留旧缓存。
  assert.equal(isApiRuntimeReloadableModulePath(plan, path.join(root, "src", "someNewCore.mjs")), true);
  assert.equal(isApiRuntimeReloadableModulePath(plan, path.join(root, "src", "App.tsx")), false);
});

test("阻塞口径：在跑的影片处理任务与库外清理才算阻塞，投屏只记提示", () => {
  assert.deepEqual(describeApiRuntimeBlockers({}), { blocking: false, reasons: [], notes: [] });
  const running = describeApiRuntimeBlockers({
    mediaProcessingTasks: [{ videoName: "ABC-123.mp4", state: "running", progress: 41.6 }],
    cleanupStatus: "idle",
  });
  assert.equal(running.blocking, true);
  assert.match(running.reasons[0], /ABC-123\.mp4（42%）/u);
  assert.equal(
    describeApiRuntimeBlockers({ mediaProcessingTasks: [{ videoName: "排队中", state: "queued" }] }).blocking,
    false,
  );
  // 由别的进程执行的任务不归本进程：算成阻塞会让热加载永远等一个本进程管不着的任务。
  assert.equal(
    describeApiRuntimeBlockers({
      mediaProcessingTasks: [{ videoName: "外部任务", state: "running", externalOwner: true }],
    }).blocking,
    false,
  );
  assert.equal(describeApiRuntimeBlockers({ cleanupStatus: "running" }).blocking, true);
  // 暂停态一个文件都不在删，不该挡住代码更新。
  assert.equal(describeApiRuntimeBlockers({ cleanupStatus: "paused" }).blocking, false);
  const withCast = describeApiRuntimeBlockers({ castSessions: 2 });
  assert.equal(withCast.blocking, false);
  assert.match(withCast.notes[0], /2 个投屏会话/u);
});

test("文件清单文案：相对项目根、超出上限报数量", () => {
  const root = path.resolve("D:/repo");
  assert.equal(
    summarizeApiRuntimeFiles([path.join(root, "server", "casting", "castService.mjs")], { projectRoot: root }),
    "server/casting/castService.mjs",
  );
  assert.equal(
    summarizeApiRuntimeFiles(
      ["a.mjs", "b.mjs", "c.mjs", "d.mjs"].map((name) => path.join(root, "server", name)),
      { projectRoot: root, limit: 2 },
    ),
    "server/a.mjs、server/b.mjs 等 4 个文件",
  );
});

test("热加载换到新代码：叶子模块的改动也要生效", async () => {
  const fixture = await createFixture();
  const { host } = await createHost(fixture);
  try {
    assert.equal((await callApi(host)).body, "A");
    // 代次计数器是**进程级**的（同一进程里只挂一份装载钩子，vite 重启也不能让它回退），
    // 所以断言相对基线，不写死绝对代次。
    const base = (await host.getStatus()).generation;

    await writeFile(fixture.leafPath, leafSource("B"), "utf8");
    await host.reload({ files: [fixture.leafPath] });

    // 只重新 import 入口是不够的：嵌套 import 会命中上一代缓存，这里就是那条口径的回归测试。
    assert.equal((await callApi(host)).body, "B");
    const status = await host.getStatus();
    assert.equal(status.generation, base + 1);
    assert.equal(status.lastFailure, null);
    assert.equal(status.lastReload.source, "watch");
  } finally {
    await host.dispose();
    await rm(fixture.root, { recursive: true, force: true });
  }
});

test("有长任务在跑时排队等待，任务结束后自动补上这次热加载", async () => {
  const fixture = await createFixture();
  const { host, entries } = await createHost(fixture);
  try {
    const base = (await host.getStatus()).generation;
    globalThis.__fixtureTasks = [{ videoName: "正在修的片子.mp4", state: "running", progress: 12 }];
    await writeFile(fixture.leafPath, leafSource("B"), "utf8");
    await host.reload({ files: [fixture.leafPath] });

    // 排队：这一代不能换，旧运行时继续服务。
    assert.equal((await callApi(host)).body, "A");
    const waiting = await host.getStatus();
    assert.equal(waiting.pending.waitingForTasks, true);
    assert.match(waiting.blockers[0], /正在修的片子\.mp4（12%）/u);
    assert.ok(entries.some((entry) => entry.level === "info" && entry.message.includes("待热加载")));

    // 任务结束：不需要任何人再改文件，热加载自己补上。
    globalThis.__fixtureTasks = [];
    await waitFor(async () => (await callApi(host)).body === "B");
    const done = await host.getStatus();
    assert.equal(done.pending, null);
    assert.equal(done.generation, base + 1);
  } finally {
    globalThis.__fixtureTasks = [];
    await host.dispose();
    await rm(fixture.root, { recursive: true, force: true });
  }
});

test("装载失败保留上一份运行时，改好文件后自动恢复", async () => {
  const fixture = await createFixture();
  const { host, entries } = await createHost(fixture);
  try {
    assert.equal((await callApi(host)).body, "A");
    const base = (await host.getStatus()).generation;
    await writeFile(fixture.leafPath, "export const version = ;\n", "utf8");
    await host.reload({ files: [fixture.leafPath] });

    // 语法错误不该把项目变成不可用：旧运行时继续服务，失败记录可查。
    assert.equal((await callApi(host)).body, "A");
    const failed = await host.getStatus();
    assert.equal(failed.generation, base);
    assert.ok(failed.lastFailure);
    assert.ok(entries.some((entry) => entry.level === "error" && entry.message.includes("热加载失败")));

    await writeFile(fixture.leafPath, leafSource("B"), "utf8");
    await host.reload({ files: [fixture.leafPath] });
    assert.equal((await callApi(host)).body, "B");
    assert.equal((await host.getStatus()).lastFailure, null);
  } finally {
    await host.dispose();
    await rm(fixture.root, { recursive: true, force: true });
  }
});

test("收尾：换运行时与 dispose 都会跑到运行时的 close 收尾，且不再服务请求", async () => {
  const fixture = await createFixture();
  const { host } = await createHost(fixture);
  globalThis.__fixtureDisposeCount = 0;
  try {
    await writeFile(fixture.leafPath, leafSource("B"), "utf8");
    await host.reload({ files: [fixture.leafPath] });
    // 旧运行时的收尾必须真跑：它那段代码负责交接任务所有权、杀子进程、关投屏。
    assert.equal(globalThis.__fixtureDisposeCount, 1);
    await host.dispose();
    assert.equal(globalThis.__fixtureDisposeCount, 2);
    assert.equal(host.getHandler(), null);
    assert.equal((await callApi(host)).body, "");
  } finally {
    delete globalThis.__fixtureDisposeCount;
    await rm(fixture.root, { recursive: true, force: true });
  }
});
