import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, stat, symlink, truncate, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  buildCleanupInventory,
  createCleanupConfirmationStore,
  matchesInventoryId,
  parseInventoryId,
  resolveCleanupSelection,
  summarizeCleanupSelection,
  verifyCleanupEntry,
} from "../server/libraryCleanup.mjs";
import { createCleanupTaskController } from "../server/libraryCleanupTask.mjs";
import { LocalDataSqliteStore } from "../server/sqliteStorage.mjs";
import { lstat, realpath, rm as removeFile } from "node:fs/promises";

const MiB = 1024 * 1024;

async function createIsolatedRoot(t) {
  const base = await mkdtemp(path.join(os.tmpdir(), "web-player-cleanup-api-"));
  const mediaRootPath = path.join(base, "library");
  await mkdir(path.join(mediaRootPath, "show"), { recursive: true });
  const dataRoot = path.join(base, "data");
  await mkdir(dataRoot, { recursive: true });
  const store = new LocalDataSqliteStore({
    dataRoot,
    librariesRoot: path.join(dataRoot, "libraries"),
    photoAlbumsRoot: path.join(dataRoot, "photo-albums"),
    indexPath: path.join(dataRoot, "index.json"),
    globalDataPath: path.join(dataRoot, "global.json"),
  });
  await store.initialize();
  t.after(async () => {
    store.close();
    await rm(base, { recursive: true, force: true });
  });
  return { base, mediaRootPath, store };
}

async function writeEntryFile(mediaRootPath, relativePath, contents) {
  const absolute = path.join(mediaRootPath, ...relativePath.split("/"));
  await mkdir(path.dirname(absolute), { recursive: true });
  await writeFile(absolute, contents, "utf8");
  return stat(absolute);
}

async function commitInventory(store, mediaRootPath, rootId, relativePaths, { categoryOf, runSuffix = "" } = {}) {
  const entries = [];
  for (const relativePath of relativePaths) {
    const fileStat = await stat(path.join(mediaRootPath, ...relativePath.split("/")));
    const name = relativePath.split("/").pop();
    const category = categoryOf ? categoryOf(relativePath) : "archive";
    entries.push({
      relativePath,
      name,
      size: fileStat.size,
      lastModified: Math.round(fileStat.mtimeMs),
      category,
      selectionRisk: category === "ephemeral-download" ? "blocked" : category === "metadata-material" ? "low" : "medium",
    });
  }
  const runId = `run-${rootId}${runSuffix}`;
  store.startMediaScanRun({
    runId,
    status: "running",
    rootsTotal: 1,
    rootsCompleted: 0,
    visitedFiles: 0,
    reusedFiles: 0,
    changedFiles: 0,
    startedAt: 1,
    roots: [],
  });
  store.commitMediaScanRoot({
    runId,
    rootId,
    directories: [{ relativeDirectory: "", fingerprint: `f-${rootId}`, outOfLibraryEntries: entries, scanIssues: [] }],
  });
  return entries;
}

function createController({ store, config, downloadStateRef = { current: { readable: true, activePaths: [], rootPathById: new Map() } } }) {
  return createCleanupTaskController({
    verifyEntry: async (entry) => {
      const root = config.media.roots.find((item) => item.id === entry.rootId);
      if (!root) return { ok: false, status: "failed", reason: "UNKNOWN_ROOT", message: "媒体库已经不在配置里。" };
      return verifyCleanupEntry({
        config,
        root,
        entry,
        downloadState: downloadStateRef.current,
        lstat,
        realpath,
      });
    },
    removeFile: (filePath) => removeFile(filePath, { force: false }),
    onEntryRemoved: async (entry) => {
      store.deleteMediaScanEntry(entry.rootId, entry.relativePath);
    },
  });
}

