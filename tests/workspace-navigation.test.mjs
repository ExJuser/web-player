import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  buildWorkspaceNavItems,
  getWorkspaceLabel,
  resolveActiveWorkspace,
} from "../src/workspaceNavigation.ts";

test("resolveActiveWorkspace 将全部视图正确归一为顶栏工作区", () => {
  assert.equal(resolveActiveWorkspace({ activeView: "home" }), "home");
  assert.equal(resolveActiveWorkspace({ activeView: "library" }), "library");
  assert.equal(resolveActiveWorkspace({ activeView: "photos" }), "photos");
  assert.equal(resolveActiveWorkspace({ activeView: "photoViewer" }), "photos");
  assert.equal(resolveActiveWorkspace({ activeView: "explore", exploreSection: "actors" }), "actors");
  assert.equal(resolveActiveWorkspace({ activeView: "explore", exploreSection: "overview" }), "overview");
  assert.equal(resolveActiveWorkspace({ activeView: "explore" }), "overview");
  assert.equal(resolveActiveWorkspace({ activeView: "player" }), "player");
});

test("buildWorkspaceNavItems 在各工作区提供直达项与当前高亮，并按是否有在播视频显示播放器入口", () => {
  const itemsWithoutVideo = buildWorkspaceNavItems({
    activeWorkspace: "library",
    canShowExplore: true,
    hasCurrentVideo: false,
  });
  assert.deepEqual(
    itemsWithoutVideo.map((item) => [item.id, item.label, item.isCurrent]),
    [
      ["home", "首页", false],
      ["library", "片库", true],
      ["photos", "书架", false],
      ["actors", "演员", false],
      ["overview", "概览", false],
    ],
  );

  const itemsWithVideo = buildWorkspaceNavItems({
    activeWorkspace: "photos",
    canShowExplore: true,
    hasCurrentVideo: true,
  });
  assert.deepEqual(
    itemsWithVideo.map((item) => [item.id, item.isCurrent]),
    [
      ["home", false],
      ["library", false],
      ["photos", true],
      ["actors", false],
      ["overview", false],
      ["player", false],
    ],
  );

  const withoutExplore = buildWorkspaceNavItems({
    activeWorkspace: "home",
    canShowExplore: false,
    hasCurrentVideo: false,
  });
  assert.deepEqual(
    withoutExplore.map((item) => item.id),
    ["home", "library", "photos"],
  );
  assert.equal(withoutExplore.find((item) => item.id === "home")?.isCurrent, true);
});

test("getWorkspaceLabel 返回各工作区的中文标签", () => {
  assert.equal(getWorkspaceLabel("home"), "首页");
  assert.equal(getWorkspaceLabel("library"), "片库");
  assert.equal(getWorkspaceLabel("photos"), "书架");
  assert.equal(getWorkspaceLabel("actors"), "演员");
  assert.equal(getWorkspaceLabel("overview"), "概览");
  assert.equal(getWorkspaceLabel("player"), "播放器");
});

test("PlayerTopBar 在非首页视图保留直达工作区切换器、紧凑菜单与播放器入口", async () => {
  const [topBarSource, appSource] = await Promise.all([
    readFile(new URL("../src/PlayerTopBar.tsx", import.meta.url), "utf8"),
    readFile(new URL("../src/App.tsx", import.meta.url), "utf8"),
  ]);

  assert.match(topBarSource, /workspace-switcher/);
  assert.match(topBarSource, /workspace-compact-nav/);
  assert.match(topBarSource, /buildWorkspaceNavItems/);
  assert.match(topBarSource, /modeMenuItems[\s\S]*item\.id !== "home"/);
  assert.match(topBarSource, /aria-current=\{item\.isCurrent \? "page" : undefined\}/);
  assert.match(appSource, /resolveActiveWorkspace\(\{/);
  assert.match(appSource, /onShowPlayer:\s*openPlayerView/);
});
