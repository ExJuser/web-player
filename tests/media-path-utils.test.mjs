import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const mediaPathUtils = await importTsModule(new URL("../src/mediaPathUtils.ts", import.meta.url));

test("extracts file base names without extensions from local and relative paths", () => {
  assert.equal(mediaPathUtils.baseNameWithoutExtension("Show/E01.mkv"), "E01");
  assert.equal(mediaPathUtils.baseNameWithoutExtension("Show\\E02.ass"), "E02");
  assert.equal(mediaPathUtils.baseNameWithoutExtension("README"), "README");
  assert.equal(mediaPathUtils.baseNameWithoutExtension(".hidden"), "");
});

test("extracts directory parts from relative paths", () => {
  assert.deepEqual(mediaPathUtils.directoryPartsOf("Root/Season 1/E01.mkv"), ["Root", "Season 1"]);
  assert.deepEqual(mediaPathUtils.directoryPartsOf("Root\\Season 2\\E02.mkv"), ["Root", "Season 2"]);
  assert.deepEqual(mediaPathUtils.directoryPartsOf("E01.mkv"), []);
});

test("falls back to media root id, folder name, or temporary media label", () => {
  assert.equal(mediaPathUtils.fallbackMediaRootLabelForVideo({ mediaRootId: "root-anime", relativePath: "Show/E01.mkv" }), "root-anime");
  assert.equal(mediaPathUtils.fallbackMediaRootLabelForVideo({ relativePath: "Show/E01.mkv" }), "Show");
  assert.equal(mediaPathUtils.fallbackMediaRootLabelForVideo({ relativePath: "E01.mkv" }), "临时媒体");
});

test("resolves the on-disk absolute path of a media root from its source", () => {
  // browser 源只有 `localPath` 是本机绝对路径（`path` 是浏览器给的目录名）。
  assert.equal(
    mediaPathUtils.localRootPathForMediaRoot({ source: "browser", path: "学习资料", localPath: "G:\\学习资料" }),
    "G:\\学习资料",
  );
  // local 源的本机路径就在 `path` 上：这里再去找 localPath 会让所有按钮永远灰着。
  assert.equal(
    mediaPathUtils.localRootPathForMediaRoot({ source: "local", path: "D:\\media\\anime" }),
    "D:\\media\\anime",
  );
  // 没配置本机路径（browser 源只有目录名）与缺字段都必须给出 null，交给调用方说明原因。
  assert.equal(mediaPathUtils.localRootPathForMediaRoot({ source: "browser", path: "学习资料" }), null);
  assert.equal(mediaPathUtils.localRootPathForMediaRoot({ source: "browser", path: "学习资料", localPath: "   " }), null);
  assert.equal(mediaPathUtils.localRootPathForMediaRoot(null), null);
});
