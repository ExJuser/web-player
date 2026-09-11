import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";

import {
  cleanThunderString,
  createThunderDownloadMonitor,
  findOwningMediaRoot,
  mapThunderTaskState,
  normalizeThunderRelativePath,
} from "../server/thunderDownloadMonitor.mjs";

const largeVideoSize = 100 * 1024 * 1024;

function createDatabase({ tasks = [], btFiles = [], error = null } = {}) {
  const queries = [];
  return {
    queries,
    prepare(sql) {
      queries.push(sql);
      return {
        all() {
          if (error) throw error;
          if (sql.includes("sqlite_master")) return [{ name: "TaskBase" }, { name: "BtFile" }];
          if (sql.includes("FROM TaskBase")) return tasks;
          if (sql.includes("FROM BtFile")) return btFiles;
          throw new Error(`Unexpected fixture query: ${sql}`);
        },
      };
    },
    close() {},
  };
}

function createMonitor({ database, statFile, onCompleted, now } = {}) {
  return createThunderDownloadMonitor({
    databaseFactory: () => database ?? createDatabase(),
    taskDbPathResolver: async () => "fixture-task-db.dat",
    statFile,
    onCompleted,
    now,
    logger: { warn() {} },
  });
}

function createRoot(rootPath, overrides = {}) {
  return {
    id: "library-a",
    label: "待整理",
    path: rootPath,
    source: "local",
    ...overrides,
  };
}

test("cleans NUL characters and rejects unsafe relative paths", () => {
  assert.equal(cleanThunderString("  movie.mp4\0  "), "movie.mp4");
  assert.equal(normalizeThunderRelativePath("folder\\movie.mp4\0", ""), "folder/movie.mp4");
  assert.equal(normalizeThunderRelativePath("folder", "../outside.mp4"), "");
  assert.equal(normalizeThunderRelativePath("C:\\outside", "movie.mp4"), "");
});

test("matches the most specific media root without confusing path prefixes", () => {
  const rootPath = path.resolve("fixture-media");
  const nestedRootPath = path.join(rootPath, "nested");
  const roots = [createRoot(rootPath), createRoot(nestedRootPath, { id: "library-nested", label: "嵌套" })];
  const nested = findOwningMediaRoot(path.join(nestedRootPath, "movie.mp4"), roots);
  assert.equal(nested.root.id, "library-nested");
  assert.equal(nested.relativePath, "movie.mp4");
  assert.equal(findOwningMediaRoot(`${rootPath}-sibling${path.sep}movie.mp4`, roots), null);
});

test("maps known and unknown task states without treating unknown states as complete", () => {
  assert.equal(mapThunderTaskState({ status: 5, receivedBytes: 1, totalBytes: 10 }), "downloading");
  assert.equal(mapThunderTaskState({ status: 3, receivedBytes: 1, totalBytes: 10 }), "paused");
  assert.equal(mapThunderTaskState({ status: 7, receivedBytes: 1, totalBytes: 10 }), "failed");
  assert.equal(mapThunderTaskState({ status: 99, receivedBytes: 0, totalBytes: 10 }), "queued");
  assert.equal(mapThunderTaskState({ status: 99, receivedBytes: 1, totalBytes: 10 }), "downloading");
});

test("lists a normal task with real received progress and sampled speed", async () => {
  const rootPath = path.resolve("fixture-normal");
  const database = createDatabase({
    tasks: [{
      TaskId: 10,
      Type: 1,
      Status: 5,
      SavePath: `${rootPath}\0`,
      TotalReceiveValidSize: largeVideoSize / 2,
      ResourceSize: largeVideoSize,
      CompletionTime: 0,
      Name: "movie.mp4",
    }],
  });
  const monitor = createMonitor({ database });
  const roots = [createRoot(rootPath)];
  const first = await monitor.listMediaDownloads({ roots, sampledAt: 1_000 });
  assert.equal(first.available, true);
  assert.equal(first.items[0].id, "thunder:10:0");
  assert.equal(first.items[0].relativePath, "movie.mp4");
  assert.equal(first.items[0].progress, 0.5);
  assert.equal(first.items[0].speedBytesPerSecond, null);

  database.prepare = (sql) => ({
    all() {
      if (sql.includes("sqlite_master")) return [{ name: "TaskBase" }, { name: "BtFile" }];
      if (sql.includes("FROM TaskBase")) return [{
        TaskId: 10,
        Type: 1,
        Status: 5,
        SavePath: rootPath,
        TotalReceiveValidSize: largeVideoSize * 0.6,
        ResourceSize: largeVideoSize,
        CompletionTime: 0,
        Name: "movie.mp4",
      }];
      if (sql.includes("FROM BtFile")) return [];
      return [];
    },
  });
  const second = await monitor.listMediaDownloads({ roots, sampledAt: 2_000 });
  assert.equal(second.items[0].receivedBytes, largeVideoSize * 0.6);
  assert.equal(second.items[0].speedBytesPerSecond, largeVideoSize * 0.1);
  assert.equal(second.items[0].etaSeconds, 4);
  assert.ok(database.queries.every((query) => !/\b(?:Url|ReferenceUrl|Cid|Gcid|Tracker|Cookie)\b/iu.test(query)));
});

