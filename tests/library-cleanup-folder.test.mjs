import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { buildCleanupBrowse, dedupeCleanupSelectionByRealPath, normalizeCleanupDirectory, resolveCleanupSelection } from "../server/libraryCleanup.mjs";
import { LocalDataSqliteStore } from "../server/sqliteStorage.mjs";

async function createFixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), "web-player-cleanup-folder-"));
  const dataRoot = path.join(root, "data");
  const mediaRoot = path.join(root, "media");
  await mkdir(mediaRoot, { recursive: true });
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
    await rm(root, { recursive: true, force: true });
  });
  const entries = [
    ["A/root.rar", 10],
    ["A/B/keep.rar", 20],
    ["A/B/C/delete.rar", 30],
    ["A/Bak/not-in-b.rar", 40],
    ["A/中文_%/literal.rar", 50],
  ].map(([relativePath, size]) => ({
    relativePath,
    name: path.posix.basename(relativePath),
    size,
    lastModified: 1_700_000_000_000 + size,
    category: "archive",
    selectionRisk: "medium",
  }));
  store.startMediaScanRun({ runId: "run-root", status: "running", rootsTotal: 1, rootsCompleted: 0, startedAt: 1, roots: [] });
  store.commitMediaScanRoot({
    runId: "run-root",
    rootId: "root",
    directories: [{ relativeDirectory: "", fingerprint: "root", outOfLibraryEntries: entries, scanIssues: [] }],
  });
  return {
    store,
    config: { media: { roots: [{ id: "root", label: "媒体库", path: mediaRoot, source: "local" }] } },
    downloadState: { readable: true, activePaths: [], rootPathById: new Map([["root", mediaRoot]]) },
  };
}

test("目录规范化拒绝逃逸，根空路径单独合法", () => {
  assert.equal(normalizeCleanupDirectory(""), "");
  assert.equal(normalizeCleanupDirectory("A\\B/"), "A/B");
  assert.equal(normalizeCleanupDirectory("../A"), null);
  assert.equal(normalizeCleanupDirectory("D:/A"), null);
});

test("文件夹视图只列直属节点，目录统计覆盖子树且参与统一分页", async (t) => {
  const fixture = await createFixture(t);
  const response = await buildCleanupBrowse({
    ...fixture,
    rootId: "root",
    directory: "A",
    view: "folders",
    sort: "path",
    page: 1,
    pageSize: 2,
  });
  assert.equal(response.scopeSummary.matchedCount, 5);
  assert.equal(response.page.totalNodes, 4, "B、Bak、中文_% 与直属 root.rar 合成统一节点序列");
  assert.equal(response.nodes.length, 2);
  const secondPage = await buildCleanupBrowse({
    ...fixture,
    rootId: "root",
    directory: "A",
    view: "folders",
    sort: "path",
    page: 2,
    pageSize: 2,
  });
  const allNodes = [...response.nodes, ...secondPage.nodes];
  assert.deepEqual(new Set(allNodes.filter((node) => node.kind === "directory").map((node) => node.name)), new Set(["B", "Bak", "中文_%"]));
  assert.ok(allNodes.slice(0, 3).every((node) => node.kind === "directory"), "目录始终排在直属文件之前");
  assert.equal(allNodes.find((node) => node.kind === "directory" && node.name === "B").subtreeSummary.matchedCount, 2, "B 不能误吃 Bak 的文件");
  assert.equal(response.page.pageCount, 2);
  assert.deepEqual(response.parent, { kind: "directory", rootId: "root", directory: "" });
});

test("目录复合选择遵守最深规则，文件例外最后生效", async (t) => {
  const { store, downloadState } = await createFixture(t);
  const commits = store.loadMediaScanRootCommits();
  const items = resolveCleanupSelection({
    store,
    commits,
    rootIds: ["root"],
    downloadState,
    selection: {
      mode: "scopes",
      rootIds: ["root"],
      predicate: { category: "archive", query: "", risk: "all" },
      directoryRules: [
        { rootId: "root", directory: "A", selected: true },
        { rootId: "root", directory: "A/B", selected: false },
        { rootId: "root", directory: "A/B/C", selected: true },
      ],
      fileOverrides: [{ rootId: "root", relativePath: "A/B/C/delete.rar", selected: false }],
    },
  });
  assert.deepEqual(items.map((item) => item.relativePath), ["A/Bak/not-in-b.rar", "A/root.rar", "A/中文_%/literal.rar"]);
});

test("确认前按真实路径合并重叠媒体库记录，但不按显示标签去重", async () => {
  const items = [
    { rootId: "a", relativePath: "same.rar", name: "same.rar", size: 10 },
    { rootId: "b", relativePath: "same.rar", name: "same.rar", size: 10 },
  ];
  const roots = [
    { id: "a", label: "A", path: "D:/media", source: "local" },
    { id: "b", label: "B", path: "D:/media", source: "local" },
  ];
  const result = await dedupeCleanupSelectionByRealPath(items, roots, { realpathImpl: async () => "D:/media/same.rar" });
  assert.equal(result.items.length, 1);
  assert.equal(result.mergedDuplicateCount, 1);
});
