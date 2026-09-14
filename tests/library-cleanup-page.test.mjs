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
  assert.equal(items.some((item) => cleanup.cleanupItemKey(item) === cleanup.cleanupItemKey(a)), true);

  items = cleanup.toggleExplicitCleanupSelection(items, a, false);
  assert.equal(items.length, 1);
  assert.equal(items.some((item) => cleanup.cleanupItemKey(item) === cleanup.cleanupItemKey(a)), false);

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

  let selection = cleanup.applyCleanupItemToggle(null, a, true);
  assert.equal(selection.mode, "explicit");
  assert.equal(selection.items.length, 1);

  selection = cleanup.applyCleanupItemToggle(selection, b, true);
  assert.equal(selection.items.length, 2);

  selection = cleanup.applyCleanupItemToggle(selection, a, false);
  assert.equal(selection.items.length, 1, "取消其中一个仍然是有选择");

  // 取消最后一个 → null：空选择会被服务端判成「选中的文件都不可删除」，不该发出去。
  selection = cleanup.applyCleanupItemToggle(selection, b, false);
  assert.equal(selection, null);

  // 退格键式地取消一个没选中的文件也不会产生空壳选择
  assert.equal(cleanup.applyCleanupItemToggle(null, a, false), null);
});

test("「全选（当前列表）」是追加：翻页再点会累积，已有选择一个都不丢", () => {
  const page1 = [
    createItem({ relativePath: "a/1.mp4" }),
    createItem({ relativePath: "a/2.mp4" }),
  ];
  const page2 = [
    createItem({ relativePath: "b/3.mp4" }),
    // 不可选项（正在下载）不能被全选带进去
    createItem({ relativePath: "b/4.mp4.bt.xltd", selectable: false, blockedReason: "属于正在下载的任务" }),
  ];

  const first = cleanup.appendCleanupPageSelection(null, page1);
  assert.equal(first.added.length, 2);
  assert.equal(first.selection.mode, "explicit");
  assert.equal(first.selection.items.length, 2);

  const second = cleanup.appendCleanupPageSelection(first.selection, page2);
  assert.equal(second.added.length, 1, "不可选项不进选择集");
  assert.deepEqual(
    second.selection.items.map((item) => item.relativePath),
    ["a/1.mp4", "a/2.mp4", "b/3.mp4"],
    "第二页是追加，不是替换",
  );

  // 同一页再点一次：没有新增，选择引用原样返回（按钮据此显示"都已经在已选里"）
  const again = cleanup.appendCleanupPageSelection(second.selection, page1);
  assert.equal(again.added.length, 0);
  assert.equal(again.selection, second.selection);
});

test("「全选（当前列表）」追加到按条件选择上：条件覆盖面之外才进追加列表", () => {
  const filter = { category: "metadata-material", rootIds: [], query: "", sort: "size-desc" };
  const querySelection = cleanup.createQueryCleanupSelection(filter);
  const covered = createItem({ relativePath: "m/fanart.mp4", category: "metadata-material" });
  const outside = createItem({ relativePath: "m/archive.rar", category: "archive" });

  const appended = cleanup.appendCleanupPageSelection(querySelection, [covered, outside]);
  assert.equal(appended.selection.mode, "query", "条件选择不会被降级成逐行选择");
  assert.deepEqual(appended.selection.filter, querySelection.filter);
  assert.deepEqual(
    appended.added.map((item) => item.relativePath),
    ["m/archive.rar"],
    "条件已经覆盖的条目不用再追加一遍，否则请求会白涨几千条",
  );
  assert.deepEqual(appended.selection.included.map((item) => item.relativePath), ["m/archive.rar"]);

  // 被用户取消过的条目，再点全选要选回来
  const withExcluded = { ...querySelection, excluded: [cleanup.createCleanupIdentity(covered)] };
  const reSelected = cleanup.appendCleanupPageSelection(withExcluded, [covered]);
  assert.deepEqual(reSelected.selection.excluded, []);
  assert.deepEqual(reSelected.added.map((item) => item.relativePath), ["m/fanart.mp4"]);
});

