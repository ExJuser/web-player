import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { LocalDataSqliteStore } from "../server/sqliteStorage.mjs";

function createStore(root) {
  const dataRoot = path.join(root, "data");
  return new LocalDataSqliteStore({
    dataRoot,
    librariesRoot: path.join(dataRoot, "libraries"),
    photoAlbumsRoot: path.join(dataRoot, "photo-albums"),
    indexPath: path.join(dataRoot, "index.json"),
    globalDataPath: path.join(dataRoot, "global.json"),
  });
}

async function createInitializedStore(prefix) {
  const rootPath = await mkdtemp(path.join(os.tmpdir(), prefix));
  const store = createStore(rootPath);
  await mkdir(path.join(rootPath, "data"), { recursive: true });
  await store.initialize();
  return { rootPath, store };
}

const outOfLibraryEntry = (relativePath, size, category, selectionRisk = "medium") => ({
  relativePath,
  name: relativePath.split("/").pop(),
  size,
  lastModified: 1_700_000_000_000,
  category,
  selectionRisk,
});

function commitFixture(store, { runId, rootId, directories }) {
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
  store.commitMediaScanRoot({ runId, rootId, directories });
  store.updateMediaScanRun({
    runId,
    status: "completed",
    rootsTotal: 1,
    rootsCompleted: 1,
    visitedFiles: 0,
    reusedFiles: 0,
    changedFiles: 0,
    startedAt: 1,
    completedAt: 2,
    roots: [],
  });
}

test("commitMediaScanRoot 写入 video / subtitle / out-of-library 三类条目", async () => {
  const { rootPath, store } = await createInitializedStore("web-player-cleanup-store-");
  try {
    commitFixture(store, {
      runId: "run-1",
      rootId: "root",
      directories: [{
        rootId: "root",
        relativeDirectory: "",
        fingerprint: "fingerprint",
        scannedFiles: 1,
        filteredSmallVideos: 0,
        videos: [{ relativePath: "movie.mp4", name: "movie.mp4", size: 900, lastModified: 10 }],
        subtitles: [{ relativePath: "movie.srt", name: "movie.srt", size: 20, lastModified: 10 }],
        outOfLibraryEntries: [
          outOfLibraryEntry("fanart1.mp4", 100, "metadata-material", "low"),
          outOfLibraryEntry("behind the scenes/extra.jpg", 50, "metadata-material", "low"),
          outOfLibraryEntry("pack.rar", 300, "archive"),
        ],
        scanIssues: [],
      }],
    });

    const commits = store.loadMediaScanRootCommits();
    assert.equal(commits.get("root").runId, "run-1");
    assert.equal(store.loadMediaScanRootCommit("root").runId, "run-1");
    assert.equal(store.loadMediaScanRootCommit("missing"), null);

    const inventory = store.listOutOfLibraryEntries({ rootIds: ["root"], commits });
    assert.equal(inventory.total, 3, "库内影片和字幕不该出现在清单里");
    assert.deepEqual(inventory.items.map((item) => item.relativePath), ["pack.rar", "fanart1.mp4", "behind the scenes/extra.jpg"]);
    assert.deepEqual(inventory.items.map((item) => item.name), ["pack.rar", "fanart1.mp4", "extra.jpg"]);
    assert.deepEqual(inventory.items.map((item) => item.size), [300, 100, 50]);
  } finally {
    store.close();
    await rm(rootPath, { recursive: true, force: true });
  }
});

test("清单聚合按类别给出 count/bytes 与低风险建议量", async () => {
  const { rootPath, store } = await createInitializedStore("web-player-cleanup-agg-");
  try {
    commitFixture(store, {
      runId: "run-1",
      rootId: "root",
      directories: [{
        relativeDirectory: "",
        fingerprint: "f",
        outOfLibraryEntries: [
          outOfLibraryEntry("behind the scenes/a.jpg", 10, "metadata-material", "low"),
          outOfLibraryEntry("behind the scenes/b.jpg", 20, "metadata-material", "low"),
          outOfLibraryEntry("fanart1.mp4", 40, "metadata-material", "medium"),
          outOfLibraryEntry("pack.rar", 100, "archive"),
        ],
      }, {
        relativeDirectory: "sub",
        fingerprint: "f2",
        outOfLibraryEntries: [outOfLibraryEntry("sub/clip.rmvb", 1000, "unsupported-video")],
      }],
    });

    const inventory = store.listOutOfLibraryEntries({ rootIds: ["root"], commits: store.loadMediaScanRootCommits(), pageSize: 2 });
    assert.equal(inventory.total, 5);
    assert.equal(inventory.pageCount, 3);
    assert.equal(inventory.items.length, 2, "分页只取当前页");
    const material = inventory.byCategory.find((item) => item.id === "metadata-material");
    assert.deepEqual(material, { id: "metadata-material", count: 3, bytes: 70, suggestedCount: 2, suggestedBytes: 30 });
    const unsupported = inventory.byCategory.find((item) => item.id === "unsupported-video");
    assert.equal(unsupported.bytes, 1000);
    assert.deepEqual(inventory.byRoot, [{ rootId: "root", count: 5, bytes: 1170 }]);
  } finally {
    store.close();
    await rm(rootPath, { recursive: true, force: true });
  }
});

