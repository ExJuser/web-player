import assert from "node:assert/strict";
import test from "node:test";

import { resolveTopBarFallbackText } from "../src/topBarFallbackText.ts";

const base = {
  isPrivacyMode: false,
  isExploreViewVisible: false,
  isPhotoAlbumViewVisible: false,
  photoAlbumTitle: "",
  isNonPlayerViewVisible: false,
  currentVideoPath: "show/MKBD-03.mp4",
  message: "已清理 3 个库外文件",
};

test("发现播放器视图显示当前影片路径，没有当前影片才用全局提示兜底", () => {
  assert.equal(resolveTopBarFallbackText(base), "show/MKBD-03.mp4");
  assert.equal(resolveTopBarFallbackText({ ...base, currentVideoPath: "" }), "已清理 3 个库外文件");
  assert.equal(resolveTopBarFallbackText({ ...base, currentVideoPath: null }), "已清理 3 个库外文件");
});

test("整页功能视图（库外文件清理、挂机…）不在顶栏残留上一个影片的片名", () => {
  // 清理页：activeView === "cleanup" 且非隐私模式下 isNonPlayerViewVisible 为 true。
  assert.equal(resolveTopBarFallbackText({ ...base, isNonPlayerViewVisible: true }), "");
  // 挂机视图：顶栏本来就 display:none，口径同样必须是空串。
  assert.equal(
    resolveTopBarFallbackText({ ...base, isNonPlayerViewVisible: true, currentVideoPath: "" }),
    "",
  );
  // 首页：中间那块归搜索框（PlayerTopBar 自己的分支），兜底同样不该给片名。
  assert.equal(resolveTopBarFallbackText({ ...base, isNonPlayerViewVisible: true }), "");
});

test("概览与演员是并列模式，顶栏标签跟着当前 section 走；看图仍是图集名", () => {
  assert.equal(
    resolveTopBarFallbackText({ ...base, isExploreViewVisible: true, exploreSection: "overview", isNonPlayerViewVisible: true }),
    "概览",
  );
  assert.equal(
    resolveTopBarFallbackText({ ...base, isExploreViewVisible: true, exploreSection: "actors", isNonPlayerViewVisible: true }),
    "演员",
  );
  assert.equal(
    resolveTopBarFallbackText({ ...base, isExploreViewVisible: true, isNonPlayerViewVisible: true }),
    "概览",
    "缺少 section 时按默认概览处理",
  );
  assert.equal(
    resolveTopBarFallbackText({ ...base, isPhotoAlbumViewVisible: true, isNonPlayerViewVisible: true, photoAlbumTitle: "某图集" }),
    "某图集",
  );
  assert.equal(
    resolveTopBarFallbackText({ ...base, isPhotoAlbumViewVisible: true, isNonPlayerViewVisible: true }),
    "",
    "图集列表视图不给标签",
  );
  assert.equal(resolveTopBarFallbackText({ ...base, isPrivacyMode: true, isNonPlayerViewVisible: true }), "正在播放：推荐视频");
});
