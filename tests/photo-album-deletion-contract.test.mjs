import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const appSource = await readFile(new URL("../src/App.tsx", import.meta.url), "utf8");

/**
 * 看图删除的"从状态里摘掉一张图 / 一本图集"口径只有一份，在 src/photoAlbumDeletionState.ts
 * （纯函数 + 测试）。App 的两条删除流程都必须走它——审计文档 E-5 找到过的漂移正是
 * "同一件事写了两套，其中一套少做几步"，而删除这种不可逆操作少做一步就是数据不一致。
 *
 * 这里用源码断言把它钉住：App 里不允许再出现手写的图集重算（imageCount/totalSize/封面回退）。
 */

test("两条看图删除流程都走 photoAlbumDeletionState 的纯函数", () => {
  assert.match(appSource, /removePhotoFromAlbumState\(\{/, "删单张图必须走纯函数");
  assert.match(appSource, /removePhotoAlbumState\(\{/, "删图集必须走纯函数");
});

test("App 里不再手写图集计数/封面回退的重算", () => {
  // 允许的只有类型声明与透传；真正的重算（filter 后 reduce 出 count/size）必须留在纯函数里。
  assert.doesNotMatch(
    appSource,
    /imageCount:\s*remainingImages\.length/,
    "图集计数重算应留在 photoAlbumDeletionState",
  );
  assert.doesNotMatch(
    appSource,
    /totalSize:\s*remainingImages\.reduce/,
    "图集体积重算应留在 photoAlbumDeletionState",
  );
  assert.doesNotMatch(
    appSource,
    /coverImageUrl:\s*album\.coverImageUrl === photo\.url/,
    "封面回退应留在 photoAlbumDeletionState",
  );
});
