import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = (relativePath) => readFile(new URL(`../${relativePath}`, import.meta.url), "utf8");
const [appSource, topBarSource, searchViewSource, stylesSource, responsiveSource] = await Promise.all([
  read("src/App.tsx"),
  read("src/PlayerTopBar.tsx"),
  read("src/VideoSearchView.tsx"),
  read("src/styles.css"),
  read("src/responsive.css"),
]);

// 行为惯性：想搜别的片时会习惯性回首页（那里才有搜索框）。播放器顶栏搜索浮层就是为此存在——
// 同一个输入框、同一个浮层，留在当前画面里找片，不打断播放。
test("播放器顶栏有搜索入口，且只在播放器轨的非隐私模式渲染", () => {
  assert.match(topBarSource, /player-top-search-trigger/);
  assert.match(topBarSource, /const playerTopSearchTrigger = isPlayerTopRail && !isPrivacyMode \?/);
  // 元数据分支与兜底标题分支都要挂上：没元数据时也得能搜。
  const triggerUsages = topBarSource.match(/\{playerTopSearchTrigger\}/g)?.length;
  assert.equal(triggerUsages, 2, "元数据分支与兜底标题分支各挂一次触发按钮");
});

test("浮层复用同一个搜索视图，但不接管首页的剪贴板与意图面板", () => {
  assert.match(topBarSource, /const renderVideoSearchView = \(options: \{/);
  assert.match(topBarSource, /withHomeIntent: false,\s*\n\s*onDismiss: \(\) => onClosePlayerSearch\(\),/);
  assert.match(topBarSource, /intent=\{options\.withHomeIntent \? videoSearchIntent : undefined\}/);
  assert.match(topBarSource, /onPasteImage=\{options\.withHomeIntent \? onPasteVideoSearchImage : undefined\}/);
  assert.match(topBarSource, /onReadClipboard=\{options\.withHomeIntent \? onReadVideoSearchClipboard : undefined\}/);
});

test("收起有三条出口：Escape、点浮层外、选中结果", () => {
  // Escape：空关键词时交给外部卸载浮层（首页浮层不传 onDismiss，行为不变）。
  assert.match(searchViewSource, /onDismiss\?: \(\) => void;/);
  assert.match(searchViewSource, /onDismiss\?\.\(\);\s*\n\s*event\.currentTarget\.blur\(\);/);
  // 点浮层外：pointerdown 落在搜索容器之外就收起。
  assert.match(topBarSource, /document\.addEventListener\("pointerdown", handlePointerDown\)/);
  assert.match(topBarSource, /playerSearchRef\.current\?\.contains\(event\.target as Node\)/);
  // 选中结果：先收起浮层但保留这次搜索会话，侧栏顺势切成结果队列。
  assert.match(topBarSource, /onClosePlayerSearch\(\{ keepQuery: true \}\);/);
});

test("搜索会话归属由 App 管理：浮层开、侧栏才让出聚焦请求", () => {
  assert.match(appSource, /const \[isPlayerSearchOpen, setIsPlayerSearchOpen\] = useState\(false\);/);
  assert.match(appSource, /const playerSearchOwnsSessionRef = useRef\(false\);/);
  // 只有浮层自己开的会话（原来没有关键词），收起时才清空并把播放队列还回来。
  assert.match(appSource, /if \(options\?\.keepQuery \|\| !ownsSession\) return;/);
  // 侧栏 inline 搜索框不再抢聚焦请求，否则浮层永远展开不了。
  assert.match(appSource, /videoSearchFocusToken=\{isPlayerSearchOpen \? 0 : videoSearchFocusToken\}/);
  // 离开播放器、隐私模式、影院/全屏（顶栏整条 display:none）都要收起，别把结果留在看不见的地方。
  assert.match(
    appSource,
    /if \(!isPlayerSearchOpen\) return;\s*\n\s*if \(!isNonPlayerViewVisible && !isPrivacyMode && !isCinemaMode && !isFullscreen\) return;/,
  );
});

test("顶栏浮层的样式与浅色主题都在", () => {
  for (const selector of [
    ".app-shell:not(.home-view) .player-top-rail .player-top-search-trigger",
    ".app-shell:not(.home-view) .video-summary.has-player-search",
    ".player-top-search",
  ]) {
    assert.ok(stylesSource.includes(selector), `缺少样式 ${selector}`);
  }
  assert.ok(
    stylesSource.includes(
      '.app-shell.theme-light:not(.home-view) .player-top-rail .player-top-search-trigger',
    ),
    "缺少浅色适配",
  );
  assert.ok(
    stylesSource.includes(
      ':root[data-theme="light"] .app-shell:not(.home-view) .player-top-rail .player-top-search-trigger',
    ),
    "缺少浅色适配（data-theme）",
  );
});

test("播放器顶栏搜索输入框高度与信息轨控件一致，展开时不撑高顶栏", () => {
  assert.match(
    stylesSource,
    /\.player-top-search \.video-search-popup \.video-search-form input\s*\{[^}]*height:\s*30px;/s,
    "桌面端播放器顶栏搜索框高度必须与顶栏按钮（30px）一致",
  );
  assert.match(
    stylesSource,
    /\.video-search-form input\s*\{[^}]*display:\s*block;/s,
    "搜索输入框设为 block，避免 inline-block 基线空隙撑高表单",
  );
  assert.match(
    responsiveSource,
    /\.app-shell:not\(\.home-view\) \.player-top-rail \.player-top-search \.video-search-popup \.video-search-form input\s*\{[^}]*height:\s*44px;/s,
    "窄屏播放器顶栏搜索框高度需与窄屏顶栏按钮（44px）一致",
  );
});
