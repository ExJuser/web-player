import assert from "node:assert/strict";
import test from "node:test";

import {
  collectExtraFanartNames,
  extraFanartDirectoryName,
  isExtraFanartDirectoryName,
  maxVideoFanarts,
  shouldUseFolderArtwork,
} from "../src/videoArtworkCore.mjs";
import { importTsModule } from "./importTsModule.mjs";

const storage = await importTsModule(new URL("../src/playerStorage.ts", import.meta.url));
const gallery = await importTsModule(new URL("../src/fanartGalleryCore.ts", import.meta.url));

test("collectExtraFanartNames keeps images in natural order and drops everything else", () => {
  const names = collectExtraFanartNames([
    "10.jpg",
    "2.jpg",
    "1.JPG",
    "1.jpg",
    "notes.txt",
    "bonus.mp4",
    ".hidden",
    "3.webp",
  ]);
  // 自然序（2 在 10 前面）、大小写重名只留一份、非图片扩展名全部丢掉。
  assert.deepEqual(names, ["1.JPG", "2.jpg", "3.webp", "10.jpg"]);
});

test("collectExtraFanartNames caps the strip and tolerates junk input", () => {
  const many = Array.from({ length: 40 }, (_, index) => `${index + 1}.jpg`);
  assert.equal(collectExtraFanartNames(many).length, maxVideoFanarts);
  // 截断发生在排序之后：拿到的是 1..30 而不是随便 30 张。
  assert.deepEqual(collectExtraFanartNames(many).slice(0, 3), ["1.jpg", "2.jpg", "3.jpg"]);
  assert.deepEqual(collectExtraFanartNames(null), []);
  assert.deepEqual(collectExtraFanartNames(["", "a", 42]), []);
});

test("extra fanart directory name is matched case insensitively", () => {
  assert.equal(extraFanartDirectoryName, "extrafanart");
  assert.equal(isExtraFanartDirectoryName("extrafanart"), true);
  assert.equal(isExtraFanartDirectoryName("ExtraFanart"), true);
  assert.equal(isExtraFanartDirectoryName(" extrafanart "), true);
  assert.equal(isExtraFanartDirectoryName("extrafanarts"), false);
  assert.equal(isExtraFanartDirectoryName(""), false);
  assert.equal(isExtraFanartDirectoryName(undefined), false);
});

test("folder level extrafanart is only claimed by directories that belong to one video", () => {
  // 目录里只有这一部影片：剧照归它。
  assert.equal(shouldUseFolderArtwork("MIDA-190.mp4", ["MIDA-190.mp4", "poster.jpg"]), true);
  // 同番号多碟：两张剧照属于同一部作品，可以共用。
  assert.equal(shouldUseFolderArtwork("MIDA-190-CD1.mp4", ["MIDA-190-CD1.mp4", "MIDA-190-CD2.mp4"]), true);
  // 混合目录（不同番号）：剧照归属不明，一个都不给，否则会串图。
  assert.equal(shouldUseFolderArtwork("MIDA-190.mp4", ["MIDA-190.mp4", "ABP-123.mp4"]), false);
});

test("media root scan cache keeps extrafanart paths and normalizes separators", () => {
  const cacheWith = (fanarts) => JSON.stringify({
    version: storage.mediaRootScanCacheVersion,
    videos: [{
      id: "video",
      name: "video.mp4",
      relativePath: "MIDA-190/video.mp4",
      url: "/media/video",
      size: 1,
      lastModified: 1,
      mediaRootId: "root",
      ...(fanarts === undefined ? {} : { fanarts }),
    }],
    subtitles: [],
    scannedFiles: 1,
    filteredSmallVideos: 0,
    metadata: { id: "global", name: "全局媒体库", videoCount: 1, scannedFiles: 1, updatedAt: 1, mediaRoots: [] },
    updatedAt: 1,
  });

  const parsed = storage.parseCachedMediaRootScan(cacheWith([
    "MIDA-190/extrafanart/1.jpg",
    "MIDA-190\\extrafanart\\2.jpg",
    "  ",
    7,
  ]));
  // 反斜杠统一成正斜杠，空白与非字符串被丢弃。
  assert.deepEqual(parsed.videos[0].fanarts, [
    "MIDA-190/extrafanart/1.jpg",
    "MIDA-190/extrafanart/2.jpg",
  ]);

  const many = storage.parseCachedMediaRootScan(
    cacheWith(Array.from({ length: 40 }, (_, index) => `MIDA-190/extrafanart/${index + 1}.jpg`)),
  );
  assert.equal(many.videos[0].fanarts.length, maxVideoFanarts);

  // 没有剧照时不留空字段：抽屉靠"有没有 fanarts"决定整块是否渲染。
  assert.equal("fanarts" in storage.parseCachedMediaRootScan(cacheWith(undefined)).videos[0], false);
  assert.equal("fanarts" in storage.parseCachedMediaRootScan(cacheWith([])).videos[0], false);
  assert.equal("fanarts" in storage.parseCachedMediaRootScan(cacheWith("a.jpg")).videos[0], false);
});

