import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const { createThumbnailDemandRegistry } = await importTsModule(
  new URL("../src/thumbnailDemand.ts", import.meta.url),
);

function createVideo(id) {
  return {
    id,
    name: `${id}.mp4`,
    relativePath: `${id}.mp4`,
    size: 1,
    lastModified: 1,
    mediaRootId: "root",
  };
}

test("同一影片被多处渲染时按引用计数登记，最后一个 release 才注销", () => {
  const registry = createThumbnailDemandRegistry();
  let notifications = 0;
  registry.subscribe(() => { notifications += 1; });

  const releaseFirst = registry.acquire(createVideo("a"));
  const releaseSecond = registry.acquire(createVideo("a"));

  assert.equal(registry.size(), 1);
  assert.deepEqual(registry.list().map((video) => video.id), ["a"]);
  assert.equal(notifications, 1);

  releaseFirst();
  assert.equal(registry.size(), 1, "还有一处引用，不能提前注销");
  assert.equal(notifications, 1);

  releaseSecond();
  assert.equal(registry.size(), 0);
  assert.equal(notifications, 2);
});

test("重复 release 不会把计数减成负数或误删别的登记", () => {
  const registry = createThumbnailDemandRegistry();
  const releaseA = registry.acquire(createVideo("a"));
  releaseA();
  releaseA();
  assert.equal(registry.size(), 0);

  const releaseB = registry.acquire(createVideo("b"));
  releaseA();
  assert.deepEqual(registry.list().map((video) => video.id), ["b"]);
  releaseB();
});

test("list 保持首次登记顺序，注销后重新登记排到末尾", () => {
  const registry = createThumbnailDemandRegistry();
  const releaseB = registry.acquire(createVideo("b"));
  registry.acquire(createVideo("a"));
  registry.acquire(createVideo("c"));

  assert.deepEqual(registry.list().map((video) => video.id), ["b", "a", "c"]);

  releaseB();
  registry.acquire(createVideo("b"));
  assert.deepEqual(registry.list().map((video) => video.id), ["a", "c", "b"]);
});

test("同一 id 的重复登记会换成最新的影片对象", () => {
  const registry = createThumbnailDemandRegistry();
  registry.acquire({ ...createVideo("a"), posterUrl: "/old.jpg" });
  registry.acquire({ ...createVideo("a"), posterUrl: "/new.jpg" });

  assert.equal(registry.get("a").posterUrl, "/new.jpg");
});

test("clear 会通知订阅方，且之后 list 为空", () => {
  const registry = createThumbnailDemandRegistry();
  registry.acquire(createVideo("a"));
  let notifications = 0;
  registry.subscribe(() => { notifications += 1; });

  registry.clear();

  assert.equal(registry.size(), 0);
  assert.deepEqual(registry.list(), []);
  assert.equal(notifications, 1);
});