test("splits BT tasks and keeps only selected eligible video files in the owning root", async () => {
  const rootPath = path.resolve("fixture-bt");
  const database = createDatabase({
    tasks: [{
      TaskId: 11,
      Type: 2,
      Status: 5,
      SavePath: rootPath,
      TotalReceiveValidSize: largeVideoSize,
      ResourceSize: largeVideoSize,
      CompletionTime: 0,
      Name: "ignored-task-name",
    }],
    btFiles: [
      { BtTaskId: 11, FileIndex: 0, Status: 5, Download: 1, FilePath: "folder", FileName: "selected.mp4.bt.xltd", FileSize: largeVideoSize, ReceivedSize: 25 * 1024 * 1024 },
      { BtTaskId: 11, FileIndex: 1, Status: 5, Download: 0, FilePath: "folder", FileName: "not-selected.mp4", FileSize: largeVideoSize, ReceivedSize: largeVideoSize },
      { BtTaskId: 11, FileIndex: 2, Status: 5, Download: 1, FilePath: "folder", FileName: "readme.txt", FileSize: largeVideoSize, ReceivedSize: 0 },
      { BtTaskId: 11, FileIndex: 3, Status: 5, Download: 1, FilePath: "../outside", FileName: "outside.mp4", FileSize: largeVideoSize, ReceivedSize: 0 },
    ],
  });
  const result = await createMonitor({ database }).listMediaDownloads({ roots: [createRoot(rootPath)], sampledAt: 1_000 });
  assert.deepEqual(result.items.map((item) => item.relativePath), ["folder/selected.mp4"]);
  assert.equal(result.items[0].receivedBytes, 25 * 1024 * 1024);
});

test("returns finishing until the final file is stable for two three-second samples", async () => {
  const rootPath = path.resolve("fixture-finish");
  const database = createDatabase({
    tasks: [{
      TaskId: 12,
      Type: 1,
      Status: 8,
      SavePath: rootPath,
      TotalReceiveValidSize: largeVideoSize,
      ResourceSize: largeVideoSize,
      CompletionTime: 1,
      Name: "finished.mp4",
    }],
  });
  const completed = [];
  const monitor = createMonitor({
    database,
    statFile: async () => ({ size: largeVideoSize, mtimeMs: 123 }),
    onCompleted: async (rootId) => completed.push(rootId),
  });
  const roots = [createRoot(rootPath)];
  assert.equal((await monitor.listMediaDownloads({ roots, sampledAt: 0 })).items[0].state, "finishing");
  assert.equal((await monitor.listMediaDownloads({ roots, sampledAt: 2_000 })).items[0].state, "finishing");
  const third = await monitor.listMediaDownloads({ roots, sampledAt: 4_000 });
  assert.deepEqual(third.items, []);
  assert.deepEqual(completed, ["library-a"]);
});

