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

test("buildMediaRootDisplayMap disambiguates duplicate labels by drive letter first", () => {
  const map = mediaPathUtils.buildMediaRootDisplayMap([
    { id: "r1", label: "JAV", source: "browser", path: "待整理", localPath: "E:\\学习资料" },
    { id: "r2", label: "欧美AV", source: "browser", path: "欧美", localPath: "F:\\欧美" },
    { id: "r3", label: "JAV", source: "browser", path: "学习资料", localPath: "F:\\学习资料" },
    { id: "r4", label: "JAV", source: "browser", path: "迅雷下载", localPath: "D:\\迅雷下载" },
  ]);

  // 不重名保持原样，但仍提供完整路径 tooltip
  assert.deepEqual(map.get("r2"), {
    label: "欧美AV",
    disambiguator: null,
    displayLabel: "欧美AV",
    tooltip: "F:\\欧美",
  });
  // 同名媒体库按盘符区分
  assert.deepEqual(map.get("r1"), {
    label: "JAV",
    disambiguator: "E:",
    displayLabel: "JAV · E:",
    tooltip: "E:\\学习资料",
  });
  assert.deepEqual(map.get("r3"), {
    label: "JAV",
    disambiguator: "F:",
    displayLabel: "JAV · F:",
    tooltip: "F:\\学习资料",
  });
  assert.deepEqual(map.get("r4"), {
    label: "JAV",
    disambiguator: "D:",
    displayLabel: "JAV · D:",
    tooltip: "D:\\迅雷下载",
  });
});

test("buildMediaRootDisplayMap escalates from drive to folder, full path, and sequence on collisions", () => {
  // 同盘符下不同目录展开为 盘符\目录；另一盘符仍保持最简盘符
  const sameDrive = mediaPathUtils.buildMediaRootDisplayMap([
    { id: "a", label: "JAV", source: "local", path: "E:\\待整理" },
    { id: "b", label: "JAV", source: "local", path: "E:\\已整理" },
    { id: "c", label: "JAV", source: "local", path: "F:\\学习资料" },
  ]);
  assert.equal(sameDrive.get("a")?.disambiguator, "E:\\待整理");
  assert.equal(sameDrive.get("b")?.disambiguator, "E:\\已整理");
  assert.equal(sameDrive.get("c")?.disambiguator, "F:");

  // 同盘符深层同名目录展开完整路径
  const deepSameName = mediaPathUtils.buildMediaRootDisplayMap([
    { id: "a", label: "JAV", source: "local", path: "E:\\2024\\JAV" },
    { id: "b", label: "JAV", source: "local", path: "E:\\2025\\JAV" },
  ]);
  assert.equal(deepSameName.get("a")?.disambiguator, "E:\\2024\\JAV");
  assert.equal(deepSameName.get("b")?.disambiguator, "E:\\2025\\JAV");

  // browser 源无 localPath 时优先用不同目录名；完全无法区分时用序号兜底
  const browserOnly = mediaPathUtils.buildMediaRootDisplayMap([
    { id: "a", label: "JAV", source: "browser", path: "待整理" },
    { id: "b", label: "JAV", source: "browser", path: "迅雷下载" },
  ]);
  assert.equal(browserOnly.get("a")?.disambiguator, "待整理");
  assert.equal(browserOnly.get("b")?.disambiguator, "迅雷下载");

  const identicalFallback = mediaPathUtils.buildMediaRootDisplayMap([
    { id: "a", label: "JAV", source: "browser", path: "JAV" },
    { id: "b", label: "JAV", source: "browser", path: "JAV" },
  ]);
  assert.equal(identicalFallback.get("a")?.disambiguator, "#1");
  assert.equal(identicalFallback.get("b")?.disambiguator, "#2");
});
