import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const appSource = await readFile(new URL("../src/App.tsx", import.meta.url), "utf8");
const cardSource = await readFile(new URL("../src/PlaylistItemCard.tsx", import.meta.url), "utf8");
const listSource = await readFile(new URL("../src/PlaylistVideoList.tsx", import.meta.url), "utf8");
const panelSource = await readFile(new URL("../src/PlaylistPanel.tsx", import.meta.url), "utf8");
const revealClientSource = await readFile(new URL("../src/mediaRevealClient.ts", import.meta.url), "utf8");
const registrySource = await readFile(new URL("../src/commandRegistry.ts", import.meta.url), "utf8");

/**
 * 侧边播放列表的路径动作从「复制完整路径」改成「打开所在文件夹」：
 * 复制出来还得用户自己贴进文件管理器，等于把定位动作留给用户；
 * 现在按钮直接让服务端拉起系统文件管理器（Windows 上 `/select,` 不可靠，只开所在目录）。
 */
test("播放列表卡片的路径动作是「打开所在文件夹」，不再复制路径", () => {
  assert.match(cardSource, /<FolderOpen size=\{15\} \/>打开所在文件夹/);
  assert.match(cardSource, /onClick=\{\(\) => onRevealInFolder\(video\)\}/);
  assert.doesNotMatch(cardSource, /复制完整路径/, "复制路径已经不是这个入口要做的事");
  assert.doesNotMatch(cardSource, /navigator\.clipboard/, "卡片不再自己写剪贴板");
  assert.doesNotMatch(cardSource, /onCopyPath/, "prop 也要一起改名，否则两个口径共存");
  // 定位要真能点：没有本机路径的媒体库灰掉并说清原因，不能点了才报错。
  assert.match(cardSource, /disabled=\{!localPath\}/);
  assert.match(cardSource, /这个媒体库没有配置本机路径，无法定位磁盘文件/);
});

test("动作沿 PlaylistPanel → PlaylistVideoList → PlaylistItemCard 一路传下去", () => {
  assert.match(panelSource, /onRevealInFolder: \(video: VideoItem\) => void;/);
  assert.match(panelSource, /onRevealInFolder=\{onRevealInFolder\}/);
  assert.match(listSource, /onRevealInFolder: \(video: VideoItem\) => void;/);
  assert.match(listSource, /onRevealInFolder=\{onRevealInFolder\}/);
  assert.doesNotMatch(panelSource, /onCopyPath/);
  assert.doesNotMatch(listSource, /onCopyPath/);
});

test("App 用服务端接口定位，并把实际打开的目录写进提示条", () => {
  assert.match(appSource, /onRevealInFolder=\{\(video\) => \{ void revealVideoInFolder\(video\); \}\}/);
  // 路径由服务端拼（browser 源媒体库的本机路径只有服务端知道），App 只递 rootId + 相对路径。
  assert.match(appSource, /requestRevealMediaPath\(video\.mediaRootId, video\.relativePath\)/);
  assert.match(appSource, /const openedDirectory = directory \|\| absolutePath;/);
  assert.match(appSource, /已在文件管理器中打开《\$\{video\.name\}》所在文件夹：\$\{openedDirectory\}/);
  assert.match(appSource, /error instanceof Error \? error\.message : "打开所在文件夹失败。"/);
  assert.match(revealClientSource, /"\/api\/media-roots\/cleanup\/reveal"/);
  // 接口路径不许再散在视图层（app-api-boundary-contract 的同一条口径）。
  assert.doesNotMatch(appSource, /"\/api\/media-roots\/cleanup\/reveal"/);
  assert.doesNotMatch(appSource, /copyVideoLocalPath/);
});

test("启用判定与本机路径口径只有一份（browser 取 localPath、local 取 path）", () => {
  // local 源媒体库的本机路径就是 `path`：只认 `localPath` 会让播放列表里所有按钮永远灰着。
  assert.match(appSource, /const localPath = localRootPathForMediaRoot\(root\);/);
  assert.doesNotMatch(appSource, /if \(root\.id && root\.localPath\)/);
  assert.match(appSource, /currentVideoHasLocalPath: Boolean\(currentVideo\?\.mediaRootId && mediaRootLocalPathByRootId\.has\(currentVideo\.mediaRootId\)\)/);
});

test("命令面板里也有同一个入口，并按状态给禁用原因", () => {
  assert.match(registrySource, /id: "player\.revealInFolder"/);
  assert.match(registrySource, /在文件管理器中打开当前影片所在文件夹/);
  assert.match(
    registrySource,
    /disabledReason: videoDisabled \?\? \(context\.currentVideoHasLocalPath \? undefined : "当前影片所属媒体库没有配置本机路径"\)/,
  );
  assert.match(appSource, /revealCurrentVideoInFolder: \(\) => \{ if \(currentVideo\) void revealVideoInFolder\(currentVideo\); \}/);
});
