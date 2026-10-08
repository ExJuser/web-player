import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const { updateVideoInList } = await importTsModule(new URL("../src/videoListUpdates.ts", import.meta.url));

const video = (id, extra = {}) => ({ id, name: `${id}.mp4`, ...extra });

// 审计文档 E-3：这三处改动原先写在 setState updater 里顺手改 ref（updater 必须纯函数）。
// 抽成纯函数后，"没变化就返回原数组"是调用方跳过 setState 与 ref 写入的依据。

test("找不到目标影片时返回原数组（调用方据此不写 ref、不 setState）", () => {
  const videos = [video("a"), video("b")];
  const next = updateVideoInList(videos, "missing", () => video("missing"));
  assert.equal(next, videos);
});

test("resolver 返回 null 或原对象都算没变化", () => {
  const videos = [video("a"), video("b")];
  assert.equal(updateVideoInList(videos, "a", () => null), videos);
  assert.equal(updateVideoInList(videos, "a", (item) => item), videos);
});

test("命中时返回新数组，只替换目标那一项", () => {
  const first = video("a", { duration: 10 });
  const second = video("b", { duration: 20 });
  const videos = [first, second];
  const next = updateVideoInList(videos, "a", (item) => ({ ...item, duration: 99 }));
  assert.notEqual(next, videos);
  assert.equal(next[0].duration, 99);
  // 其他条目保持同一引用：避免整表 copy 触发下游 memo 失效
  assert.equal(next[1], second);
  // 原数组不被修改
  assert.equal(videos[0].duration, 10);
});

test("同一 id 出现多次时全部替换（id 本应唯一，这里保证不会漏掉后面那条）", () => {
  const videos = [video("a"), video("a")];
  const next = updateVideoInList(videos, "a", (item) => ({ ...item, name: "changed.mp4" }));
  assert.equal(next[0].name, "changed.mp4");
  assert.equal(next[1].name, "changed.mp4");
});
