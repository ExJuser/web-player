import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = (relativePath) => readFile(new URL(`../${relativePath}`, import.meta.url), "utf8");
const [appSource, topBarSource, dialogSource, coreSource, registrySource, stylesSource] = await Promise.all([
  read("src/App.tsx"),
  read("src/PlayerTopBar.tsx"),
  read("src/ActorCopyDialog.tsx"),
  read("src/actorCopyCore.mjs"),
  read("src/commandRegistry.ts"),
  read("src/styles.css"),
]);

test("顶栏多演员入口只展示首位与人数，完整名单交给弹窗", () => {
  assert.match(topBarSource, /createActorCopyEntryModel/);
  assert.match(topBarSource, /currentVideoActorNames/);
  assert.match(topBarSource, /player-top-current-actor-more/);
  assert.match(topBarSource, /\{actorCopyEntry\.extraCount\}/);
  assert.match(topBarSource, /aria-haspopup=\{actorCopyEntry\.isMulti \? "dialog" : undefined\}/);
  assert.match(topBarSource, /onOpenCurrentVideoActorList/);
  // 顶栏不能直接把 names 全量 join 进 title / aria-label。
  assert.doesNotMatch(topBarSource, /actorCopyEntry\.names\.join/);
  assert.doesNotMatch(topBarSource, /currentVideoActorNames\.join/);
});

test("演员表弹窗自己滚动、演员多时出现筛选，并给整份复制两个出口", () => {
  assert.match(dialogSource, /actor-copy-list/);
  assert.match(dialogSource, /shouldShowActorCopyFilter/);
  assert.match(dialogSource, /filterActorCopyNames/);
  assert.match(dialogSource, /复制全部（\$\{count\} 位）/);
  assert.match(dialogSource, /复制为一行/);
  assert.match(dialogSource, /normalizeActorCopyNames/);
  assert.match(appSource, /<ActorCopyDialog/);
  assert.match(appSource, /joinActorNamesForCopy/);
  // 弹窗必须挂在 App 根部走 ModalDialog，不能塞进顶栏那一行。
  assert.doesNotMatch(topBarSource, /ModalDialog/);
});

test("演员表滚动的边界与深浅色都在样式里处理", () => {
  assert.match(stylesSource, /\.actor-copy-list\s*\{[^}]*max-height:[^}]*overflow-y:\s*auto;/s);
  assert.match(stylesSource, /\.actor-copy-row\s*\{[^}]*text-align:\s*left;/s);
  assert.match(stylesSource, /\.app-shell\.theme-light \.actor-copy-row/);
  assert.match(stylesSource, /:root\[data-theme="light"\] \.actor-copy-row/);
  assert.match(stylesSource, /\.actor-copy-filter/);
  assert.match(coreSource, /actorCopyFilterThreshold/);
});

test("演员档案入口横跨弹窗整行，不会掉进 52px 的图标列", () => {
  // 弹窗是 `52px + 1fr` 两列网格：入口漏了 grid-column 会被自动塞进第一列，
  // 按钮缩成小方块、nowrap 文字溢出并被弹窗左边缘裁掉（"查看"直接消失）。
  assert.match(stylesSource, /\.actor-copy-archive-entry\s*\{[^}]*grid-column:\s*1\s*\/\s*-1;/s);
  assert.match(stylesSource, /\.actor-copy-archive-button\s*\{[^}]*max-width:\s*100%;[^}]*height:\s*auto;/s);
  assert.match(dialogSource, /className="secondary-button actor-copy-archive-button"/);
});

test("复制演员名与打开演员表都进命令总线，且不可用时保留原因", () => {
  assert.match(registrySource, /currentVideoActorNames/);
  assert.match(registrySource, /copyCurrentVideoActorNames/);
  assert.match(registrySource, /openCurrentVideoActorList/);
  assert.match(registrySource, /id: "player\.copyActorName"/);
  assert.match(registrySource, /id: "player\.actorList"/);
  assert.match(registrySource, /当前影片没有演员数据/);
});
