import assert from "node:assert/strict";
import test from "node:test";

import { parseTimeSeekSeconds } from "../server/casting/castMediaGateway.mjs";
import { createIdleCastQueue } from "../server/casting/idleCastQueue.mjs";

const items = [
  { videoId: "root:a", rootId: "root", relativePath: "a.mp4", title: "a", duration: 600, startTime: 120, endTime: 180 },
  { videoId: "root:b", rootId: "root", relativePath: "b.mp4", title: "b", duration: 600, startTime: 300, endTime: 360 },
];

const remote = (currentTime, extra = {}) => ({ state: "casting", currentTime, duration: 600, ...extra });

test("parses DLNA time seek headers", () => {
  assert.equal(parseTimeSeekSeconds("npt=00:02:30.000-"), 150);
  assert.equal(parseTimeSeekSeconds("npt=90"), 90);
  assert.equal(parseTimeSeekSeconds("npt=0"), 0);
  assert.equal(parseTimeSeekSeconds("bytes=0-"), null);
  assert.equal(parseTimeSeekSeconds(""), null);
});

test("advances on segment length when the device reports time from zero", async () => {
  let clock = 0;
  const loads = [];
  const queue = createIdleCastQueue({
    items, now: () => clock, pause: async () => {},
    // 起点写进媒体 URL 时，设备把这一段当独立媒体，RelTime 从 0 开始。
    load: async (item) => { loads.push(item.videoId); return { startPosition: item.startTime, urlStart: true }; },
  });
  // 第一段（120–180）在绝对口径下播到片尾：模拟 1 秒一次的心跳，时钟与位置同步推进。
  for (let second = 1; second <= 60; second += 1) {
    clock = (120 + second) * 1000;
    await queue.tick(remote(120 + second));
  }
  assert.equal(queue.state.index, 1, "第一段播满 60 秒应换段");
  assert.deepEqual(loads, ["root:b"]);
  // 第二段设备改报相对时间：从 0 起算，队列要按"本片段已播秒数"判定片尾。
  for (let second = 1; second <= 60; second += 1) {
    clock += 1000;
    await queue.tick(remote(second));
  }
  assert.equal(queue.state.index, 0, "相对口径下播满 60 秒应换回第一段");
  assert.deepEqual(loads, ["root:b", "root:a"]);
});

test("keeps absolute-position devices working with the same counter", async () => {
  let clock = 0;
  const queue = createIdleCastQueue({
    items, now: () => clock, pause: async () => {},
    load: async (item) => ({ startPosition: item.startTime, urlStart: false }),
  });
  for (let second = 1; second <= 59; second += 1) {
    clock = (120 + second) * 1000;
    await queue.tick(remote(120 + second));
  }
  assert.equal(queue.state.index, 0, "还没播到片尾不该换段");
  clock = 179.92 * 1000;
  await queue.tick(remote(179.92));
  assert.equal(queue.state.index, 1, "绝对口径播到片段末尾应换段");
  // 新片段起点 300：从 300 一秒一跳播到 359 只算 59 秒，再跳到 359.92 才满 60 秒。
  for (let second = 1; second <= 59; second += 1) {
    clock += 1000;
    await queue.tick(remote(300 + second));
  }
  assert.equal(queue.state.index, 1, "新片段应重新按自己的起点计时");
  clock += 1000;
  await queue.tick(remote(359.92));
  assert.equal(queue.state.index, 0, "播满 60 秒才换段");
});

test("does not treat load failures as progress and pauses after three in a row", async () => {
  let paused = 0;
  const queue = createIdleCastQueue({
    items, now: () => 0, pause: async () => { paused += 1; },
    load: async () => { throw new Error("电视无法读取影片"); },
  });
  await queue.fail("投屏断开");
  assert.equal(queue.state.paused, true);
  assert.equal(queue.state.failureCount, 3);
  assert.equal(queue.state.failures.length, 3);
  assert.equal(paused, 1);
});