test("清单支持类别、关键字与排序、分页参数", async () => {
  const { rootPath, store } = await createInitializedStore("web-player-cleanup-filter-");
  try {
    commitFixture(store, {
      runId: "run-1",
      rootId: "root",
      directories: [{
        relativeDirectory: "JULIA",
        fingerprint: "f",
        outOfLibraryEntries: [
          outOfLibraryEntry("JULIA/small.mp4", 30, "small-unknown"),
          outOfLibraryEntry("JULIA/pack.rar", 300, "archive"),
          outOfLibraryEntry("JULIA/menu.mp4", 20, "anime-extras"),
          outOfLibraryEntry("JULIA/PACK2.ZIP", 200, "archive"),
        ],
      }],
    });
    const commits = store.loadMediaScanRootCommits();

    const archives = store.listOutOfLibraryEntries({ rootIds: ["root"], commits, category: "archive" });
    assert.equal(archives.total, 2);
    assert.deepEqual(archives.items.map((item) => item.size), [300, 200], "默认按体积倒序");

    const ascending = store.listOutOfLibraryEntries({ rootIds: ["root"], commits, sort: "size-asc" });
    assert.deepEqual(ascending.items.map((item) => item.size), [20, 30, 200, 300]);

    const byPath = store.listOutOfLibraryEntries({ rootIds: ["root"], commits, sort: "path" });
    assert.deepEqual(byPath.items.map((item) => item.relativePath), [
      "JULIA/PACK2.ZIP", "JULIA/menu.mp4", "JULIA/pack.rar", "JULIA/small.mp4",
    ]);

    const byQuery = store.listOutOfLibraryEntries({ rootIds: ["root"], commits, query: "pack" });
    assert.equal(byQuery.total, 2, "关键字应该大小写不敏感");
    const byUpperQuery = store.listOutOfLibraryEntries({ rootIds: ["root"], commits, query: "PACK" });
    assert.equal(byUpperQuery.total, 2);

    const likeInjection = store.listOutOfLibraryEntries({ rootIds: ["root"], commits, query: "%" });
    assert.equal(likeInjection.total, 0, "LIKE 通配符必须被转义");

    const paged = store.listOutOfLibraryEntries({ rootIds: ["root"], commits, page: 2, pageSize: 3 });
    assert.equal(paged.page, 2);
    assert.equal(paged.pageSize, 3);
    assert.equal(paged.items.length, 1);
    const clamped = store.listOutOfLibraryEntries({ rootIds: ["root"], commits, page: 99, pageSize: 3 });
    assert.equal(clamped.page, 2, "越界页码夹到最后一页");
    const oversize = store.listOutOfLibraryEntries({ rootIds: ["root"], commits, pageSize: 9999 });
    assert.equal(oversize.pageSize, 200, "每页上限 200");
  } finally {
    store.close();
    await rm(rootPath, { recursive: true, force: true });
  }
});