test("端到端：列出 → prepare → 删除 → 清单收敛", async (t) => {
  const { mediaRootPath, store } = await createIsolatedRoot(t);
  await writeEntryFile(mediaRootPath, "show/a.rar", "archive-a");
  await writeEntryFile(mediaRootPath, "show/behind the scenes/b.jpg", "art-b");
  await commitInventory(store, mediaRootPath, "root", ["show/a.rar", "show/behind the scenes/b.jpg"], {
    categoryOf: (relativePath) => relativePath.includes("behind the scenes") ? "metadata-material" : "archive",
  });
  const config = { media: { roots: [{ id: "root", label: "Root", path: mediaRootPath, source: "local" }] } };
  const downloadState = { readable: true, activePaths: [], rootPathById: new Map([["root", mediaRootPath]]) };

  const inventory = await buildCleanupInventory({ config, store, downloadState });
  assert.equal(inventory.page.total, 2);
  assert.equal(inventory.summary.suggested.count, 1);

  const commits = store.loadMediaScanRootCommits();
  const selection = resolveCleanupSelection({
    store,
    commits,
    rootIds: ["root"],
    selection: { mode: "query", filter: { category: "metadata-material", rootIds: [], query: "", sort: "size-desc" }, excluded: [] },
    downloadState,
  });
  assert.equal(selection.length, 1);
  assert.equal(selection[0].relativePath, "show/behind the scenes/b.jpg");

  const prepared = summarizeCleanupSelection(selection);
  assert.equal(prepared.count, 1);
  assert.deepEqual(prepared.riskyCategories, []);
  assert.equal(prepared.samples[0].name, "b.jpg");

  const controller = createController({ store, config });
  const result = await controller.start({ confirmationId: "c1", inventoryId: inventory.inventoryId, items: selection });
  assert.equal(result.result.deleted, 1);
  assert.equal(result.result.failedItems.length, 0);
  await assert.rejects(stat(path.join(mediaRootPath, "show/behind the scenes/b.jpg")), /ENOENT/);

  const after = await buildCleanupInventory({ config, store, downloadState });
  assert.equal(after.page.total, 1, "删除后清单要立刻收敛");
  assert.equal(after.summary.count, 1);
});

test("query 选择里的追加项与条件结果取并集，排除项仍然优先", async (t) => {
  const { mediaRootPath, store } = await createIsolatedRoot(t);
  await writeEntryFile(mediaRootPath, "show/fanart.jpg", "art");
  await writeEntryFile(mediaRootPath, "show/extra.rar", "archive");
  await writeEntryFile(mediaRootPath, "show/skip.rar", "archive");
  await commitInventory(store, mediaRootPath, "root", ["show/fanart.jpg", "show/extra.rar", "show/skip.rar"], {
    categoryOf: (relativePath) => (relativePath.endsWith(".jpg") ? "metadata-material" : "archive"),
  });
  const commits = store.loadMediaScanRootCommits();
  const downloadState = { readable: true, activePaths: [], rootPathById: new Map([["root", mediaRootPath]]) };

  const selection = resolveCleanupSelection({
    store,
    commits,
    rootIds: ["root"],
    downloadState,
    selection: {
      mode: "query",
      filter: { category: "metadata-material", rootIds: [], query: "", sort: "size-desc" },
      excluded: [{ rootId: "root", relativePath: "show/skip.rar" }],
      included: [
        { rootId: "root", relativePath: "show/extra.rar" },
        // 排除项不会被追加项救回来（客户端取消过的行必须保持取消）
        { rootId: "root", relativePath: "show/skip.rar" },
        // 清单里没有的行（文件已消失 / 伪造身份）直接忽略
        { rootId: "root", relativePath: "show/ghost.rar" },
      ],
    },
  });
  assert.deepEqual(
    selection.map((item) => item.relativePath),
    ["show/fanart.jpg", "show/extra.rar"],
    "条件命中 + 追加项，排除项和幽灵项都不进来",
  );
  assert.equal(summarizeCleanupSelection(selection).count, 2);

  // 旧客户端（没有 included 字段）仍然照常工作
  const legacy = resolveCleanupSelection({
    store,
    commits,
    rootIds: ["root"],
    downloadState,
    selection: { mode: "query", filter: { category: "", rootIds: [], query: "", sort: "size-desc" }, excluded: [] },
  });
  assert.equal(legacy.length, 3);
});