test("条件选择下的勾选状态与逐行取消：取消一行不会把整段条件选择丢光", () => {
  const filter = { category: "", rootIds: [], query: "fanart", sort: "size-desc" };
  const selection = cleanup.createQueryCleanupSelection(filter);
  const hit = createItem({ relativePath: "a/fanart1.mp4" });
  const miss = createItem({ relativePath: "a/trailer.mp4" });

  // 关键字命中的行看起来就是选中的（清单的勾选框靠它，否则"已选 2000 个"却没有一行打勾）
  const matchesSelection = cleanup.createCleanupSelectionMatcher(selection);
  assert.equal(matchesSelection(hit), true);
  assert.equal(matchesSelection(miss), false);

  const excludedOnce = cleanup.applyCleanupItemToggle(selection, hit, false);
  assert.equal(excludedOnce.mode, "query");
  assert.equal(cleanup.createCleanupSelectionMatcher(excludedOnce)(hit), false);
  assert.equal(excludedOnce.excluded.length, 1);

  const reChecked = cleanup.applyCleanupItemToggle(excludedOnce, hit, true);
  assert.equal(reChecked.excluded.length, 0);
  assert.equal(cleanup.createCleanupSelectionMatcher(reChecked)(hit), true);

  // 条件覆盖不到的行被手动勾上 → 进追加列表，服务端取并集
  const addedOnce = cleanup.applyCleanupItemToggle(selection, miss, true);
  assert.deepEqual(addedOnce.included.map((item) => item.relativePath), ["a/trailer.mp4"]);
});

test("目录选择状态只取最深规则，子规则与文件例外会标记半选", () => {
  const selection = {
    mode: "scopes",
    rootIds: ["root"],
    scanRevision: "scan",
    contentRevision: "content",
    protectionRevision: "protection",
    predicate: { category: "", query: "", risk: "all" },
    directoryRules: [
      { rootId: "root", directory: "A", selected: true },
      { rootId: "root", directory: "A/B", selected: false },
    ],
    fileOverrides: [{ ...cleanup.createCleanupIdentity(createItem({ relativePath: "A/C/keep.rar" })), selected: false }],
  };
  assert.deepEqual(cleanup.getCleanupDirectorySelectionState(selection, { rootId: "root", directory: "A/B" }), {
    selected: false,
    indeterminate: false,
  });
  assert.deepEqual(cleanup.getCleanupDirectorySelectionState(selection, { rootId: "root", directory: "A" }), {
    selected: true,
    indeterminate: true,
  });
});

test("筛选条件命中口径与服务端一致：分类、媒体库、关键字（% _ 当字面量）", () => {
  const filter = { category: "archive", rootIds: ["root"], query: "fan art", sort: "size-desc" };
  assert.equal(cleanup.cleanupFilterCoversItem(filter, createItem({ relativePath: "dir/fan art.rar" })), false, "分类不符");
  assert.equal(
    cleanup.cleanupFilterCoversItem({ ...filter, category: "archive" }, createItem({ relativePath: "dir/fan art.rar", category: "archive" })),
    true,
  );
  assert.equal(
    cleanup.cleanupFilterCoversItem({ ...filter, category: "" }, createItem({ rootId: "other", relativePath: "dir/fan art.rar", category: "archive" })),
    false,
    "媒体库不在筛选范围内",
  );
  // 关键字大小写不敏感，% 与 _ 不当通配符（服务端在 SQL 里转义过）
  const loose = { category: "", rootIds: [], query: "FAN", sort: "size-desc" };
  assert.equal(cleanup.cleanupFilterCoversItem(loose, createItem({ relativePath: "dir/fanart1.mp4" })), true);
  const literal = { category: "", rootIds: [], query: "%", sort: "size-desc" };
  assert.equal(cleanup.cleanupFilterCoversItem(literal, createItem({ relativePath: "dir/fanart1.mp4" })), false);
});

test("「全选（当前列表）」的禁用原因区分「没有可选项」与「都已经在已选里」", () => {
  assert.match(
    cleanup.cleanupSelectPageDisabledReason({ pageSelectableCount: 0, pagePendingCount: 0 }),
    /没有可选/,
  );
  assert.match(
    cleanup.cleanupSelectPageDisabledReason({ pageSelectableCount: 50, pagePendingCount: 0 }),
    /都已经在已选里/,
  );
  assert.equal(cleanup.cleanupSelectPageDisabledReason({ pageSelectableCount: 50, pagePendingCount: 3 }), undefined);
});

test("查询选择保存筛选条件与排除项，跨页不要求下载全部路径", () => {
  const filter = { category: "metadata-material", rootIds: ["root", "other"], query: "fanart", sort: "size-desc" };
  const selection = cleanup.createQueryCleanupSelection(filter, [
    { rootId: "root", relativePath: "a/fanart9.mp4", size: 1, mtime: 2 },
  ]);
  assert.equal(selection.mode, "query");
  assert.deepEqual(selection.filter, filter);
  assert.equal(selection.excluded.length, 1);
  assert.deepEqual(selection.included, [], "新建立的条件选择里没有追加项");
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
  assert.match(paused.meta, /暂停后不会再处理新文件/);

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
