import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const cleanup = await importTsModule(new URL("../src/libraryCleanup.ts", import.meta.url));

const MiB = 1024 * 1024;

function createItem(overrides = {}) {
  return {
    rootId: overrides.rootId ?? "root",
    relativePath: overrides.relativePath ?? "show/fanart1.mp4",
    name: overrides.name ?? (overrides.relativePath ?? "show/fanart1.mp4").split("/").pop(),
    size: overrides.size ?? 1024,
    lastModified: overrides.lastModified ?? 1_700_000_000_000,
    category: overrides.category ?? "metadata-material",
    selectionRisk: overrides.selectionRisk ?? "medium",
    selectable: overrides.selectable ?? true,
    blockedReason: overrides.blockedReason ?? null,
    activeDownload: overrides.activeDownload ?? false,
    previewable: overrides.previewable ?? true,
  };
}

test("显式选择按身份键增删，不可选项无法进入选择集", () => {
  let items = [];
  const a = createItem({ relativePath: "a/fanart1.mp4" });
  const b = createItem({ relativePath: "b/trailer.mp4" });
  items = cleanup.toggleExplicitCleanupSelection(items, a, true);
  items = cleanup.toggleExplicitCleanupSelection(items, b, true);
  assert.equal(items.length, 2);
  assert.equal(cleanup.isCleanupItemSelected(items, a), true);

  items = cleanup.toggleExplicitCleanupSelection(items, a, false);
  assert.equal(items.length, 1);
  assert.equal(cleanup.isCleanupItemSelected(items, a), false);

  const blocked = createItem({ relativePath: "c/movie.mp4.bt.xltd", selectable: false, blockedReason: "属于正在下载的任务" });
  assert.equal(cleanup.toggleExplicitCleanupSelection(items, blocked, true).length, 1, "不可选项不能靠勾选绕过");

  // 重复勾选同一个文件不会产生重复条目
  const duplicate = createItem({ relativePath: "b/trailer.mp4" });
  assert.equal(cleanup.toggleExplicitCleanupSelection(items, duplicate, true).length, 1);
});

test("身份键包含 rootId / 路径 / 大小 / mtime 四要素", () => {
  const item = createItem({ relativePath: "a/x.mp4", size: 10, lastModified: 100 });
  assert.equal(cleanup.cleanupIdentityKey(cleanup.createCleanupIdentity(item)), "root|a/x.mp4|10|100");
  assert.equal(cleanup.cleanupItemKey(item), "root|a/x.mp4");
});

test("「复制路径」拼的是磁盘完整路径，不是相对路径", () => {
  // Windows 根：成品用反斜杠，能直接贴进资源管理器。
  assert.equal(cleanup.joinCleanupAbsolutePath("D:\\media", "show/a.rar"), "D:\\media\\show\\a.rar");
  assert.equal(cleanup.joinCleanupAbsolutePath("D:/media/", "show/a.rar"), "D:\\media\\show\\a.rar");
  assert.equal(cleanup.joinCleanupAbsolutePath("D:\\", "show\\a.rar"), "D:\\show\\a.rar");
  // POSIX 根保持正斜杠。
  assert.equal(cleanup.joinCleanupAbsolutePath("/mnt/media/", "show/a.rar"), "/mnt/media/show/a.rar");
  // UNC 路径开头的双反斜杠不能被折叠掉。
  assert.equal(cleanup.joinCleanupAbsolutePath("\\\\nas\\share", "show/a.rar"), "\\\\nas\\share\\show\\a.rar");
  // 没有本机路径时不给假的完整路径，调用方据此退回相对路径并说明原因。
  assert.equal(cleanup.joinCleanupAbsolutePath("", "show/a.rar"), "");
  assert.equal(cleanup.joinCleanupAbsolutePath(null, "show/a.rar"), "");
  // 边界：相对路径为空、带 "./"
  assert.equal(cleanup.joinCleanupAbsolutePath("D:\\media", ""), "D:\\media");
  assert.equal(cleanup.joinCleanupAbsolutePath("D:\\media", "./show/a.rar"), "D:\\media\\show\\a.rar");
});

