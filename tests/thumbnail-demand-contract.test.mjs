import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

/**
 * 缩略图需求登记契约。
 *
 * 这一层守的是"累计排行 Top 10 空了几个月"的根因：缩略图由组件渲染，
 * 但需求清单是 App 里另一份手写并集，新增界面忘了同步就永远只显示编号。
 * 现在需求由 `useVideoThumbnail` 在挂载时登记，App 不再维护清单。
 */

async function readSource(relativePath) {
  return await readFile(new URL(relativePath, import.meta.url), "utf8");
}

test("App 不再维护手写的缩略图需求清单", async () => {
  const source = await readSource("../src/App.tsx");
  assert.equal(source.includes("createThumbnailQueueVideoIds"), false);
  assert.equal(source.includes("thumbnailQueueVideoIds"), false);
  assert.equal(source.includes("useThumbnailQueueController"), false);
  assert.equal(source.includes("useThumbnailScheduler"), true);
});

test("缩略图状态订阅统一走 useVideoThumbnail，并在挂载时登记需求", async () => {
  const source = await readSource("../src/useVideoThumbnail.ts");
  assert.equal(source.includes("thumbnailDemand.acquire"), true);
  assert.equal(source.includes("playlistThumbnailStore.subscribe"), true);

  // 这两个组件曾经绕过 hook 直接读 store：那样不会登记需求，也绕开了新的失败自愈。
  for (const file of ["../src/PlaylistItemCard.tsx", "../src/VideoSearchResultItem.tsx"]) {
    const component = await readSource(file);
    assert.equal(component.includes("playlistThumbnailStore"), false, `${file} 不应再直接依赖 store`);
    assert.equal(component.includes("useVideoThumbnail"), true, `${file} 应通过 useVideoThumbnail 订阅`);
  }
});

test("所有渲染缩略图的表面都走登记式 hook", async () => {
  const surfaces = [
    "../src/HomeVideoCards.tsx",
    "../src/HomeResumeSection.tsx",
    "../src/HomeTagExplorerDialog.tsx",
    "../src/ActorDashboardSection.tsx",
    "../src/WatchActivityCalendar.tsx",
  ];
  for (const file of surfaces) {
    const source = await readSource(file);
    assert.equal(source.includes("useVideoThumbnail"), true, `${file} 应使用 useVideoThumbnail`);
  }

  // 累计排行是通过 HomeCardThumbnail 渲染的：只要它仍走这个组件，
  // 就自动获得需求登记，不需要再回 App 加一行。
  const insights = await readSource("../src/SpecialInsightsCard.tsx");
  assert.equal(insights.includes("HomeCardThumbnail"), true);
});

test("删掉的旧需求清单函数不能以同名方式回潮", async () => {
  const uiState = await readSource("../src/playerUiState.ts");
  assert.equal(uiState.includes("createThumbnailQueueVideoIds"), false);
  assert.equal(uiState.includes("createPlaylistThumbnailVideos"), false);
  assert.equal(uiState.includes("createWatchActivityCarouselVideoIds"), false);
});

test("调度器走批量状态接口，并保留旧服务端兜底", async () => {
  const scheduler = await readSource("../src/thumbnailScheduler.ts");
  assert.equal(scheduler.includes("queryThumbnailStates"), true);
  assert.equal(scheduler.includes("generateBrowserVideoThumbnail"), true);
  assert.equal(scheduler.includes("legacyThumbnailModeUntil"), true);
  // 逐张 blob 拉取/逐张 POST generate 只允许出现在 legacy 兜底里，不能回到主链路
  assert.equal(scheduler.includes("findCachedThumbnailUrl"), true);
  assert.equal(scheduler.includes("loadAvailableVideoThumbnail"), false);
  assert.equal(scheduler.includes("generateServerThumbnail"), false);

  const plugin = await readSource("../server/playerDataApiPlugin.mjs");
  assert.equal(plugin.includes("thumbnailQuery"), true);
  assert.equal(plugin.includes("thumbnailDiagnostics"), true);
  assert.equal(plugin.includes("thumbnailJobFailures"), true);
});
