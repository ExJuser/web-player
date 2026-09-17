import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { buildCleanupBrowse, buildCleanupInventory, createCleanupDownloadStateResolver, isEntryInActiveDownload, shouldRejectCleanupSelection } from "../server/libraryCleanup.mjs";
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

const outOfLibraryEntry = (relativePath, size, category, selectionRisk = "medium") => ({
  relativePath,
  name: relativePath.split("/").pop(),
  size,
  lastModified: 1_700_000_000_000,
  category,
  selectionRisk,
});

async function createFixture(t, { roots, entriesByRoot }) {
  const rootPath = await mkdtemp(path.join(os.tmpdir(), "web-player-cleanup-service-"));
  const mediaPath = path.join(rootPath, "media");
  await mkdir(path.join(mediaPath, "data"), { recursive: true });
  const store = createStore(mediaPath);
  await store.initialize();
  t.after(async () => {
    store.close();
    await rm(rootPath, { recursive: true, force: true });
  });
  for (const [rootId, entries] of Object.entries(entriesByRoot)) {
    const runId = `run-${rootId}`;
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
  }
  return { store, mediaRootPath: path.join(rootPath, "library") };
}

test("清单按类别聚合、逐行标出可试看与试看不可用的项", async (t) => {
  const { store, mediaRootPath } = await createFixture(t, {
    roots: ["anime"],
    entriesByRoot: {
      anime: [
        outOfLibraryEntry("behind the scenes/a.jpg", 10, "metadata-material", "low"),
        outOfLibraryEntry("menu.mp4", 20, "anime-extras"),
        outOfLibraryEntry("clip.rmvb", 30, "unsupported-video"),
        outOfLibraryEntry("sub.ass", 40, "subtitle-unsupported"),
      ],
    },
  });
  const config = { media: { roots: [{ id: "anime", label: "Anime", path: mediaRootPath, source: "local" }] } };

  const inventory = await buildCleanupInventory({
    config,
    store,
    downloadState: { readable: true, paths: [], rootPathById: new Map([["anime", mediaRootPath]]) },
  });

  assert.equal(inventory.page.total, 4);
  assert.equal(inventory.summary.count, 4);
  assert.equal(inventory.summary.bytes, 100);
  assert.deepEqual(inventory.summary.suggested, { count: 1, bytes: 10 });
  assert.equal(inventory.isStale, false);
  assert.equal(inventory.scan.rootsCompleted, 1);
  assert.equal(inventory.scan.rootsTotal, 1);
  assert.equal(inventory.scan.status, "completed");

  const byId = new Map(inventory.items.map((item) => [item.relativePath, item]));
  assert.equal(byId.get("menu.mp4").previewable, true, "白名单视频可试看");
  assert.equal(byId.get("clip.rmvb").previewable, false, "库外后缀不承诺试看");
  assert.equal(byId.get("sub.ass").previewable, false);
  assert.equal(byId.get("behind the scenes/a.jpg").selectable, true);

  const category = inventory.summary.byCategory.find((item) => item.id === "anime-extras");
  assert.equal(category.label, "影片周边");
  assert.ok(category.note.length > 0);
  assert.equal(category.count, 1);
  assert.equal(inventory.summary.byCategory.length, 13, "13 个类别即使为 0 也要列出来");
  assert.equal(inventory.summary.byCategory.find((item) => item.id === "empty-directory").count, 0);
  assert.equal(inventory.summary.byCategory.find((item) => item.id === "archive").count, 0);
});

test("空选择不算「都不可删除」，只有真的选了却全被拦才报错", async () => {
  // 取消最后一个勾选、「当前筛选」一条都没匹配到：解析结果为空，不该报错。
  assert.equal(shouldRejectCleanupSelection([]), false);
  assert.equal(shouldRejectCleanupSelection(null), false);
  assert.equal(shouldRejectCleanupSelection(undefined), false);
  // 选了但全被拦（正在下载/清单过期）：这才值得报错。
  assert.equal(shouldRejectCleanupSelection([{ selectable: false }]), true);
  assert.equal(shouldRejectCleanupSelection([{ selectable: true }, { selectable: false }]), false);
});

