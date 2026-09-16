import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const manager = await importTsModule(new URL("../src/tagManager.ts", import.meta.url));
const storage = await importTsModule(new URL("../src/playerStorage.ts", import.meta.url));

const videoTags = {
  "root-a/1.mkv": ["剧情", "美腿"],
  "root-a/2.mkv": ["剧情", "搞笑"],
  "root-b/3.mkv": ["剧情", "搞笑"],
};

test("隐藏清单只过滤显示，不改动影片标签数据", () => {
  const hiddenKeys = manager.createHiddenTagKeySet([{ key: "剧情", label: "剧情", hiddenAt: 1 }]);
  const visible = manager.filterHiddenVideoTags(videoTags, hiddenKeys);

  assert.deepEqual(visible, {
    "root-a/1.mkv": ["美腿"],
    "root-a/2.mkv": ["搞笑"],
    "root-b/3.mkv": ["搞笑"],
  });
  // 原始数据必须原样保留：删除是软删除，播放时长/标签数据都不动。
  assert.deepEqual(videoTags["root-a/1.mkv"], ["剧情", "美腿"]);
});

test("没有隐藏项时原样返回同一个对象，避免白白换 memo 身份", () => {
  const visible = manager.filterHiddenVideoTags(videoTags, new Set());
  assert.equal(visible, videoTags);
});

test("隐藏清单里的标签即使已经没有影片使用，也留在管理清单里可恢复", () => {
  const entries = manager.createTagManagerEntries({
    videoTags,
    hiddenTags: [{ key: "已没人用", label: "已没人用", hiddenAt: 20 }],
  });
  const orphan = entries.find((entry) => entry.key === "已没人用");
  assert.ok(orphan, "隐藏但零使用的标签必须仍可恢复");
  assert.equal(orphan.videoCount, 0);
  assert.equal(orphan.isHidden, true);
});

test("管理清单统计全库使用量，并标出演员标签", () => {
  const entries = manager.createTagManagerEntries({
    videoTags,
    hiddenTags: [{ key: "搞笑", label: "搞笑", hiddenAt: 5 }],
    actorTagDefinitions: { 美腿: { key: "美腿", label: "美腿", updatedAt: 1 } },
  });
  const byKey = new Map(entries.map((entry) => [entry.key, entry]));

  assert.equal(byKey.get("剧情").videoCount, 3);
  assert.equal(byKey.get("搞笑").videoCount, 2);
  assert.equal(byKey.get("搞笑").isHidden, true);
  assert.equal(byKey.get("搞笑").hiddenAt, 5);
  assert.equal(byKey.get("美腿").isActorTag, true);
  assert.equal(byKey.get("剧情").isActorTag, false);
  // 未隐藏的排在已隐藏之前
  assert.ok(entries.findIndex((entry) => entry.key === "剧情") < entries.findIndex((entry) => entry.key === "搞笑"));
});

test("重命名会改写所有影片里的标签，并在目标同名时合并", () => {
  const renamed = manager.renameVideoTag({ videoTags, fromKey: "搞笑", toLabel: "喜剧" });

  assert.deepEqual(renamed.affectedVideoIds, ["root-a/2.mkv", "root-b/3.mkv"]);
  assert.equal(renamed.mergedVideoCount, 0);
  assert.deepEqual(renamed.videoTags["root-a/2.mkv"], ["剧情", "喜剧"]);
  assert.deepEqual(renamed.videoTags["root-b/3.mkv"], ["剧情", "喜剧"]);
  assert.deepEqual(renamed.videoTags["root-a/1.mkv"], ["剧情", "美腿"]);

  const merged = manager.renameVideoTag({ videoTags, fromKey: "美腿", toLabel: "剧情" });
  assert.deepEqual(merged.videoTags["root-a/1.mkv"], ["剧情"], "目标标签已存在时只做去重合并");
  assert.equal(merged.mergedVideoCount, 1);
});

test("重命名保留标签在原影片里的位置，且名字会去掉首尾空白", () => {
  const renamed = manager.renameVideoTag({ videoTags, fromKey: "剧情", toLabel: "  主线故事  " });
  assert.deepEqual(renamed.videoTags["root-a/1.mkv"], ["主线故事", "美腿"]);
  assert.equal(renamed.nextLabel, "主线故事");
});

test("重命名目标为空或未变化时不改数据", () => {
  const same = manager.renameVideoTag({ videoTags, fromKey: "剧情", toLabel: "剧情" });
  assert.equal(same.videoTags, videoTags);
  assert.deepEqual(same.affectedVideoIds, []);

  const blank = manager.renameVideoTag({ videoTags, fromKey: "剧情", toLabel: "   " });
  assert.equal(blank.videoTags, videoTags);
});

test("隐藏与恢复：重复隐藏只更新时间，恢复按 key 移除", () => {
  const hidden = manager.hideVideoTag([], { key: "剧情", label: "剧情" }, 100);
  assert.deepEqual(hidden, [{ key: "剧情", label: "剧情", hiddenAt: 100 }]);

  const reHidden = manager.hideVideoTag(hidden, { key: "剧情", label: "剧情" }, 200);
  assert.equal(reHidden.length, 1);
  assert.equal(reHidden[0].hiddenAt, 200);

  assert.deepEqual(manager.restoreVideoTags(reHidden, ["剧情"]), []);
  assert.deepEqual(manager.restoreVideoTags(reHidden, ["不存在的 key"]), reHidden);
});

test("重命名会同步最近使用标签并去重", () => {
  const recentTags = [
    { key: "搞笑", label: "搞笑", usedAt: 3 },
    { key: "剧情", label: "剧情", usedAt: 2 },
  ];
  assert.deepEqual(manager.renameRecentVideoTags(recentTags, "搞笑", "剧情"), [
    { key: "剧情", label: "剧情", usedAt: 3 },
  ]);
});

test("偏好解析：隐藏清单做归一化、按 key 去重并按时间倒序", () => {
  const parsed = storage.parseHiddenVideoTags([
    { key: "", label: "剧情", hiddenAt: 1 },
    { key: "美腿", label: "  美腿  ", hiddenAt: 10 },
    { key: "美腿", label: "美腿", hiddenAt: 5 },
    { key: "搞笑", label: "搞笑" },
    { label: 42 },
    null,
  ]);

  assert.deepEqual(parsed, [
    { key: "美腿", label: "美腿", hiddenAt: 10 },
    { key: "剧情", label: "剧情", hiddenAt: 1 },
    { key: "搞笑", label: "搞笑", hiddenAt: 0 },
  ]);
  assert.deepEqual(storage.parseHiddenVideoTags("不是数组"), []);
  assert.deepEqual(storage.parsePlayerPreferences({}).hiddenVideoTags, []);
  assert.deepEqual(
    storage.getPersistedPlayerPreferences(storage.parsePlayerPreferences({
      hiddenVideoTags: [{ key: "剧情", label: "剧情", hiddenAt: 7 }],
    })).hiddenVideoTags,
    [{ key: "剧情", label: "剧情", hiddenAt: 7 }],
  );
});