test("取消最后一个勾选回到「没有选择」，不再拿空选择去问服务端", () => {
  const a = createItem({ relativePath: "a/fanart1.mp4" });
  const b = createItem({ relativePath: "b/trailer.mp4" });

  let selection = cleanup.applyExplicitCleanupToggle(null, a, true);
  assert.equal(selection.mode, "explicit");
  assert.equal(selection.items.length, 1);

  selection = cleanup.applyExplicitCleanupToggle(selection, b, true);
  assert.equal(selection.items.length, 2);

  selection = cleanup.applyExplicitCleanupToggle(selection, a, false);
  assert.equal(selection.items.length, 1, "取消其中一个仍然是有选择");

  // 取消最后一个 → null：空选择会被服务端判成「选中的文件都不可删除」，不该发出去。
  selection = cleanup.applyExplicitCleanupToggle(selection, b, false);
  assert.equal(selection, null);

  // 退格键式地取消一个没选中的文件也不会产生空壳选择
  assert.equal(cleanup.applyExplicitCleanupToggle(null, a, false), null);
});

test("查询选择保存筛选条件与排除项，跨页不要求下载全部路径", () => {
  const filter = { category: "metadata-material", rootIds: ["root", "other"], query: "fanart", sort: "size-desc" };
  const selection = cleanup.createQueryCleanupSelection(filter, [
    { rootId: "root", relativePath: "a/fanart9.mp4", size: 1, mtime: 2 },
  ]);
  assert.equal(selection.mode, "query");
  assert.deepEqual(selection.filter, filter);
  assert.equal(selection.excluded.length, 1);
});

test("媒体库筛选是多选开关：同一个库再点一次取消，空数组回到全部", () => {
  assert.deepEqual(cleanup.toggleCleanupRootFilter([], "a"), ["a"]);
  assert.deepEqual(cleanup.toggleCleanupRootFilter(["a"], "b"), ["a", "b"], "多选是加选，不是替换");
  assert.deepEqual(cleanup.toggleCleanupRootFilter(["a", "b"], "a"), ["b"], "再点一次取消这个库");
  assert.deepEqual(cleanup.toggleCleanupRootFilter(["a"], "a"), []);
  assert.deepEqual(cleanup.toggleCleanupRootFilter(["a", "b"], ""), [], "「全部媒体库」清空选择");
});

test("「选择低风险项」等于素材类别 + 当前媒体库/关键字筛选", () => {
  const selection = cleanup.createSuggestedCleanupSelection({ category: "archive", rootIds: ["root", "other"], query: "x", sort: "path" });
  assert.equal(selection.mode, "query");
  assert.equal(selection.filter.category, "metadata-material", "低风险项固定是 material 类别，不继承当前分类");
  assert.deepEqual(selection.filter.rootIds, ["root", "other"], "多选的媒体库要原样带上");
  assert.equal(selection.filter.query, "x");
  assert.deepEqual(selection.excluded, []);
});

test("重新建立选择会整体替换旧选择（重新扫描后必须清空，不能套用旧路径）", () => {
  const before = cleanup.createQueryCleanupSelection({ category: "", rootIds: [], query: "", sort: "size-desc" });
  const after = cleanup.createSuggestedCleanupSelection({ category: "", rootIds: [], query: "", sort: "size-desc" });
  assert.notDeepEqual(before.filter, after.filter);
  // 页面的约定：新 inventoryId 到手时 selection 直接置 null，由 UI 决定要不要再选一次。
  assert.equal(cleanup.defaultCleanupFilter.category, "");
});

test("删除按钮的 disabledReason 按状态与原因分开", () => {
  assert.match(cleanup.cleanupTriggerDisabledReason({ selectionCount: 0, isStale: false, hasLocalRoot: true, phase: "idle" }), /还没有选中/);
  assert.match(cleanup.cleanupTriggerDisabledReason({ selectionCount: 3, isStale: true, hasLocalRoot: true, phase: "idle" }), /重新扫描/);
  assert.match(cleanup.cleanupTriggerDisabledReason({ selectionCount: 3, isStale: false, hasLocalRoot: false, phase: "idle" }), /本机路径/);
  assert.match(cleanup.cleanupTriggerDisabledReason({ selectionCount: 3, isStale: false, hasLocalRoot: true, phase: "loading" }), /正在加载/);
  assert.equal(cleanup.cleanupTriggerDisabledReason({ selectionCount: 3, isStale: false, hasLocalRoot: true, phase: "idle" }), undefined);
});