test("清单带上媒体库的本机路径，复制路径才能给出完整路径", async (t) => {
  const { store, mediaRootPath } = await createFixture(t, {
    roots: ["local", "browser"],
    entriesByRoot: {
      local: [outOfLibraryEntry("a.rar", 10, "archive")],
      browser: [outOfLibraryEntry("b.rar", 20, "archive")],
    },
  });
  const config = {
    media: {
      roots: [
        { id: "local", label: "本机库", path: mediaRootPath, source: "local" },
        { id: "browser", label: "浏览器库", path: "browser-handle", localPath: mediaRootPath, source: "browser" },
      ],
    },
  };
  const inventory = await buildCleanupInventory({
    config,
    store,
    downloadState: { readable: true, paths: [], rootPathById: new Map() },
  });
  const byId = new Map(inventory.summary.byRoot.map((root) => [root.rootId, root]));
  assert.equal(byId.get("local").serverPath, mediaRootPath);
  // browser 源媒体库的本机路径在 localPath 上：客户端拿到的必须是它，否则拼不出完整路径。
  assert.equal(byId.get("browser").serverPath, mediaRootPath);
});

test("文件夹视图按选中的媒体库筛选根节点", async (t) => {
  const { store, mediaRootPath } = await createFixture(t, {
    roots: ["a", "b"],
    entriesByRoot: {
      a: [outOfLibraryEntry("a.rar", 10, "archive")],
      b: [outOfLibraryEntry("b.rar", 20, "archive")],
    },
  });
  const config = {
    media: {
      roots: [
        { id: "a", label: "A", path: mediaRootPath, source: "local" },
        { id: "b", label: "B", path: mediaRootPath, source: "local" },
      ],
    },
  };

  const browse = await buildCleanupBrowse({
    config,
    store,
    downloadState: { readable: true, activePaths: [], rootPathById: new Map() },
    filterRootIds: ["b"],
    view: "folders",
  });

  assert.deepEqual(browse.nodes.map((node) => node.rootId), ["b"]);
  assert.equal(browse.nodes[0].serverPath, mediaRootPath);
  assert.equal(browse.scopeSummary.matchedCount, 1);
  assert.deepEqual(browse.facets.byRoot.map((root) => root.rootId), ["a", "b"], "筛选导航仍需列出全部媒体库");
});

test("下载监控可读时只禁用命中活动任务的临时文件", async (t) => {
  const { store, mediaRootPath } = await createFixture(t, {
    roots: ["root"],
    entriesByRoot: {
      root: [
        outOfLibraryEntry("downloading/movie.mp4.bt.xltd", 100, "ephemeral-download", "blocked"),
        outOfLibraryEntry("other/old.mp4.bt.xltd", 200, "ephemeral-download", "blocked"),
      ],
    },
  });
  const config = { media: { roots: [{ id: "root", label: "Root", path: mediaRootPath, source: "local" }] } };
  const downloadState = {
    readable: true,
    activePaths: [`${mediaRootPath.replace(/\\/g, "/")}/downloading/movie.mp4`.toLowerCase()],
    rootPathById: new Map([["root", mediaRootPath]]),
  };

  const inventory = await buildCleanupInventory({ config, store, downloadState });
  const byPath = new Map(inventory.items.map((item) => [item.relativePath, item]));
  assert.equal(byPath.get("downloading/movie.mp4.bt.xltd").activeDownload, true);
  assert.equal(byPath.get("downloading/movie.mp4.bt.xltd").selectable, false);
  assert.match(byPath.get("downloading/movie.mp4.bt.xltd").blockedReason, /正在下载/);
  assert.equal(byPath.get("other/old.mp4.bt.xltd").activeDownload, false);
  assert.equal(byPath.get("other/old.mp4.bt.xltd").selectable, true);
});

test("读不到下载任务时下载临时文件全部禁用（fail closed）", async (t) => {
  const { store, mediaRootPath } = await createFixture(t, {
    roots: ["root"],
    entriesByRoot: {
      root: [
        outOfLibraryEntry("a/movie.mp4.bt.xltd", 100, "ephemeral-download", "blocked"),
        outOfLibraryEntry("b/clip.rar", 200, "archive"),
      ],
    },
  });
  const config = { media: { roots: [{ id: "root", label: "Root", path: mediaRootPath, source: "local" }] } };

  const inventory = await buildCleanupInventory({
    config,
    store,
    downloadState: { readable: false, reason: "notReadable", paths: [], rootPathById: new Map([["root", mediaRootPath]]) },
  });
  const byPath = new Map(inventory.items.map((item) => [item.relativePath, item]));
  assert.equal(byPath.get("a/movie.mp4.bt.xltd").selectable, false);
  assert.match(byPath.get("a/movie.mp4.bt.xltd").blockedReason, /读不到下载任务状态/);
  assert.equal(byPath.get("b/clip.rar").selectable, true, "非下载类别不受影响");
});

