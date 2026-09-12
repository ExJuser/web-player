import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  clearLocalCacheItems,
  createCacheStatus,
  createDanmakuSourcesStats,
  getPathStats,
} from "../server/cacheStatus.mjs";

test("getPathStats recursively totals files and ignores missing paths", async () => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "web-player-cache-"));
  try {
    await mkdir(path.join(tempDir, "nested"), { recursive: true });
    await writeFile(path.join(tempDir, "root.bin"), Buffer.alloc(3));
    await writeFile(path.join(tempDir, "nested", "child.bin"), Buffer.alloc(5));

    const stats = await getPathStats(tempDir);
    assert.equal(stats.bytes, 8);
    assert.equal(stats.files, 2);
    assert.equal(typeof stats.updatedAt, "number");

    assert.deepEqual(await getPathStats(path.join(tempDir, "missing")), {
      bytes: 0,
      files: 0,
      updatedAt: null,
    });
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});

test("createDanmakuSourcesStats counts only json files", async () => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "web-player-cache-"));
  try {
    await writeFile(path.join(tempDir, "a.json"), "{}");
    await writeFile(path.join(tempDir, "b.JSON"), "{}");
    await writeFile(path.join(tempDir, "note.txt"), "ignored");

    const stats = await createDanmakuSourcesStats(tempDir);
    assert.equal(stats.bytes, 4);
    assert.equal(stats.files, 2);
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});

test("createCacheStatus adds database and unclassified local data items", async () => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "web-player-cache-"));
  try {
    const knownPath = path.join(tempDir, "known");
    const otherPath = path.join(tempDir, "other.bin");
    const databasePath = path.join(tempDir, "database.sqlite");
    await mkdir(knownPath, { recursive: true });
    await writeFile(path.join(knownPath, "cache.bin"), Buffer.alloc(4));
    await writeFile(otherPath, Buffer.alloc(6));
    await writeFile(databasePath, Buffer.alloc(2));

    const status = await createCacheStatus({
      dataRoot: tempDir,
      definitions: [{ id: "known", label: "Known cache", path: knownPath, memoryBytes: 4, memoryEntries: 1 }],
      createDatabaseStatusItem: async () => ({
        id: "sqlite-database",
        label: "SQLite 数据库",
        path: databasePath,
        bytes: 2,
        files: 1,
        updatedAt: 1,
      }),
    });

    assert.equal(status.rootPath, tempDir);
    assert.equal(status.diskBytes, 12);
    assert.equal(status.memoryBytes, 4);
    assert.equal(status.totalBytes, 16);
    assert.equal(status.totalFiles, 3);
    assert.deepEqual(
      status.items.map((item) => item.id),
      ["known", "sqlite-database", "other-local-data"],
    );
    assert.equal(status.items.find((item) => item.id === "other-local-data").clearable, false);
    assert.equal(status.items.find((item) => item.id === "other-local-data").bytes, 6);
    assert.equal(status.items.find((item) => item.id === "known").memoryBytes, 4);
    assert.equal(status.items.find((item) => item.id === "known").memoryEntries, 1);
    assert.equal(status.totalFiles, 3);
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});

test("createCacheStatus keeps definitions without content so the inventory stays complete", async () => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "web-player-cache-"));
  try {
    const missingPath = path.join(tempDir, "not-created-yet");
    const status = await createCacheStatus({
      dataRoot: tempDir,
      definitions: [{ id: "ai-recaps", label: "AI 进度回顾", path: missingPath, storage: "disk", countKind: "files", note: "清除后可重新生成。" }],
    });

    const recaps = status.items.find((item) => item.id === "ai-recaps");
    assert.ok(recaps, "没有内容的缓存项也要如实列出");
    assert.equal(recaps.bytes, 0);
    assert.equal(recaps.files, 0);
    assert.equal(recaps.updatedAt, null);
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});

test("clearLocalCacheItems clears selected paths and cache entry kinds", async () => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "web-player-cache-"));
  try {
    const thumbnailsPath = path.join(tempDir, "thumbnails");
    await mkdir(thumbnailsPath, { recursive: true });
    await writeFile(path.join(thumbnailsPath, "thumb.blob"), "cached");

    const clearedKinds = [];
    const result = await clearLocalCacheItems(
      { ids: ["thumbnails", "thumbnails"] },
      {
        dataRoot: tempDir,
        createStatus: () =>
          createCacheStatus({
            dataRoot: tempDir,
            definitions: [{ id: "thumbnails", label: "Thumbnails", path: thumbnailsPath }],
          }),
        clearCacheEntriesByKinds: (kinds) => clearedKinds.push(...kinds),
      },
    );

    assert.deepEqual(result.cleared, ["thumbnails"]);
    assert.deepEqual(clearedKinds, ["thumbnail"]);
    assert.equal(await readFile(path.join(thumbnailsPath, "thumb.blob"), "utf8").catch(() => null), null);
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});

