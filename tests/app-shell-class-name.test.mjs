import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const shell = await importTsModule(new URL("../src/appShellClassName.ts", import.meta.url));
const { appShellClassRules, resolveAppShellClassName } = shell;

// 审计文档 F-1：这段条件原先是一行 15 个插值的模板字符串写在 JSX 里，"界面当前处于哪些状态"
// 只以 class 的形式存在，既没法断言也没法当视图模型用。抽出来之后它同时是视图拆分的切分依据。

const base = {
  theme: "dark",
  isDragActive: false,
  isPrivacyMode: false,
  isCinemaMode: false,
  isPhotoImmersive: false,
  activeView: "home",
  isIdleVisible: false,
  isRecommendationFeedVisible: false,
  isNonPlayerViewVisible: false,
  isPlaylistCollapsed: false,
  isFullscreen: false,
  isFullscreenPlaylistOpen: false,
};

test("只有主题时就是 app-shell + theme-*", () => {
  assert.equal(resolveAppShellClassName(base), "app-shell theme-dark");
  assert.equal(resolveAppShellClassName({ ...base, theme: "light" }), "app-shell theme-light");
});

test("每个状态各自加一个类名，顺序稳定", () => {
  const flags = [
    ["isDragActive", "drag-active"],
    ["isPrivacyMode", "privacy-mode"],
    ["isCinemaMode", "cinema-mode"],
    ["isPhotoImmersive", "photo-immersive"],
    ["isIdleVisible", "idle-view"],
    ["isRecommendationFeedVisible", "feed-view"],
    ["isNonPlayerViewVisible", "home-view"],
    ["isFullscreen", "player-fullscreen"],
    ["isFullscreenPlaylistOpen", "fullscreen-playlist-open"],
  ];
  for (const [flag, className] of flags) {
    const result = resolveAppShellClassName({ ...base, [flag]: true });
    assert.equal(result, `app-shell theme-dark ${className}`, `${flag} 应对应 ${className}`);
  }
  assert.equal(
    resolveAppShellClassName({ ...base, activeView: "photoViewer" }),
    "app-shell theme-dark photo-viewer-view",
  );
  assert.equal(
    resolveAppShellClassName({ ...base, activeView: "library" }),
    "app-shell theme-dark library-view",
  );
});

test("侧边列表折叠只在非全屏时生效（全屏有自己的类名，两个一起会互相打架）", () => {
  assert.match(
    resolveAppShellClassName({ ...base, isPlaylistCollapsed: true }),
    /playlist-collapsed/,
  );
  const inFullscreen = resolveAppShellClassName({ ...base, isPlaylistCollapsed: true, isFullscreen: true });
  assert.doesNotMatch(inFullscreen, /playlist-collapsed/);
  assert.match(inFullscreen, /player-fullscreen/);
});

test("多个状态同时成立时类名按清单顺序拼接，不重复", () => {
  const result = resolveAppShellClassName({
    ...base,
    isDragActive: true,
    isPrivacyMode: true,
    isNonPlayerViewVisible: true,
    isFullscreen: true,
  });
  assert.equal(result, "app-shell theme-dark drag-active privacy-mode home-view player-fullscreen");
  assert.equal(new Set(result.split(" ")).size, result.split(" ").length);
});

test("清单里的类名唯一（重复会让同一状态拼出两个一样的类）", () => {
  const names = appShellClassRules.map((rule) => rule.className);
  assert.equal(new Set(names).size, names.length);
});