test("重新扫描/暂停/继续/取消/重试失败项的 disabledReason", () => {
  assert.equal(cleanup.cleanupRescanDisabledReason({ isScanning: false, hasRoots: true }), undefined);
  assert.match(cleanup.cleanupRescanDisabledReason({ isScanning: true, hasRoots: true }), /正在扫描/);
  assert.match(cleanup.cleanupRescanDisabledReason({ isScanning: false, hasRoots: false }), /还没有可扫描/);

  assert.equal(cleanup.cleanupPauseDisabledReason("running"), undefined);
  assert.match(cleanup.cleanupPauseDisabledReason("paused"), /没有在运行/);
  assert.equal(cleanup.cleanupResumeDisabledReason("paused"), undefined);
  assert.match(cleanup.cleanupResumeDisabledReason("running"), /没有暂停/);
  assert.equal(cleanup.cleanupCancelDisabledReason("running"), undefined);
  assert.equal(cleanup.cleanupCancelDisabledReason("paused"), undefined);
  assert.match(cleanup.cleanupCancelDisabledReason("completed"), /没有在运行/);

  assert.match(cleanup.cleanupRetryFailedDisabledReason(null), /还没有清理结果/);
  assert.match(
    cleanup.cleanupRetryFailedDisabledReason({ deleted: 1, missing: 0, failed: 0, deletedBytes: 1, aborted: false, failedItems: [] }),
    /没有失败项/,
  );
  assert.equal(
    cleanup.cleanupRetryFailedDisabledReason({
      deleted: 1,
      missing: 0,
      failed: 1,
      deletedBytes: 1,
      aborted: false,
      failedItems: [{ rootId: "root", relativePath: "a.rar", name: "a.rar", reason: "EBUSY", message: "占用" }],
    }),
    undefined,
  );

  assert.match(cleanup.cleanupSelectSuggestedDisabledReason({ suggestedCount: 0, isStale: false }), /没有低风险项/);
  assert.match(cleanup.cleanupSelectSuggestedDisabledReason({ suggestedCount: 3, isStale: true }), /重新扫描/);
  assert.equal(cleanup.cleanupSelectSuggestedDisabledReason({ suggestedCount: 3, isStale: false }), undefined);
});

test("分页换算：越界页码夹回，空清单 start/end 为 0", () => {
  assert.deepEqual(cleanup.cleanupPaginationBounds(1, 50, 13678), { pageCount: 274, page: 1, start: 1, end: 50 });
  assert.deepEqual(cleanup.cleanupPaginationBounds(274, 50, 13678), { pageCount: 274, page: 274, start: 13651, end: 13678 });
  assert.deepEqual(cleanup.cleanupPaginationBounds(999, 50, 13678), { pageCount: 274, page: 274, start: 13651, end: 13678 });
  assert.deepEqual(cleanup.cleanupPaginationBounds(0, 50, 13678), { pageCount: 274, page: 1, start: 1, end: 50 });
  assert.deepEqual(cleanup.cleanupPaginationBounds(1, 50, 0), { pageCount: 1, page: 1, start: 0, end: 0 });
});

