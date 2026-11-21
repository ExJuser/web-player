import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const storage = await importTsModule(new URL("../src/playerStorage.ts", import.meta.url));

const progress = { currentTime: 12, duration: 100, completed: false, updatedAt: 1700000000000 };

/**
 * 进度写入同时充当服务端"正在播放"的播放心跳（后台分析任务据此让路）。
 * 这里锁的是三种口径，缺一个都会让界面出现"停了播放还写着正在播放，全库升级自动让路"：
 * - 真的在播：带 playing=1 续心跳；
 * - 暂停/播完/离开播放器时补写的进度：playing=0，服务端立刻收掉心跳；
 * - 与播放无关的批量改写：不带参数，不动心跳。
 */
async function recordProgressWrite(options) {
  const originalFetch = globalThis.fetch;
  const requests = [];
  try {
    globalThis.fetch = async (url, init) => {
      requests.push({ url, init });
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "Content-Type": "application/json" } });
    };
    await storage.savePlayerProgress("root|video.mp4|100|200", progress, options);
    return requests[0];
  } finally {
    globalThis.fetch = originalFetch;
  }
}

test("a progress write during playback reports the heartbeat", async () => {
  const request = await recordProgressWrite({ playing: true });
  assert.equal(request.init.method, "PUT");
  assert.match(request.url, /\/api\/player-data\/progress\/[^?]+\?playing=1$/u);
  assert.deepEqual(JSON.parse(request.init.body), progress);
});

test("a progress write after playback stopped clears the heartbeat", async () => {
  const request = await recordProgressWrite({ playing: false });
  assert.match(request.url, /\?playing=0$/u, "暂停/停止后的收尾写入必须显式报 playing=0");
});

test("a progress write unrelated to playback leaves the heartbeat untouched", async () => {
  const request = await recordProgressWrite();
  assert.ok(!request.url.includes("playing="), "批量改写进度不该续播放心跳");
});