test("keeps a completed task visible as unconfirmed instead of silently dropping it", async () => {
  const rootPath = path.resolve("fixture-deleted-finish");
  const database = createDatabase({
    tasks: [{
      TaskId: 15,
      Type: 1,
      Status: 8,
      SavePath: rootPath,
      TotalReceiveValidSize: largeVideoSize,
      ResourceSize: largeVideoSize,
      CompletionTime: 1,
      Name: "deleted.mp4",
    }],
  });
  const completed = [];
  const monitor = createMonitor({
    database,
    statFile: async () => { throw Object.assign(new Error("Missing file"), { code: "ENOENT" }); },
    onCompleted: async (rootId) => completed.push(rootId),
  });
  const roots = [createRoot(rootPath)];

  assert.equal((await monitor.listMediaDownloads({ roots, sampledAt: 0 })).items[0].state, "finishing");
  assert.deepEqual((await monitor.listMediaDownloads({ roots, sampledAt: 29_999 })).items.map((item) => item.id), ["thunder:15:0"]);

  // 宽限期结束后不能凭空消失：条目要留下来说明"没能确认文件"，并带上原因与实际路径，
  // 否则用户看到的就是"下载完成了，任务列表没影，媒体库里也没有"。
  const afterTimeout = await monitor.listMediaDownloads({ roots, sampledAt: 30_000 });
  assert.equal(afterTimeout.items.length, 1, "超时后条目必须保留");
  assert.equal(afterTimeout.items[0].state, "unconfirmed");
  assert.equal(afterTimeout.items[0].notice.code, "missing");
  assert.ok(afterTimeout.items[0].notice.path.endsWith("deleted.mp4"));
  assert.deepEqual(completed, [], "没确认到文件就不该刷新媒体库");
  assert.equal((await monitor.listMediaDownloads({ roots, sampledAt: 60_000 })).items[0].state, "unconfirmed");
});

test("stops waiting once the missing file finally lands so it can still be imported", async () => {
  const rootPath = path.resolve("fixture-late-finish");
  const database = createDatabase({
    tasks: [{
      TaskId: 17,
      Type: 1,
      Status: 8,
      SavePath: rootPath,
      TotalReceiveValidSize: largeVideoSize,
      ResourceSize: largeVideoSize,
      CompletionTime: 1,
      Name: "late.mp4",
    }],
  });
  let fileExists = false;
  const completed = [];
  const monitor = createMonitor({
    database,
    statFile: async () => {
      if (!fileExists) throw Object.assign(new Error("Missing file"), { code: "ENOENT" });
      return { size: largeVideoSize, mtimeMs: 500 };
    },
    onCompleted: async (rootId) => completed.push(rootId),
  });
  const roots = [createRoot(rootPath)];

  assert.equal((await monitor.listMediaDownloads({ roots, sampledAt: 0 })).items[0].state, "finishing");
  assert.equal((await monitor.listMediaDownloads({ roots, sampledAt: 60_000 })).items[0].state, "unconfirmed");

  // 文件稍后才出现：之前"永久标已确认"的实现会让它再也不会被接进媒体库。
  fileExists = true;
  assert.equal((await monitor.listMediaDownloads({ roots, sampledAt: 61_000 })).items[0].state, "finishing");
  const confirmed = await monitor.listMediaDownloads({ roots, sampledAt: 65_000 });
  assert.deepEqual(confirmed.items, [], "文件稳定后条目才该消失");
  assert.deepEqual(completed, ["library-a"], "确认到文件后要刷新媒体库");
});

test("labels a landed but ineligible file instead of pretending it was imported", async () => {
  const rootPath = path.resolve("fixture-small-finish");
  const database = createDatabase({
    tasks: [{
      TaskId: 18,
      Type: 1,
      Status: 8,
      SavePath: rootPath,
      TotalReceiveValidSize: largeVideoSize,
      ResourceSize: largeVideoSize,
      CompletionTime: 1,
      Name: "tiny.mp4",
    }],
  });
  const monitor = createMonitor({
    database,
    // 文件确实存在，但小于入库下限（50MB）。
    statFile: async () => ({ size: 1024, mtimeMs: 500 }),
  });
  const roots = [createRoot(rootPath)];

  assert.equal((await monitor.listMediaDownloads({ roots, sampledAt: 0 })).items[0].state, "finishing");
  const result = await monitor.listMediaDownloads({ roots, sampledAt: 30_000 });
  assert.equal(result.items[0].state, "unconfirmed");
  assert.equal(result.items[0].notice.code, "ineligible");
  assert.equal(result.items[0].notice.sizeBytes, 1024);
});

test("keeps missing-file tracking valid after the Thunder task record disappears", async () => {
  const rootPath = path.resolve("fixture-removed-task");
  const database = createDatabase({
    tasks: [{
      TaskId: 16,
      Type: 1,
      Status: 8,
      SavePath: rootPath,
      TotalReceiveValidSize: largeVideoSize,
      ResourceSize: largeVideoSize,
      CompletionTime: 1,
      Name: "removed.mp4",
    }],
  });
  const monitor = createMonitor({
    database,
    statFile: async () => { throw Object.assign(new Error("Missing file"), { code: "ENOENT" }); },
  });
  const roots = [createRoot(rootPath)];

  assert.equal((await monitor.listMediaDownloads({ roots, sampledAt: 0 })).items.length, 1);
  database.prepare = (sql) => ({
    all() {
      if (sql.includes("sqlite_master")) return [{ name: "TaskBase" }, { name: "BtFile" }];
      return [];
    },
  });
  const result = await monitor.listMediaDownloads({ roots, sampledAt: 30_000 });
  assert.equal(result.available, true);
  assert.deepEqual(result.items, []);
});