test("格式：字节、计数、时间戳都有稳定输出", () => {
  assert.equal(cleanup.formatCleanupBytes(0), "0 B");
  assert.equal(cleanup.formatCleanupBytes(999), "999 B");
  assert.equal(cleanup.formatCleanupBytes(1024), "1.00 KB");
  assert.equal(cleanup.formatCleanupBytes(10 * MiB), "10.0 MB");
  assert.equal(cleanup.formatCleanupBytes(50 * 1024 * MiB), "50.0 GB");
  assert.equal(cleanup.formatCleanupCount(13678), "13,678");
  assert.equal(cleanup.formatCleanupTimestamp(null), "还没有扫描过");
  assert.equal(cleanup.formatCleanupTimestamp(0), "还没有扫描过");
  assert.match(cleanup.formatCleanupTimestamp(Date.UTC(2026, 8, 13, 4, 5)), /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
});

test("新鲜度说明区分「完整」与「可能不完整」", () => {
  const fresh = cleanup.describeCleanupFreshness({ scannedAt: Date.UTC(2026, 8, 13, 4, 5), isStale: false });
  assert.match(fresh, /^清单来自 /);
  const stale = cleanup.describeCleanupFreshness({ scannedAt: null, isStale: true });
  assert.match(stale, /清单可能不完整/);
  assert.match(stale, /还没有扫描过/);
});

test("后台任务行的状态文案覆盖运行/暂停/完成/取消/失败", () => {
  assert.equal(cleanup.describeCleanupTaskRow({ phase: "idle", progress: null, result: null, error: null }), null);
  assert.equal(cleanup.describeCleanupTaskRow({ phase: "preparing", progress: null, result: null, error: null }), null);

  const running = cleanup.describeCleanupTaskRow({
    phase: "running",
    progress: { done: 12, total: 300, deletedBytes: 9_876_543, failedCount: 1, missingCount: 0, current: "a/b.mp4" },
    result: null,
    error: null,
  });
  assert.equal(running.statusText, "正在删除库外文件");
  assert.equal(running.percent, 4);
  assert.match(running.meta, /已完成 12\/300/);
  assert.match(running.meta, /已释放 9\.42 MB/);
  assert.match(running.meta, /失败 1/);

  const paused = cleanup.describeCleanupTaskRow({
    phase: "paused",
    progress: { done: 12, total: 300, deletedBytes: 0, failedCount: 0, missingCount: 0, current: "" },
    result: null,
    error: null,
  });
  assert.equal(paused.statusText, "库外文件清理已暂停");
  assert.match(paused.meta, /暂停后不会再领新的一批/);

  const completed = cleanup.describeCleanupTaskRow({
    phase: "completed",
    progress: null,
    result: { deleted: 298, missing: 1, failed: 1, deletedBytes: 123_456_789, aborted: false, failedItems: [] },
    error: null,
  });
  assert.equal(completed.statusText, "库外文件清理完成");
  assert.match(completed.meta, /已删除 298 个/);
  assert.match(completed.meta, /已消失 1 个/);
  assert.match(completed.meta, /失败 1 个/);

  const cancelled = cleanup.describeCleanupTaskRow({
    phase: "completed",
    progress: null,
    result: { deleted: 5, missing: 0, failed: 0, deletedBytes: 10, aborted: true, failedItems: [] },
    error: null,
  });
  assert.equal(cancelled.statusText, "库外文件清理已取消");

  const failed = cleanup.describeCleanupTaskRow({ phase: "failed", progress: null, result: null, error: "任务中断" });
  assert.equal(failed.statusText, "库外文件清理失败");
  assert.equal(failed.meta, "任务中断");
});

test("类别标签与风险文案来自共享常量，不在页面里另写一份", () => {
  assert.equal(cleanup.cleanupCategoryLabel("metadata-material"), "影片素材");
  assert.equal(cleanup.cleanupCategoryLabel("subtitle-unsupported"), "其他字幕");
  assert.equal(cleanup.cleanupCategoryLabel("没这个类别"), "其他");
  assert.match(cleanup.cleanupCategoryRiskNote("ephemeral-download"), /下载/);
  assert.match(cleanup.cleanupSmallVideoThresholdLabel(), /50 MiB/);
});

test("排序与每页数量选项稳定", () => {
  assert.deepEqual(cleanup.cleanupSortOptions.map((option) => option.value), ["size-desc", "size-asc", "mtime-desc", "path"]);
  assert.deepEqual(cleanup.cleanupPageSizeOptions.map((option) => option.value), [25, 50, 100, 200]);
  assert.deepEqual(cleanup.defaultCleanupFilter, { category: "", rootIds: [], query: "", sort: "size-desc" });
});
