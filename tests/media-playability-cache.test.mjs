import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const playabilityCache = await importTsModule(new URL("../src/mediaPlayabilityCache.ts", import.meta.url));
const mediaUtils = await importTsModule(new URL("../src/playerMediaUtils.ts", import.meta.url));
const storage = await importTsModule(new URL("../src/playerStorage.ts", import.meta.url));

const createVideo = (id, extra = {}) => ({
  id,
  mediaRootId: "root-a",
  name: `${id}.avi`,
  relativePath: `${id}.avi`,
  url: `/media/${id}`,
  size: 10,
  lastModified: 1,
  ...extra,
});

/** 当前口径的探测结果：带确定的 containerUndemuxable、nonMonotonicPts 与 canTranscode。 */
const freshPlayability = {
  status: "remuxRecommended",
  reason: "此容器浏览器不能解封装，但内部编码可播：生成兼容 MP4 只换容器，不转码。",
  container: "avi",
  containerUndemuxable: true,
  nonMonotonicPts: false,
  canRemux: true,
  canTranscode: false,
};

/** 旧口径：没有 containerUndemuxable/canTranscode，不能提供当前提示与处理入口。 */
const stalePlayability = {
  status: "remuxRecommended",
  reason: "此容器浏览器不能解封装，但内部编码可播：生成兼容 MP4 只换容器，不转码。",
  container: "avi",
  canRemux: true,
};

test("only playability written in the current shape counts as probed", () => {
  assert.equal(playabilityCache.isUsableCachedPlayability(freshPlayability), true);
  // 旧缓存没有字段：既不会再探一次，也命不中画面区提示，必须当成"未探测"。
  assert.equal(playabilityCache.isUsableCachedPlayability(stalePlayability), false);
  assert.equal(playabilityCache.isUsableCachedPlayability(undefined), false);
  assert.equal(playabilityCache.isUsableCachedPlayability(null), false);
  // 探测失败占位也要带字段，否则会被判成旧记录反复重探。
  assert.equal(
    playabilityCache.isUsableCachedPlayability({
      status: "unknown",
      reason: "媒体探测失败。",
      containerUndemuxable: false,
      nonMonotonicPts: false,
      canTranscode: false,
    }),
    true,
  );
  // 缺少 nonMonotonicPts 的旧缓存必须判成失效重探。
  assert.equal(
    playabilityCache.isUsableCachedPlayability({
      status: "direct",
      reason: "视频可直接播放。",
      containerUndemuxable: false,
      canTranscode: false,
    }),
    false,
  );
});

test("cached media root scan drops playability written in the old shape", () => {
  const raw = JSON.stringify({
    version: storage.mediaRootScanCacheVersion,
    videos: [
      createVideo("stale", { playability: stalePlayability }),
      createVideo("fresh", { playability: freshPlayability }),
      createVideo("unprobed"),
    ],
    subtitles: [],
    scannedFiles: 3,
    filteredSmallVideos: 0,
    updatedAt: 1,
    metadata: { id: "global", name: "全局媒体库", mediaRoots: [] },
  });

  const cache = storage.parseCachedMediaRootScan(raw);
  assert.ok(cache, "当前版本的缓存应能解析");
  const byId = new Map(cache.videos.map((video) => [video.id, video]));
  // 旧记录必须被丢掉：留着它就等于"已探测过"，播放器不会再问服务端，画面区也就永远没有提示。
  assert.equal(byId.get("stale").playability, undefined);
  assert.deepEqual(byId.get("fresh").playability, freshPlayability);
  assert.equal(byId.get("unprobed").playability, undefined);
});

test("merging a rescan does not resurrect stale playability from the previous state", () => {
  const scanned = [createVideo("a"), createVideo("b")];
  const previous = [
    createVideo("a", { playability: stalePlayability }),
    createVideo("b", { playability: freshPlayability }),
  ];

  const merged = mediaUtils.mergeVideoRuntimeState(scanned, previous);
  const byId = new Map(merged.map((video) => [video.id, video]));

  assert.equal(byId.get("a").playability, undefined);
  assert.deepEqual(byId.get("b").playability, freshPlayability);
});

test("merging keeps a compatible MP4 url from the previous state", () => {
  const compatibleUrl = "/api/media/compatible-media/abc";
  const scanned = [createVideo("a")];
  const previous = [
    createVideo("a", { playability: { ...freshPlayability, compatibleUrl } }),
  ];

  const merged = mediaUtils.mergeVideoRuntimeState(scanned, previous);

  assert.equal(merged[0].playability.compatibleUrl, compatibleUrl);
  assert.equal(merged[0].playability.containerUndemuxable, true);
});