test("下载状态解析器在监控不可读时保持 fail closed，并缓存结果", async () => {
  let calls = 0;
  let sampledAt = 1000;
  const resolve = createCleanupDownloadStateResolver({
    listActiveTaskPaths: async () => {
      calls += 1;
      return { readable: false, reason: "notInstalled", paths: [] };
    },
    normalizeMediaRoots: () => [{ id: "root", label: "Root", path: "D:/media", source: "local" }],
    now: () => sampledAt,
    ttlMs: 5000,
  });
  const first = await resolve({});
  const second = await resolve({});
  assert.equal(calls, 1, "TTL 内复用同一份采样");
  assert.equal(first.readable, false);
  assert.equal(second.readable, false);
  sampledAt += 6000;
  await resolve({});
  assert.equal(calls, 2, "超过 TTL 重新采样");
});

test("活动下载路径匹配：临时后缀与最终路径都能命中，且不跨库误伤", () => {
  const downloadState = {
    readable: true,
    activePaths: ["d:/media/show/movie.mp4"],
    rootPathById: new Map([["root", "D:\\media"], ["other", "E:\\media"]]),
  };
  assert.equal(isEntryInActiveDownload(downloadState, "root", "show/movie.mp4.bt.xltd"), true);
  assert.equal(isEntryInActiveDownload(downloadState, "root", "show/movie.mp4"), true);
  assert.equal(isEntryInActiveDownload(downloadState, "root", "show/other.mp4.bt.xltd"), false);
  assert.equal(isEntryInActiveDownload(downloadState, "other", "show/movie.mp4.bt.xltd"), false);
});

test("未配置本机路径的媒体库显式报出，不静默跳过", async (t) => {
  const { store, mediaRootPath } = await createFixture(t, {
    roots: ["local"],
    entriesByRoot: { local: [outOfLibraryEntry("a.rar", 10, "archive")] },
  });
  const config = {
    media: {
      roots: [
        { id: "local", label: "本机库", path: mediaRootPath, source: "local" },
        { id: "browser", label: "浏览器库", path: "browser-handle", source: "browser" },
      ],
    },
  };
  const inventory = await buildCleanupInventory({ config, store, downloadState: { readable: true, paths: [], rootPathById: new Map() } });
  assert.deepEqual(inventory.scan.missingLocalPathRoots, [{ rootId: "browser", label: "浏览器库" }]);
  assert.equal(inventory.isStale, true, "有库没本机路径算陈旧，页面要能说明原因");
  assert.equal(inventory.scan.rootsTotal, 2);
  assert.equal(inventory.summary.count, 1);
});

test("从未扫描过的库标为 pending，清单数字保持为 0 而不是假数据", async (t) => {
  const { store, mediaRootPath } = await createFixture(t, { roots: [], entriesByRoot: {} });
  const config = {
    media: {
      roots: [
        { id: "never", label: "没扫过", path: mediaRootPath, source: "local" },
      ],
    },
  };
  const inventory = await buildCleanupInventory({ config, store, downloadState: { readable: true, paths: [], rootPathById: new Map() } });
  assert.equal(inventory.summary.count, 0);
  assert.equal(inventory.scannedAt, null);
  assert.deepEqual(inventory.scan.pendingRoots, [{ rootId: "never", label: "没扫过" }]);
  assert.equal(inventory.isStale, true);
  assert.equal(inventory.scan.status, "partial");
});

test("筛选参数被规范化，非法值回落到默认", async (t) => {
  const { store, mediaRootPath } = await createFixture(t, {
    roots: ["root"],
    entriesByRoot: { root: [outOfLibraryEntry("a.rar", 10, "archive")] },
  });
  const config = { media: { roots: [{ id: "root", label: "Root", path: mediaRootPath, source: "local" }] } };
  const inventory = await buildCleanupInventory({
    config,
    store,
    downloadState: { readable: true, paths: [], rootPathById: new Map() },
    category: "不存在的类别",
    rootIds: ["不存在的库"],
    sort: "乱写的排序",
    page: -3,
    pageSize: 99999,
  });
  assert.equal(inventory.filter.category, "");
  assert.deepEqual(inventory.filter.rootIds, []);
  assert.equal(inventory.filter.sort, "size-desc");
  assert.equal(inventory.page.pageSize, 200);
  assert.equal(inventory.page.page, 1);
});