test("拒绝受保护文件：库内影片、在用封面、.nfo、.srt", async (t) => {
  const { mediaRootPath, store } = await createIsolatedRoot(t);
  // 真库内影片必须是 ≥50 MiB 的白名单视频：小文件本来就该进清理清单。
  const moviePath = path.join(mediaRootPath, "show", "movie.mp4");
  await writeFile(moviePath, "");
  await truncate(moviePath, 51 * MiB);
  const big = await stat(moviePath);
  await writeEntryFile(mediaRootPath, "show/movie-poster.jpg", "poster");
  await writeEntryFile(mediaRootPath, "show/movie.nfo", "<movie/>");
  await writeEntryFile(mediaRootPath, "show/movie.srt", "1");
  const config = { media: { roots: [{ id: "root", label: "Root", path: mediaRootPath, source: "local" }] } };
  const downloadState = { readable: true, activePaths: [], rootPathById: new Map([["root", mediaRootPath]]) };

  // 即使有人伪造清单行指向受保护文件，删除前重算也要拒绝。
  for (const relativePath of ["show/movie.mp4", "show/movie-poster.jpg", "show/movie.nfo", "show/movie.srt"]) {
    const targetStat = await stat(path.join(mediaRootPath, ...relativePath.split("/")));
    const verdict = await verifyCleanupEntry({
      config,
      root: config.media.roots[0],
      entry: {
        rootId: "root",
        relativePath,
        size: targetStat.size,
        lastModified: Math.round(targetStat.mtimeMs),
        category: "archive",
      },
      downloadState,
      lstat,
      realpath,
    });
    assert.equal(verdict.ok, false, `${relativePath} 不该被允许删除`);
    assert.equal(verdict.reason, "PROTECTED", `${relativePath} 的拒绝理由`);
  }
  void big;
  void store;
});

test("拒绝目录、符号链接与路径逃逸", async (t) => {
  const { base, mediaRootPath } = await createIsolatedRoot(t);
  await mkdir(path.join(mediaRootPath, "show", "subdir"), { recursive: true });
  await writeEntryFile(mediaRootPath, "show/target.rar", "target");
  await writeFile(path.join(base, "outside.txt"), "outside", "utf8");
  const linkPath = path.join(mediaRootPath, "show", "link.txt");
  try {
    await symlink(path.join(base, "outside.txt"), linkPath);
  } catch {
    // Windows 上无权限创建符号链接时跳过链接用例，其余断言照跑。
  }
  const config = { media: { roots: [{ id: "root", label: "Root", path: mediaRootPath, source: "local" }] } };
  const downloadState = { readable: true, activePaths: [], rootPathById: new Map([["root", mediaRootPath]]) };
  const verify = (relativePath, overrides = {}) => verifyCleanupEntry({
    config,
    root: config.media.roots[0],
    entry: { rootId: "root", relativePath, size: 0, lastModified: 0, category: "archive", ...overrides },
    downloadState,
    lstat,
    realpath,
  });

  const directoryVerdict = await verify("show/subdir");
  assert.equal(directoryVerdict.ok, false);
  assert.equal(directoryVerdict.reason, "NOT_A_FILE");

  for (const escape of ["../outside.txt", "show/../../outside.txt", "C:\\Windows\\system.ini", "/etc/passwd"]) {
    const verdict = await verify(escape);
    assert.equal(verdict.ok, false, `${escape} 不该通过校验`);
    assert.ok(["INVALID_PATH", "OUTSIDE_ROOT"].includes(verdict.reason), `${escape} 的拒绝理由：${verdict.reason}`);
  }

  const linkStat = await lstat(linkPath).catch(() => null);
  if (linkStat?.isSymbolicLink()) {
    const verdict = await verify("show/link.txt");
    assert.equal(verdict.ok, false);
    assert.equal(verdict.reason, "SYMLINK");
  }
});