test("createCacheStatus lists database groups even when empty", async () => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "web-player-cache-"));
  try {
    const status = await createCacheStatus({
      dataRoot: tempDir,
      definitions: [],
      databaseItems: [
        {
          id: "db-playback",
          label: "播放数据",
          path: "web-player.sqlite · 8 张表",
          bytes: 0,
          files: 0,
          entries: 42,
          updatedAt: 1700000000000,
          clearable: false,
          storage: "database",
          countKind: "rows",
          note: "持久化数据，不清除。",
        },
        {
          id: "db-empty",
          label: "空分组",
          path: "web-player.sqlite · 1 张表",
          bytes: 0,
          files: 0,
          entries: 0,
          updatedAt: null,
          clearable: true,
        },
      ],
    });

    const items = status.items.filter((item) => item.id.startsWith("db-"));
    // 空分组也要列出来：否则用户看不到应用到底缓存了哪些东西。
    assert.deepEqual(items.map((item) => item.id), ["db-playback", "db-empty"]);
    assert.equal(items[0].files, 42);
    assert.equal(items[0].storage, "database");
    assert.equal(items[0].countKind, "rows");
    assert.equal(items[0].note, "持久化数据，不清除。");
    assert.equal(items[1].files, 0);
    assert.equal(status.totalFiles, 42);
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});

test("clearLocalCacheItems deletes database groups without removing the sqlite file", async () => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "web-player-cache-"));
  try {
    const databasePath = path.join(tempDir, "web-player.sqlite");
    await writeFile(databasePath, "not-a-real-database");
    let statusCalls = 0;
    const clearedGroups = [];

    const result = await clearLocalCacheItems(
      { ids: ["db-media-scan-index"] },
      {
        dataRoot: tempDir,
        createStatus: () => {
          statusCalls += 1;
          return {
            items: statusCalls === 1
              ? [{
                  id: "db-media-scan-index",
                  path: databasePath,
                  bytes: 0,
                  files: 12,
                  storage: "database",
                  countKind: "rows",
                }]
              : [{ id: "db-media-scan-index", path: databasePath, bytes: 0, files: 0, storage: "database" }],
          };
        },
        clearCacheEntriesByKinds: () => undefined,
        clearDatabaseCacheGroups: (ids) => clearedGroups.push(...ids),
      },
    );

    assert.deepEqual(clearedGroups, ["db-media-scan-index"]);
    assert.deepEqual(result.cleared, ["db-media-scan-index"]);
    // 数据库分组只有逻辑行：绝不能按 path 去 rm 数据库文件本体。
    assert.equal(await readFile(databasePath, "utf8"), "not-a-real-database");
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});

test("clearLocalCacheItems refuses unknown, read-only, and outside paths", async () => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "web-player-cache-"));
  try {
    const outsidePath = path.join(os.tmpdir(), `web-player-outside-${Date.now()}`);
    await mkdir(outsidePath, { recursive: true });

    await assert.rejects(
      () =>
        clearLocalCacheItems(
          { ids: ["missing"] },
          {
            dataRoot: tempDir,
            createStatus: () => ({ items: [] }),
            clearCacheEntriesByKinds: () => undefined,
          },
        ),
      /Unknown cache item/,
    );

    await assert.rejects(
      () =>
        clearLocalCacheItems(
          { ids: ["other-local-data"] },
          {
            dataRoot: tempDir,
            createStatus: () => ({ items: [{ id: "other-local-data", path: tempDir, clearable: false }] }),
            clearCacheEntriesByKinds: () => undefined,
          },
        ),
      /read-only/,
    );

    await assert.rejects(
      () =>
        clearLocalCacheItems(
          { ids: ["outside"] },
          {
            dataRoot: tempDir,
            createStatus: () => ({ items: [{ id: "outside", path: outsidePath }] }),
            clearCacheEntriesByKinds: () => undefined,
          },
        ),
      /outside the local data directory/,
    );

    await rm(outsidePath, { recursive: true, force: true });
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});
