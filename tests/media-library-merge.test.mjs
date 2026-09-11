import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const { preserveUnreadableRootItems, unreadableRootLabels } = await importTsModule(
  new URL("../src/mediaLibraryMerge.ts", import.meta.url),
);

const rootStatus = (id, status, extra = {}) => ({ id, label: id, status, videoCount: 0, scannedFiles: 0, updatedAt: 0, ...extra });
const video = (id, mediaRootId) => ({ id, mediaRootId });

test("keeps items from media roots the server reported as unreadable", () => {
  const previous = [
    video("local:a", "local"),
    video("local:b", "local"),
    video("browser:c", "browser"),
    video("gone:d", "gone"),
  ];
  const scanned = [video("local:a", "local")];
  const mediaRoots = [rootStatus("local", "ready"), rootStatus("browser", "needsAccess"), rootStatus("gone", "error")];

  const preserved = preserveUnreadableRootItems(scanned, previous, mediaRoots);

  // 关键：刷新不能把浏览器媒体库（needsAccess）和掉线的根静默清空。
  assert.deepEqual(preserved.map((item) => item.id), ["browser:c", "gone:d"]);
  assert.ok(!preserved.some((item) => item.id === "local:a"), "扫描已返回的条目不重复保留");
});

test("preserves nothing when every root scanned fine", () => {
  const previous = [video("local:a", "local")];
  const scanned = [video("local:a", "local")];
  assert.deepEqual(preserveUnreadableRootItems(scanned, previous, [rootStatus("local", "ready")]), []);
  assert.deepEqual(preserveUnreadableRootItems(scanned, previous, undefined), []);
});

test("preserved items are deduplicated and need a media root", () => {
  const previous = [video("browser:c", "browser"), video("browser:c", "browser"), { id: "no-root" }];
  const preserved = preserveUnreadableRootItems([], previous, [rootStatus("browser", "needsAccess")]);
  assert.deepEqual(preserved.map((item) => item.id), ["browser:c"]);
});

test("unreadableRootLabels names the roots so the notice can explain the cause", () => {
  assert.deepEqual(
    unreadableRootLabels([rootStatus("local", "ready"), rootStatus("b1", "needsAccess"), rootStatus("b2", "error")]),
    ["b1", "b2"],
  );
});