test("空文件夹仅在仍为空且身份未变化时允许清理", async (t) => {
  const { mediaRootPath } = await createIsolatedRoot(t);
  const emptyPath = path.join(mediaRootPath, "show", "empty");
  await mkdir(emptyPath);
  const emptyStat = await stat(emptyPath);
  const root = { id: "root", label: "Root", path: mediaRootPath, source: "local" };
  const entry = {
    rootId: "root",
    relativePath: "show/empty",
    name: "empty",
    size: 0,
    lastModified: Math.round(emptyStat.mtimeMs),
    category: "empty-directory",
    entryKind: "directory",
  };

  const allowed = await verifyCleanupEntry({ root, entry, lstat, realpath });
  assert.equal(allowed.ok, true);
  assert.equal(allowed.entryKind, "directory");

  await writeFile(path.join(emptyPath, "new.txt"), "new", "utf8");
  const blocked = await verifyCleanupEntry({ root, entry, lstat, realpath });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.reason, "DIRECTORY_NOT_EMPTY");
});

test("文件身份变化（size/mtime 与扫描不一致）被拒绝并要求重扫", async (t) => {
  const { mediaRootPath } = await createIsolatedRoot(t);
  const fileStat = await writeEntryFile(mediaRootPath, "show/changing.rar", "original");
  const config = { media: { roots: [{ id: "root", label: "Root", path: mediaRootPath, source: "local" }] } };
  const downloadState = { readable: true, activePaths: [], rootPathById: new Map([["root", mediaRootPath]]) };

  const changed = await verifyCleanupEntry({
    config,
    root: config.media.roots[0],
    entry: { rootId: "root", relativePath: "show/changing.rar", size: fileStat.size + 1, lastModified: Math.round(fileStat.mtimeMs), category: "archive" },
    downloadState,
    lstat,
    realpath,
  });
  assert.equal(changed.ok, false);
  assert.equal(changed.status, "changed");
  assert.equal(changed.reason, "IDENTITY_CHANGED");

  // mtime 变了也算身份变化
  const future = new Date(Date.now() + 60_000);
  await utimes(path.join(mediaRootPath, "show", "changing.rar"), future, future);
  const touched = await verifyCleanupEntry({
    config,
    root: config.media.roots[0],
    entry: { rootId: "root", relativePath: "show/changing.rar", size: fileStat.size, lastModified: Math.round(fileStat.mtimeMs), category: "archive" },
    downloadState,
    lstat,
    realpath,
  });
  assert.equal(touched.ok, false);
  assert.equal(touched.status, "changed");
});

