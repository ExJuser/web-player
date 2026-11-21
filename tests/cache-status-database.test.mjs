// 本地缓存状态里的"数据库"分组：走真实的 sqlite store，
// 验证分组行数、时间戳口径，以及按分组清除时不会误删整库。
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import {
  LocalDataSqliteStore,
  databaseCacheGroupDefinitions,
  photoAlbumScanCacheGroupDefinition,
} from "../server/sqliteStorage.mjs";

async function createStore() {
  const root = await mkdtemp(path.join(tmpdir(), "web-player-db-cache-"));
  const store = new LocalDataSqliteStore({
    dataRoot: root,
    librariesRoot: path.join(root, "libraries"),
    photoAlbumsRoot: path.join(root, "photo-albums"),
    indexPath: path.join(root, "index.json"),
    globalDataPath: path.join(root, "global.json"),
  });
  await store.initialize();
  return { root, store };
}

test("database cache groups report row counts from the real tables", async () => {
  const { root, store } = await createStore();
  try {
    store.saveMediaProbeCache("root-1", "a.mp4", { size: 10, lastModified: 1000 }, { playable: true });
    store.saveMediaProbeCache("root-1", "b.mp4", { size: 20, lastModified: 2000 }, { playable: false });
    store.replaceProgressField("global", {
      v1: { currentTime: 12, duration: 60, completed: false, updatedAt: 1700000002000 },
    });
    store.startMediaScanRun({ runId: "run-1", status: "running", startedAt: 1700000003000 });

    const byId = new Map(store.createDatabaseCacheGroupStats().map((group) => [group.id, group]));
    assert.equal(byId.get("db-playback").entries, 1);
    assert.equal(byId.get("db-playback").updatedAt, 1700000002000);
    assert.equal(byId.get("db-player-settings").entries, 0);
    assert.equal(byId.get("db-timeline-markers").entries, 0);
    assert.equal(byId.get("db-media-probe").entries, 2);
    assert.equal(byId.get("db-media-scan-runs").entries, 1);
    assert.equal(byId.get("db-media-scan-runs").updatedAt, 1700000003000);
    // 已移除的刷片推荐缓存分组不应再出现。
    assert.equal(byId.has("db-recommendation-segments"), false);
    assert.equal(byId.has("db-recommendation-feedback"), false);
    // 没写过的表也要报成 0，而不是消失。
    assert.equal(byId.get("db-media-probe").entries > 0, true);

    // 分组定义必须说清"这是什么"和"能不能清"，否则界面只能给一串数字。
    for (const group of databaseCacheGroupDefinitions) {
      assert.ok(group.note, `${group.id} 缺少用途说明`);
      assert.equal(typeof group.clearable, "boolean");
    }
    const groupedTables = new Set(databaseCacheGroupDefinitions.flatMap((group) => group.tables));
    for (const table of ["player_preferences", "player_settings", "video_highlights"]) {
      assert.ok(groupedTables.has(table), `${table} 未加入本地缓存状态分组`);
    }
    assert.equal(groupedTables.has("video_edit_segments"), false, "已移除的剪辑片段表不应再出现在缓存分组");
    assert.equal(groupedTables.has("recommendation_segments"), false, "已移除的推荐片段表不应再出现在缓存分组");
  } finally {
    store.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("clearDatabaseCacheGroup deletes one group and refuses read-only groups", async () => {
  const { root, store } = await createStore();
  try {
    store.saveMediaProbeCache("root-1", "a.mp4", { size: 10, lastModified: 1000 }, { playable: true });
    store.saveMediaProbeCache("root-1", "b.mp4", { size: 20, lastModified: 2000 }, { playable: false });
    store.replaceProgressField("global", {
      v1: { currentTime: 12, duration: 60, completed: false, updatedAt: 1700000002000 },
    });

    store.clearDatabaseCacheGroup("db-media-probe");
    const afterClear = new Map(store.createDatabaseCacheGroupStats().map((group) => [group.id, group]));
    assert.equal(afterClear.get("db-media-probe").entries, 0);
    assert.equal(afterClear.get("db-playback").entries, 1, "清除一个分组不能牵连其它分组");

    assert.throws(() => store.clearDatabaseCacheGroup("db-playback"), /read-only/);
    assert.throws(() => store.clearDatabaseCacheGroup("db-does-not-exist"), /Unknown/);

    // 清完分组后数据库仍然可用：别的数据照常读写。
    store.saveMediaProbeCache("root-1", "c.mp4", { size: 30, lastModified: 3000 }, { playable: true });
    assert.equal(
      store.createDatabaseCacheGroupStats().find((group) => group.id === "db-media-probe").entries,
      1,
    );
  } finally {
    store.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("photo album scan cache group counts albums and images", async () => {
  const { root, store } = await createStore();
  try {
    store.savePhotoAlbumScanCache({
      rootId: "root-1",
      rootName: "看图",
      scannedFiles: 2,
      updatedAt: 1700000000000,
      albums: [
        {
          id: "album-1",
          title: "图集",
          relativePath: "图集",
          mediaRootId: "root-1",
          mediaRootLabel: "看图",
          coverImageUrl: "",
          imageCount: 2,
          totalSize: 20,
          updatedAt: 1700000000000,
          images: [
            { id: "a", name: "a.jpg", relativePath: "图集/a.jpg", url: "u", size: 10, lastModified: 1, mediaRootId: "root-1" },
            { id: "b", name: "b.jpg", relativePath: "图集/b.jpg", url: "u", size: 10, lastModified: 1, mediaRootId: "root-1" },
          ],
        },
      ],
    });

    const group = store
      .createDatabaseCacheGroupStats([photoAlbumScanCacheGroupDefinition])
      .find((entry) => entry.id === "db-photo-album-scan");
    assert.equal(group.entries, 1 + 1 + 2);
    assert.equal(group.clearable, true);
    const stats = store.getPhotoAlbumScanCacheStats();
    assert.equal(stats.files, 1 + 1 + 2);
    assert.equal(stats.bytes, 0, "数据库分组不估算字节数");
  } finally {
    store.close();
    await rm(root, { recursive: true, force: true });
  }
});