test("confirms completed BT videos inside the task-name directory and refreshes only once", async () => {
  const rootPath = path.resolve("fixture-bt-completed");
  const finalPath = path.join(rootPath, "task-folder", "movie.mp4");
  const database = createDatabase({
    tasks: [{ TaskId: 14, Status: 8, SavePath: `${rootPath}\0`, Name: "task-folder\0", CompletionTime: 1 }],
    btFiles: [{ BtTaskId: 14, FileIndex: 0, Status: 3, Download: 1, FilePath: "\0", FileName: "movie.mp4\0", FileSize: largeVideoSize, ReceivedSize: largeVideoSize }],
  });
  const completed = [];
  const monitor = createMonitor({
    database,
    statFile: async (filePath) => {
      if (filePath !== finalPath) throw Object.assign(new Error("Missing file"), { code: "ENOENT" });
      return { size: largeVideoSize, mtimeMs: 123 };
    },
    onCompleted: async (rootId) => completed.push(rootId),
  });
  const roots = [createRoot(rootPath)];
  const first = await monitor.listMediaDownloads({ roots, sampledAt: 0 });
  assert.equal(first.items[0].relativePath, "task-folder/movie.mp4");
  assert.equal(first.items[0].state, "finishing");
  assert.deepEqual((await monitor.listMediaDownloads({ roots, sampledAt: 4_000 })).items, []);
  assert.deepEqual((await monitor.listMediaDownloads({ roots, sampledAt: 8_000 })).items, []);
  assert.deepEqual(completed, ["library-a"]);
});

test("failed downloads carry why-facts so the row can explain itself", async () => {
  const rootPath = path.resolve("fixture-failed-download");
  const database = createDatabase({
    tasks: [{
      TaskId: 19,
      Type: 1,
      Status: 7,
      SavePath: rootPath,
      TotalReceiveValidSize: largeVideoSize / 2,
      ResourceSize: largeVideoSize,
      CompletionTime: 0,
      Name: "failed.mp4",
    }],
  });
  const withFile = createMonitor({
    database,
    statFile: async () => ({ size: 2048, mtimeMs: 1 }),
  });
  const roots = [createRoot(rootPath)];

  const result = await withFile.listMediaDownloads({ roots, sampledAt: 0 });
  assert.equal(result.items[0].state, "failed");
  assert.equal(result.items[0].failureStatus, 7, "带上原始状态码，不去猜它的含义");
  assert.equal(result.items[0].existingFileSizeBytes, 2048, "磁盘上已有同名文件时要说清，用户才能手动入库");

  // 文件确实不在盘上时不能编造大小。
  const withoutFile = createMonitor({
    database,
    statFile: async () => { throw Object.assign(new Error("Missing file"), { code: "ENOENT" }); },
  });
  const missing = await withoutFile.listMediaDownloads({ roots, sampledAt: 0 });
  assert.equal(missing.items[0].state, "failed");
  assert.equal(missing.items[0].existingFileSizeBytes, null);
});

test("keeps unknown total size indeterminate and classifies database failures safely", async () => {
  const rootPath = path.resolve("fixture-unknown");
  const database = createDatabase({
    tasks: [{ TaskId: 13, Type: 1, Status: 0, SavePath: rootPath, TotalReceiveValidSize: 0, ResourceSize: 0, CompletionTime: 0, Name: "unknown.mp4" }],
  });
  const result = await createMonitor({ database }).listMediaDownloads({ roots: [createRoot(rootPath)], sampledAt: 1_000 });
  assert.equal(result.items[0].progress, null);
  assert.equal(result.items[0].totalBytes, 0);

  const unreadable = await createMonitor({ database: createDatabase({ error: Object.assign(new Error("locked"), { code: "SQLITE_BUSY" }) }) }).listMediaDownloads({ roots: [createRoot(rootPath)], sampledAt: 1_000 });
  assert.equal(unreadable.available, false);
  assert.equal(unreadable.error, "notReadable");
});