test("只读当前成功提交的 runId：旧扫描行不混进清单", async () => {
  const { rootPath, store } = await createInitializedStore("web-player-cleanup-stale-");
  try {
    commitFixture(store, {
      runId: "run-1",
      rootId: "root",
      directories: [{
        relativeDirectory: "",
        fingerprint: "f1",
        outOfLibraryEntries: [outOfLibraryEntry("ghost.rar", 10, "archive")],
      }],
    });
    commitFixture(store, {
      runId: "run-2",
      rootId: "root",
      directories: [{
        relativeDirectory: "",
        fingerprint: "f2",
        outOfLibraryEntries: [outOfLibraryEntry("real.rar", 20, "archive")],
      }],
    });

    const commits = store.loadMediaScanRootCommits();
    assert.equal(commits.get("root").runId, "run-2", "提交标记要指向最新一次成功提交");
    const inventory = store.listOutOfLibraryEntries({ rootIds: ["root"], commits });
    assert.deepEqual(inventory.items.map((item) => item.relativePath), ["real.rar"]);

    // 新提交会把旧 runId 的条目行自愈删掉，所以清单里不会留下幽灵项
    const staleCommits = new Map([["root", { runId: "run-1", committedAt: 1 }]]);
    assert.equal(
      store.listOutOfLibraryEntries({ rootIds: ["root"], commits: staleCommits }).total,
      0,
      "旧 runId 的行已被新提交自愈，不该再被当成清单数据",
    );

    // 未配置的 root 不贡献任何行
    assert.equal(store.listOutOfLibraryEntries({ rootIds: ["other"], commits }).total, 0);
    assert.equal(store.listOutOfLibraryEntries({ rootIds: [], commits }).total, 0);
  } finally {
    store.close();
    await rm(rootPath, { recursive: true, force: true });
  }
});

test("删除清单行只按 (rootId, relativePath) 且只删 out-of-library", async () => {
  const { rootPath, store } = await createInitializedStore("web-player-cleanup-delete-");
  try {
    commitFixture(store, {
      runId: "run-1",
      rootId: "root",
      directories: [{
        relativeDirectory: "",
        fingerprint: "f",
        videos: [{ relativePath: "same.mp4", name: "same.mp4", size: 100, lastModified: 1 }],
        outOfLibraryEntries: [
          outOfLibraryEntry("gone.rar", 10, "archive"),
          outOfLibraryEntry("keep.rar", 20, "archive"),
        ],
      }],
    });
    const commits = store.loadMediaScanRootCommits();

    assert.equal(store.deleteMediaScanEntry("root", "gone.rar"), 1);
    assert.equal(store.deleteMediaScanEntry("root", "gone.rar"), 0, "重复删除不会报错");
    // 同名库内影片不能被这条接口删掉
    assert.equal(store.deleteMediaScanEntry("root", "same.mp4"), 0);
    const inventory = store.listOutOfLibraryEntries({ rootIds: ["root"], commits });
    assert.deepEqual(inventory.items.map((item) => item.relativePath), ["keep.rar"]);
    assert.equal(inventory.byRoot[0].count, 1, "summary 也要跟着收敛");
  } finally {
    store.close();
    await rm(rootPath, { recursive: true, force: true });
  }
});

test("scanIssues 从目录记录里读出来，可重试但不可删除", async () => {
  const { rootPath, store } = await createInitializedStore("web-player-cleanup-issues-");
  try {
    commitFixture(store, {
      runId: "run-1",
      rootId: "root",
      directories: [{
        relativeDirectory: "locked",
        fingerprint: "f",
        outOfLibraryEntries: [],
        scanIssues: [
          { relativePath: "locked/a.mp4", relativeDirectory: "locked", phase: "stat", code: "EACCES", message: "权限不足" },
          { relativePath: "locked", relativeDirectory: "locked", phase: "readdir", code: "EPERM", message: "读不了目录" },
        ],
      }],
    });
    const commits = store.loadMediaScanRootCommits();
    const issues = store.listMediaScanIssues({ rootIds: ["root"], commits });
    assert.equal(issues.length, 2);
    assert.equal(issues[0].rootId, "root");
    assert.equal(issues[0].code, "EACCES");
    assert.equal(store.listMediaScanIssues({ rootIds: ["root"], commits, limit: 1 }).length, 1);
    assert.equal(store.listMediaScanIssues({ rootIds: ["other"], commits }).length, 0);
  } finally {
    store.close();
    await rm(rootPath, { recursive: true, force: true });
  }
});

test("已移除 root 的历史行可以自愈清理，仍有效的 root 不受影响", async () => {
  const { rootPath, store } = await createInitializedStore("web-player-cleanup-prune-");
  try {
    for (const rootId of ["keep", "gone"]) {
      commitFixture(store, {
        runId: `run-${rootId}`,
        rootId,
        directories: [{
          relativeDirectory: "",
          fingerprint: "f",
          outOfLibraryEntries: [outOfLibraryEntry(`${rootId}.rar`, 10, "archive")],
        }],
      });
    }

    assert.equal(store.pruneMediaScanRowsForRemovedRoots(["keep"]), 1);
    const commits = store.loadMediaScanRootCommits();
    assert.equal(commits.has("gone"), false);
    assert.equal(store.listOutOfLibraryEntries({ rootIds: ["gone"], commits }).total, 0);
    assert.equal(store.listOutOfLibraryEntries({ rootIds: ["keep"], commits }).total, 1);
    assert.equal(store.pruneMediaScanRowsForRemovedRoots(["keep"]), 0);
  } finally {
    store.close();
    await rm(rootPath, { recursive: true, force: true });
  }
});