test("drawer grid collapses to six fanarts and only offers the gallery above that", () => {
  const urls = Array.from({ length: 12 }, (_, index) => `MIDA-190/extrafanart/${index + 1}.jpg`);

  // 12 张：抽屉只铺前 6 张，剩下 6 张进「查看全部 12 张」。
  const many = gallery.resolveFanartGalleryLayout(urls);
  assert.deepEqual(many.visibleUrls, urls.slice(0, 6));
  assert.equal(many.hiddenCount, 6);

  // 正好 6 张：全铺开，不出现「查看全部」入口。
  const exact = gallery.resolveFanartGalleryLayout(urls.slice(0, 6));
  assert.equal(exact.visibleUrls.length, 6);
  assert.equal(exact.hiddenCount, 0);

  // 3 张：全铺开，同样没有入口。
  const few = gallery.resolveFanartGalleryLayout(urls.slice(0, 3));
  assert.equal(few.visibleUrls.length, 3);
  assert.equal(few.hiddenCount, 0);

  assert.equal(gallery.collapsedFanartCount, 6);
  assert.deepEqual(gallery.resolveFanartGalleryLayout([]), { visibleUrls: [], hiddenCount: 0 });
});

test("drawer grid never collapses to nothing and ignores junk limits", () => {
  const urls = ["a.jpg", "b.jpg"];

  // 上限非法时回落到默认 6 张，而不是把所有剧照藏起来或整块消失。
  assert.deepEqual(gallery.resolveFanartGalleryLayout(urls, 0).visibleUrls, ["a.jpg"]);
  assert.equal(gallery.resolveFanartGalleryLayout(urls, Number.NaN).visibleUrls.length, 2);
  assert.equal(gallery.resolveFanartGalleryLayout(urls, -3).visibleUrls.length, 1);
  assert.equal(gallery.resolveFanartGalleryLayout(urls, 2.7).visibleUrls.length, 2);
  // 不修改入参，调用方拿到的列表可以安全地就地渲染。
  assert.deepEqual(urls, ["a.jpg", "b.jpg"]);
});

test("fanart timeline progress formatting and jump pre-roll calculation", () => {
  assert.equal(gallery.formatFanartTimelineProgress(null), "定位中…");
  assert.equal(
    gallery.formatFanartTimelineProgress({ phase: "scanning", phaseLabel: "扫描正片关键帧", done: 1800, total: 3600 }),
    "扫描正片关键帧 50%（30:00 / 1:00:00）",
  );
  assert.equal(
    gallery.formatFanartTimelineProgress({ phase: "scanning", phaseLabel: "扫描正片关键帧", done: 45, total: 0 }),
    "扫描正片关键帧（已处理 45 帧）",
  );
  assert.equal(
    gallery.formatFanartTimelineProgress({ phase: "refining", phaseLabel: "局部帧校准", done: 3, total: 8 }),
    "局部帧校准 3/8",
  );

  assert.equal(gallery.resolveFanartJumpTargetSeconds(0.5), 0);
  assert.equal(gallery.resolveFanartJumpTargetSeconds(120.5), 119);
  assert.equal(gallery.resolveFanartJumpTargetSeconds(Number.NaN), 0);
});
