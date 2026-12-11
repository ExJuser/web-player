import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

/**
 * 搜索历史是"两个入口共用一份实现"的功能：首页顶部浮层与播放器侧边搜索都要能显示、
 * 回填、清空。任何一个入口漏接 props，都会表现成"那边点了没反应"，
 * 所以这里用源码契约把两处接线和浅色/深色样式一起钉住（UI 改动只做静态自检）。
 */

const appSource = await readFile(new URL("../src/App.tsx", import.meta.url), "utf8");
const topBarSource = await readFile(new URL("../src/PlayerTopBar.tsx", import.meta.url), "utf8");
const playlistPanelSource = await readFile(new URL("../src/PlaylistPanel.tsx", import.meta.url), "utf8");
const searchViewSource = await readFile(new URL("../src/VideoSearchView.tsx", import.meta.url), "utf8");
const stylesSource = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");

test("search view renders the history panel with a local clear confirmation", () => {
  assert.match(searchViewSource, /搜索历史/);
  assert.match(searchViewSource, /清空搜索历史/);
  assert.match(searchViewSource, /确认清空/);
  assert.match(searchViewSource, /video-search-history-chip/);
  // 面板只在"没有关键词 + 输入框聚焦 + 有历史"时出现，否则会盖住结果浮层或整页。
  assert.match(
    searchViewSource,
    /const shouldShowHistory = Boolean\(!hasQuery && isFocused && searchHistory\.length\)/,
  );
  // 标签点击是先聚焦再回填：首页浮层失去焦点会连结果一起收起。
  assert.match(searchViewSource, /inputRef\.current\?\.focus\(\);\s*\n\s*onSelectSearchHistory\(historyQuery\);/);
  // 聚焦请求必须"处理一次就回报一次"：否则之后无关的重新挂载会凭空抢焦点。
  const focusEffect = searchViewSource.slice(
    searchViewSource.indexOf("if (!focusRequestToken) return;"),
    searchViewSource.indexOf("}, [focusRequestToken, onFocusRequestHandled]);"),
  );
  assert.ok(focusEffect.includes("inputRef.current?.focus();"), "聚焦请求要聚焦输入框");
  assert.ok(focusEffect.includes("onFocusRequestHandled();"), "聚焦请求处理后要回报归零");
});

test("both search entries pass the shared history props through", () => {
  for (const [label, source] of [["PlayerTopBar", topBarSource], ["PlaylistPanel", playlistPanelSource]]) {
    assert.match(source, /searchHistory=\{videoSearchHistory\}/, `${label} 要把历史传给搜索视图`);
    assert.match(source, /focusRequestToken=\{videoSearchFocusToken\}/, `${label} 要透传聚焦请求`);
    assert.match(source, /onFocusRequestHandled=\{onHandleVideoSearchFocusRequest\}/, `${label} 要透传"请求已处理"`);
    assert.match(source, /onClearSearchHistory=\{onClearVideoSearchHistory\}/, `${label} 要透传清空历史`);
    assert.match(source, /onSelectSearchHistory=\{onSelectVideoSearchHistory\}/, `${label} 要透传回填历史`);
  }
  // App 侧：搜索相关的十六项已经打包成一个 search 对象传进播放器顶栏与侧边搜索
  // （审计文档 F-1 第 2 步：48 个 props 收敛到 33 个），所以这里断言的是对象里的字段。
  assert.match(appSource, /history: videoSearchHistoryEntries,/);
  assert.match(appSource, /onClearHistory: clearVideoSearchHistory,/);
  assert.match(appSource, /onSelectHistory: startVideoSearch,/);
  const focusRequestPassThroughs = appSource.match(
    /onHandleFocusRequest: handleVideoSearchFocusRequest,|onHandleVideoSearchFocusRequest=\{handleVideoSearchFocusRequest\}/g,
  )?.length;
  assert.equal(
    focusRequestPassThroughs,
    2,
    "首页浮层与播放器侧边搜索都要能归零聚焦请求（播放器顶栏走打包后的 search 对象，另一处仍是平铺 prop）",
  );
  assert.match(appSource, /const handleVideoSearchFocusRequest = useCallback\(\(\) => \{\s*\n\s*setVideoSearchFocusToken\(0\);/);
});

test("app records a keyword only when a search actually leads somewhere", () => {
  const start = appSource.indexOf("const openVideoSearchResult = useCallback(");
  assert.ok(start >= 0, "应能定位 openVideoSearchResult");
  const body = appSource.slice(start, appSource.indexOf("}, [", start));
  // 只有关键词搜索才记历史：磁力/番号列表/路径不是关键词，不能写进 localStorage。
  assert.match(body, /if \(keywordSearchQuery\.trim\(\)\) rememberVideoSearchQuery\(keywordSearchQuery\)/);

  const searchStart = appSource.indexOf("const startVideoSearch = useCallback(");
  assert.ok(searchStart >= 0, "应能定位 startVideoSearch");
  const searchBody = appSource.slice(searchStart, appSource.indexOf("}, [", searchStart));
  assert.match(searchBody, /rememberVideoSearchQuery\(trimmed\)/);
  assert.match(searchBody, /updateVideoSearchQuery\(trimmed\)/);
  assert.match(searchBody, /setVideoSearchFocusToken\(\(token\) => token \+ 1\)/);
  // 看图 / 清理里没有搜索框：命令跑完必须有可见结果，否则先回首页。
  assert.match(searchBody, /if \(isNonPlayerViewVisible\) \{/);
  assert.match(searchBody, /if \(!isHomeViewVisible\) showHomeView\(\);/);
  // 播放器视图例外：不回首页（那样会离开正在播的画面），同一个会话在顶栏浮层里展开。
  assert.match(searchBody, /setIsPlayerSearchOpen\(true\)/);
});

test("search history styles cover both themes", () => {
  for (const className of [
    ".video-search-history",
    ".video-search-history-chip",
    ".video-search-history-chip:hover",
    ".video-search-history-clear",
    ".video-search-history-danger",
  ]) {
    assert.ok(stylesSource.includes(className), `缺少样式 ${className}`);
  }
  for (const selector of [
    '.app-shell.theme-light .video-search-history',
    ':root[data-theme="light"] .video-search-history',
    '.app-shell.theme-light .video-search-history-chip',
    ':root[data-theme="light"] .video-search-history-chip',
  ]) {
    assert.ok(stylesSource.includes(selector), `缺少浅色适配 ${selector}`);
  }
});