test("进行中下载拒绝删除；下载监控不可读时下载临时后缀也拒绝（fail closed）", async (t) => {
  const { mediaRootPath } = await createIsolatedRoot(t);
  await writeEntryFile(mediaRootPath, "show/movie.mp4.bt.xltd", "partial");
  const otherPath = path.join(mediaRootPath, "show", "other.mp4.bt.xltd");
  await writeEntryFile(mediaRootPath, "show/other.mp4.bt.xltd", "partial-2");
  const otherStat = await stat(otherPath);
  const config = { media: { roots: [{ id: "root", label: "Root", path: mediaRootPath, source: "local" }] } };

  const activeDownloadState = {
    readable: true,
    activePaths: [`${mediaRootPath.replace(/\\/g, "/")}/show/movie.mp4`.toLowerCase()],
    rootPathById: new Map([["root", mediaRootPath]]),
  };
  const verify = async (downloadState, relativePath) => {
    const targetStat = await stat(path.join(mediaRootPath, ...relativePath.split("/")));
    return verifyCleanupEntry({
      config,
      root: config.media.roots[0],
      entry: {
        rootId: "root",
        relativePath,
        size: targetStat.size,
        lastModified: Math.round(targetStat.mtimeMs),
        category: "ephemeral-download",
      },
      downloadState,
      lstat,
      realpath,
    });
  };

  const active = await verify(activeDownloadState, "show/movie.mp4.bt.xltd");
  assert.equal(active.ok, false);
  assert.equal(active.reason, "ACTIVE_DOWNLOAD");

  const idle = await verify(activeDownloadState, "show/other.mp4.bt.xltd");
  assert.equal(idle.ok, true, "没命中活动任务时允许删除残留");
  void otherStat;

  const unreadable = await verify({ readable: false, reason: "notReadable", activePaths: [], rootPathById: new Map() }, "show/other.mp4.bt.xltd");
  assert.equal(unreadable.ok, false, "监控不可读时不能把「没查到任务」当成「任务已结束」");
  assert.match(unreadable.message, /读不到下载任务状态/);
});

test("inventoryId 绑定配置根与成功 runId，过期即冲突", async (t) => {
  const { mediaRootPath, store } = await createIsolatedRoot(t);
  await writeEntryFile(mediaRootPath, "show/a.rar", "a");
  await commitInventory(store, mediaRootPath, "root", ["show/a.rar"]);
  const config = { media: { roots: [{ id: "root", label: "Root", path: mediaRootPath, source: "local" }] } };
  const downloadState = { readable: true, activePaths: [], rootPathById: new Map() };
  const inventory = await buildCleanupInventory({ config, store, downloadState });

  assert.ok(parseInventoryId(inventory.inventoryId));
  assert.equal(matchesInventoryId(inventory.inventoryId, { rootIds: ["root"], commits: store.loadMediaScanRootCommits() }), true);
  assert.equal(matchesInventoryId(inventory.inventoryId, { rootIds: ["root", "extra"], commits: store.loadMediaScanRootCommits() }), false);
  assert.equal(matchesInventoryId("garbage", { rootIds: ["root"], commits: store.loadMediaScanRootCommits() }), false);

  // 换了一轮扫描（新 runId）之后，旧 inventoryId 必须失效
  await commitInventory(store, mediaRootPath, "root", ["show/a.rar"], { runSuffix: "-2" });
  assert.equal(
    matchesInventoryId(inventory.inventoryId, { rootIds: ["root"], commits: store.loadMediaScanRootCommits() }),
    false,
    "新扫描之后旧 inventoryId 必须失效",
  );
});

test("确认快照一次消费、可释放、过期失效", () => {
  let clock = 1000;
  const confirmations = createCleanupConfirmationStore({ ttlMs: 100, now: () => clock });
  const id = confirmations.create({ inventoryId: "inv", items: [{ rootId: "root", relativePath: "a.rar" }] });
  assert.equal(confirmations.read(id)?.inventoryId, "inv");
  assert.ok(confirmations.consume(id));
  assert.equal(confirmations.consume(id), null, "同一个确认不能被消费两次");
  confirmations.release(id);
  assert.ok(confirmations.consume(id), "启动失败后要能还回去");
  clock += 200;
  assert.equal(confirmations.read(id), null, "过期确认要失效");
});