test("分面聚合：按分类筛选时分类合计保持全量、媒体库合计跟着分类走（反之亦然）", async () => {
  const { rootPath, store } = await createInitializedStore("web-player-cleanup-facets-");
  try {
    for (const [rootId, entries] of [
      ["a", [
        outOfLibraryEntry("a/art1.jpg", 10, "metadata-material", "low"),
        outOfLibraryEntry("a/art2.jpg", 20, "metadata-material", "low"),
        outOfLibraryEntry("a/pack.rar", 100, "archive"),
      ]],
      ["b", [
        outOfLibraryEntry("b/art3.jpg", 30, "metadata-material", "low"),
        outOfLibraryEntry("b/pack2.rar", 200, "archive"),
      ]],
    ]) {
      commitFixture(store, {
        runId: `run-${rootId}`,
        rootId,
        directories: [{ relativeDirectory: "", fingerprint: "f", outOfLibraryEntries: entries }],
      });
    }
    const commits = store.loadMediaScanRootCommits();

    // 选中「压缩包」：行清单只剩 2 个压缩包，但分类分面必须仍然报告素材类的 3 个，
    // 否则页面上「全部」会被算成选中分类的合计，其他分类全变 0。
    const archives = store.listOutOfLibraryEntries({ rootIds: ["a", "b"], commits, category: "archive" });
    assert.equal(archives.total, 2);
    const byId = new Map(archives.byCategory.map((bucket) => [bucket.id, bucket]));
    assert.equal(byId.get("archive").count, 2);
    assert.equal(byId.get("archive").bytes, 300);
    assert.equal(byId.get("metadata-material").count, 3, "分类分面不看 category 筛选");
    assert.equal(byId.get("metadata-material").bytes, 60);
    assert.equal(archives.byRoot.reduce((sum, bucket) => sum + bucket.count, 0), 2, "媒体库分面跟随分类筛选");

    // 选中某个媒体库（可多选）：媒体库分面仍然列出两个库，分类分面跟随筛选。
    const scopedToA = store.listOutOfLibraryEntries({ rootIds: ["a", "b"], commits, filterRootIds: ["a"] });
    assert.equal(scopedToA.total, 3);
    assert.deepEqual(
      scopedToA.byRoot.map((bucket) => [bucket.rootId, bucket.count]).sort(),
      [["a", 3], ["b", 2]],
      "媒体库分面不看媒体库筛选，否则选中一个库后其他库会消失（多选时就加不上第二个库）",
    );
    assert.equal(scopedToA.byCategory.reduce((sum, bucket) => sum + bucket.count, 0), 3, "分类分面跟随媒体库筛选");

    // 多选两个库 = 两个库的并集。
    const scopedToBoth = store.listOutOfLibraryEntries({ rootIds: ["a", "b"], commits, filterRootIds: ["a", "b"] });
    assert.equal(scopedToBoth.total, 5);
    assert.equal(scopedToBoth.byCategory.reduce((sum, bucket) => sum + bucket.count, 0), 5);
    // 选了不存在的库：收窄成空集合，不静默退化成「全部」。
    assert.equal(store.listOutOfLibraryEntries({ rootIds: ["a", "b"], commits, filterRootIds: ["missing"] }).total, 0);

    // 关键字同时作用于行清单与两个分面。
    const queried = store.listOutOfLibraryEntries({ rootIds: ["a", "b"], commits, query: "pack" });
    assert.equal(queried.total, 2);
    assert.equal(queried.byCategory.reduce((sum, bucket) => sum + bucket.count, 0), 2);
    assert.equal(queried.byRoot.reduce((sum, bucket) => sum + bucket.count, 0), 2);

    // 跨页选择只要行清单，不需要分面聚合。
    const withoutFacets = store.listOutOfLibraryEntries({ rootIds: ["a", "b"], commits, includeFacets: false });
    assert.equal(withoutFacets.total, 5);
    assert.deepEqual(withoutFacets.byCategory, []);
    assert.deepEqual(withoutFacets.byRoot, []);
  } finally {
    store.close();
    await rm(rootPath, { recursive: true, force: true });
  }
});