test("选中某个分类后「全部」仍是全部文件的合计，其他分类不被清零", async (t) => {
  const { store, mediaRootPath } = await createFixture(t, {
    roots: ["anime"],
    entriesByRoot: {
      anime: [
        outOfLibraryEntry("behind the scenes/a.jpg", 10, "metadata-material", "low"),
        outOfLibraryEntry("behind the scenes/b.jpg", 20, "metadata-material", "low"),
        outOfLibraryEntry("pack.rar", 300, "archive"),
        outOfLibraryEntry("menu.mp4", 40, "anime-extras"),
      ],
    },
  });
  const config = { media: { roots: [{ id: "anime", label: "Anime", path: mediaRootPath, source: "local" }] } };
  const downloadState = { readable: true, paths: [], rootPathById: new Map([["anime", mediaRootPath]]) };

  const all = await buildCleanupInventory({ config, store, downloadState });
  assert.equal(all.summary.count, 4);
  assert.equal(all.summary.bytes, 370);
  assert.equal(all.summary.suggested.count, 2);

  const material = await buildCleanupInventory({ config, store, downloadState, category: "metadata-material" });
  assert.equal(material.page.total, 2, "行清单要被分类筛选收窄");
  assert.equal(material.summary.count, 4, "「全部」不能变成选中分类的合计");
  assert.equal(material.summary.bytes, 370);
  assert.equal(material.summary.suggested.count, 2, "低风险建议量跟随「选择低风险项」的范围，不受分类筛选影响");
  const byId = new Map(material.summary.byCategory.map((bucket) => [bucket.id, bucket]));
  assert.equal(byId.get("metadata-material").count, 2);
  assert.equal(byId.get("archive").count, 1, "其他分类的数字要保留，不能显示 0");
  assert.equal(byId.get("anime-extras").count, 1);
  assert.equal(material.summary.byRoot.reduce((sum, bucket) => sum + bucket.count, 0), 2, "媒体库分面跟随分类筛选");

  // 反过来：选中媒体库时分类分面仍然给出该库内各分类的数字，媒体库清单不被自己清空。
  const scoped = await buildCleanupInventory({ config, store, downloadState, rootIds: ["anime"] });
  assert.equal(scoped.page.total, 4);
  assert.equal(scoped.summary.byRoot.length, 1);
  assert.equal(scoped.summary.byCategory.reduce((sum, bucket) => sum + bucket.count, 0), 4);
  assert.deepEqual(scoped.filter.rootIds, ["anime"]);
});

test("媒体库筛选支持多选：并集计数、去重、非法 id 被丢掉", async (t) => {
  const { store, mediaRootPath } = await createFixture(t, {
    roots: ["a", "b", "c"],
    entriesByRoot: {
      a: [outOfLibraryEntry("a/art.jpg", 10, "metadata-material", "low"), outOfLibraryEntry("a/pack.rar", 100, "archive")],
      b: [outOfLibraryEntry("b/pack2.rar", 200, "archive")],
      c: [outOfLibraryEntry("c/menu.mp4", 30, "anime-extras")],
    },
  });
  const config = {
    media: {
      roots: [
        { id: "a", label: "A", path: mediaRootPath, source: "local" },
        { id: "b", label: "B", path: mediaRootPath, source: "local" },
        { id: "c", label: "C", path: mediaRootPath, source: "local" },
      ],
    },
  };
  const downloadState = { readable: true, paths: [], rootPathById: new Map() };

  const all = await buildCleanupInventory({ config, store, downloadState });
  assert.equal(all.page.total, 4);
  assert.deepEqual(all.filter.rootIds, []);

  const union = await buildCleanupInventory({ config, store, downloadState, rootIds: ["a", "b"] });
  assert.equal(union.page.total, 3, "两个库的并集");
  assert.deepEqual(union.filter.rootIds, ["a", "b"]);
  // 分类分面跟着多选收窄（只看 a+b），媒体库分面仍然列出全部三个库，才能继续加选。
  assert.equal(union.summary.byCategory.reduce((sum, bucket) => sum + bucket.count, 0), 3);
  assert.deepEqual(union.summary.byRoot.map((bucket) => bucket.rootId).sort(), ["a", "b", "c"]);

  // 重复 id 只算一次；不存在的 id 丢掉后不影响剩下的选择。
  const deduped = await buildCleanupInventory({ config, store, downloadState, rootIds: ["a", "a", "missing"] });
  assert.equal(deduped.page.total, 2);
  assert.deepEqual(deduped.filter.rootIds, ["a"]);

  // 只有非法 id = 没选中任何库：不能静默退化成「全部」。
  const onlyInvalid = await buildCleanupInventory({ config, store, downloadState, rootIds: ["missing"] });
  assert.equal(onlyInvalid.page.total, 4);
  assert.deepEqual(onlyInvalid.filter.rootIds, []);
});