test("取消不记失败，已消失算已清理，失败项留在结果里可重试", async (t) => {
  const { mediaRootPath, store } = await createIsolatedRoot(t);
  await writeEntryFile(mediaRootPath, "show/gone.rar", "gone");
  await writeEntryFile(mediaRootPath, "show/keep.rar", "keep");
  const config = { media: { roots: [{ id: "root", label: "Root", path: mediaRootPath, source: "local" }] } };
  const downloadState = { readable: true, activePaths: [], rootPathById: new Map([["root", mediaRootPath]]) };

  const goneStat = await stat(path.join(mediaRootPath, "show", "gone.rar"));
  const keepStat = await stat(path.join(mediaRootPath, "show", "keep.rar"));
  // 先手动删掉 gone.rar，模拟「扫描后被用户手动删了」
  await rm(path.join(mediaRootPath, "show", "gone.rar"));

  const items = [
    { rootId: "root", relativePath: "show/gone.rar", name: "gone.rar", size: goneStat.size, lastModified: Math.round(goneStat.mtimeMs), category: "archive" },
    { rootId: "root", relativePath: "show/keep.rar", name: "keep.rar", size: keepStat.size, lastModified: Math.round(keepStat.mtimeMs), category: "archive" },
  ];
  const controller = createController({ store, config });
  const result = await controller.start({ confirmationId: "c1", inventoryId: "inv", items });
  assert.equal(result.result.missing, 1, "已消失按已清理计");
  assert.equal(result.result.deleted, 1);
  assert.equal(result.result.failedItems.length, 0);
  assert.equal(result.status, "completed");

  // 失败项重试：把文件重新造出来，但身份故意对不上 → 记为身份变化失败
  await writeEntryFile(mediaRootPath, "show/retry.rar", "retry");
  const retryStat = await stat(path.join(mediaRootPath, "show", "retry.rar"));
  const failing = createController({
    store,
    config,
    downloadStateRef: { current: downloadState },
  });
  const failingItems = [{
    rootId: "root",
    relativePath: "show/retry.rar",
    name: "retry.rar",
    size: retryStat.size + 5,
    lastModified: Math.round(retryStat.mtimeMs),
    category: "archive",
  }];
  const failedResult = await failing.start({ confirmationId: "c2", inventoryId: "inv", items: failingItems });
  assert.equal(failedResult.result.failedItems.length, 1);
  assert.equal(failedResult.result.failedItems[0].reason, "IDENTITY_CHANGED");
  assert.match(failedResult.result.failedItems[0].message, /重新扫描/);

  const retryAgain = await failing.start({
    confirmationId: "c3",
    inventoryId: "inv",
    items: [{ ...failingItems[0], size: retryStat.size }],
  });
  assert.equal(retryAgain.result.deleted, 1, "修正身份后重试成功");
});

