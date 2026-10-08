import test from "node:test";
import assert from "node:assert/strict";

import {
  findMediaRootsByDirectoryName,
  formatMediaRootDirectoryClaim,
  mediaRootDirectoryName,
  normalizeMediaRootDirectoryName,
  resolveMediaRootAddDecision,
} from "../src/mediaRootDirectoryMatch.mjs";

function createBrowserRoot(overrides = {}) {
  return {
    id: "media-f",
    label: "JAV",
    basename: "学习资料",
    path: "学习资料",
    source: "browser",
    localPath: "F:\\学习资料",
    ...overrides,
  };
}

test("同名但句柄证明不了身份时交给用户裁决，不再直接判为已添加", () => {
  const roots = [createBrowserRoot()];

  const decision = resolveMediaRootAddDecision({
    roots,
    directoryName: "学习资料",
    handleMatchedRootId: null,
  });

  assert.equal(decision.kind, "ambiguous");
  assert.deepEqual(decision.candidates.map((root) => root.id), ["media-f"]);
});

test("句柄 isSameEntry 证明成立时才算已添加", () => {
  const roots = [createBrowserRoot()];

  const decision = resolveMediaRootAddDecision({
    roots,
    directoryName: "学习资料",
    handleMatchedRootId: "media-f",
  });

  assert.equal(decision.kind, "existing");
  assert.equal(decision.root.id, "media-f");
});

test("句柄指向已经被移除的库时不能判定已添加", () => {
  assert.equal(
    resolveMediaRootAddDecision({ roots: [], directoryName: "学习资料", handleMatchedRootId: "media-f" }).kind,
    "new",
  );

  const decision = resolveMediaRootAddDecision({
    roots: [createBrowserRoot()],
    directoryName: "学习资料",
    handleMatchedRootId: "media-f-gone",
  });
  assert.equal(decision.kind, "ambiguous");
});

test("没有任何同名库时正常新增", () => {
  const decision = resolveMediaRootAddDecision({
    roots: [createBrowserRoot()],
    directoryName: "欧美",
    handleMatchedRootId: null,
  });

  assert.equal(decision.kind, "new");
});

test("多个同名库全部列出来，供用户区分", () => {
  const decision = resolveMediaRootAddDecision({
    roots: [
      createBrowserRoot(),
      createBrowserRoot({ id: "media-g", label: "JAV-G", localPath: "G:\\学习资料" }),
      createBrowserRoot({ id: "media-e", label: "JAV-E", basename: "待整理", path: "待整理" }),
    ],
    directoryName: "学习资料",
  });

  assert.equal(decision.kind, "ambiguous");
  assert.deepEqual(decision.candidates.map((root) => root.localPath), ["F:\\学习资料", "G:\\学习资料"]);
});

test("目录名比较忽略大小写与全角差异，并兼容只有 path 的裸配置", () => {
  assert.equal(normalizeMediaRootDirectoryName("  Anime  "), "anime");
  assert.equal(normalizeMediaRootDirectoryName("Ａｎｉｍｅ"), "anime");
  assert.equal(mediaRootDirectoryName({ path: "D:\\Media\\Anime" }), "anime");
  assert.equal(
    findMediaRootsByDirectoryName([{ id: "anime", path: "Anime" }], "anime").length,
    1,
  );
});

test("无名目录不会匹配到任何库（避免空名字把所有库都当候选）", () => {
  assert.deepEqual(findMediaRootsByDirectoryName([createBrowserRoot()], "   "), []);
  assert.equal(resolveMediaRootAddDecision({ directoryName: "" }).kind, "new");
});

test("候选说明必须带本机路径，未配置时也要说清楚", () => {
  assert.equal(
    formatMediaRootDirectoryClaim(createBrowserRoot()),
    "「JAV」浏览器目录：学习资料 · 本机路径：F:\\学习资料",
  );
  assert.equal(
    formatMediaRootDirectoryClaim(createBrowserRoot({ localPath: "" })),
    "「JAV」浏览器目录：学习资料 · 本机路径：未配置",
  );
  assert.equal(
    formatMediaRootDirectoryClaim({ id: "local", label: "番剧", path: "G:\\番剧", source: "local" }),
    "「番剧」本机路径：G:\\番剧",
  );
});