test("同一时刻只有一个任务，暂停后不再领新一批，取消后未开始项丢弃", async (t) => {
  const { mediaRootPath, store } = await createIsolatedRoot(t);
  const names = Array.from({ length: 12 }, (_value, index) => `show/file-${index}.rar`);
  for (const name of names) await writeEntryFile(mediaRootPath, name, "x");
  const config = { media: { roots: [{ id: "root", label: "Root", path: mediaRootPath, source: "local" }] } };

  const items = [];
  for (const name of names) {
    const fileStat = await stat(path.join(mediaRootPath, ...name.split("/")));
    items.push({
      rootId: "root",
      relativePath: name,
      name: name.split("/").pop(),
      size: fileStat.size,
      lastModified: Math.round(fileStat.mtimeMs),
      category: "archive",
    });
  }

  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  let started = 0;
  const controller = createCleanupTaskController({
    verifyEntry: async (entry) => {
      started += 1;
      if (started === 1) await gate;
      return { ok: true, absolutePath: path.join(mediaRootPath, ...entry.relativePath.split("/")) };
    },
    removeFile: () => Promise.resolve(),
    concurrency: 2,
  });
  const taskEvents = [];
  controller.subscribe((event) => taskEvents.push(event.type));

  const runPromise = controller.start({ confirmationId: "c1", inventoryId: "inv", items });
  let runSettled = false;
  void runPromise.then(() => { runSettled = true; });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(controller.isRunning(), true);
  await assert.rejects(
    controller.start({ confirmationId: "c2", inventoryId: "inv", items: [] }),
    /已经有一个清理任务在进行中/,
  );

  controller.pause();
  assert.equal(controller.getState().status, "paused");
  release();
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
  const paused = controller.getState();
  assert.equal(paused.status, "paused");
  assert.equal(runSettled, false, "暂停只停取新文件，原任务订阅必须保持到最终结束");
  const doneAtPause = paused.done;

  controller.resume();
  await runPromise;
  const finished = controller.getState(true);
  assert.equal(finished.status, "completed");
  assert.equal(finished.done, items.length, "继续后要接着跑完剩余项");
  assert.equal(started, items.length, "继续不能从头重复处理暂停前已领取的文件");
  assert.equal(runSettled, true);
  assert.equal(taskEvents.at(-1), "done", "继续后原订阅应收到最终完成事件");

  const pausedCancellation = createCleanupTaskController({
    verifyEntry: async () => {
      await new Promise((resolve) => setImmediate(resolve));
      return { ok: true, absolutePath: "unused" };
    },
    removeFile: () => Promise.resolve(),
    concurrency: 1,
  });
  const pausedPromise = pausedCancellation.start({ confirmationId: "c-paused", inventoryId: "inv", items });
  pausedCancellation.pause();
  await new Promise((resolve) => setImmediate(resolve));
  pausedCancellation.cancel();
  const cancelledWhilePaused = await pausedPromise;
  assert.equal(cancelledWhilePaused.status, "completed", "暂停态取消也必须自行收尾");
  assert.equal(cancelledWhilePaused.result.aborted, true);

  // 取消：abort 之后未开始项丢弃，结果标 aborted，失败数为 0
  const cancelling = createCleanupTaskController({
    verifyEntry: async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      return { ok: true, absolutePath: "unused" };
    },
    removeFile: () => Promise.resolve(),
    concurrency: 1,
  });
  const cancelPromise = cancelling.start({ confirmationId: "c3", inventoryId: "inv", items });
  cancelling.cancel();
  const cancelled = await cancelPromise;
  assert.equal(cancelled.result.aborted, true);
  assert.equal(cancelled.result.failedItems.length, 0, "取消不能记成失败");
});

test("服务重启把未完成任务标成 interrupted 而不是失败", () => {
  const controller = createCleanupTaskController({
    verifyEntry: async () => ({ ok: true, absolutePath: "unused" }),
    removeFile: () => Promise.resolve(),
  });
  controller.markInterrupted();
  assert.equal(controller.getState().status, "idle");
});

test("interrupted 任务必须真的停下删除协程，不能只改状态字", async () => {
  const items = [
    { rootId: "root", relativePath: "a.mkv", name: "a.mkv", size: 1, category: "archive" },
    { rootId: "root", relativePath: "b.mkv", name: "b.mkv", size: 1, category: "archive" },
    { rootId: "root", relativePath: "c.mkv", name: "c.mkv", size: 1, category: "archive" },
  ];
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const removed = [];
  const controller = createCleanupTaskController({
    verifyEntry: async (entry) => {
      if (entry.relativePath === "b.mkv") await gate;
      return { ok: true, absolutePath: `C:/unused/${entry.name}` };
    },
    removeFile: async (filePath) => { removed.push(filePath); },
    concurrency: 1,
  });

  const runPromise = controller.start({ confirmationId: "c-interrupt", inventoryId: "inv", items });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(controller.isRunning(), true);

  controller.markInterrupted();
  const interrupted = controller.getState();
  assert.equal(interrupted.status, "completed");
  assert.equal(interrupted.result.aborted, true);
  assert.match(interrupted.error, /中断/);
  assert.equal(controller.isRunning(), false);

  // 放行在途那一个：它跑完是允许的，但后面的条目绝不能再被领取删除。
  // 修复前这里会继续把 b、c 一起删掉。
  release();
  await runPromise;
  assert.deepEqual(removed, ["C:/unused/a.mkv"], "中断后不得再领取并删除剩余条目");
});
