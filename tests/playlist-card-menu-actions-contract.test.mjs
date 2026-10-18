import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

/**
 * 侧栏影片卡片菜单与播放器底部的分工契约。
 *
 * 侧栏卡片菜单作用于"列表里任意一条影片"，播放器底部只作用于"当前这部片"，
 * 但当前影片可能因为分页 / 标签 / 评分 / 未看完筛选而不在列表里——所以
 * 评分和标签只保留底部那一份（底部一定命中当前影片），卡片菜单不再重复。
 *
 * 另外"标为修复版"（给现有文件贴标签）和"生成修复版文件"（跑 LADA 产出新文件）
 * 不是同一件事，文案必须能区分，别让用户以为是重复入口。
 */
const readSource = async (relativePath) =>
  (await readFile(new URL(`../${relativePath}`, import.meta.url), "utf8")).replace(/\r\n/g, "\n");

const cardSource = await readSource("src/PlaylistItemCard.tsx");
const panelSource = await readSource("src/PlaylistPanel.tsx");
const listSource = await readSource("src/PlaylistVideoList.tsx");
const appSource = await readSource("src/App.tsx");
const mediaActionsSource = await readSource("src/PlayerMediaActionControls.tsx");
const registrySource = await readSource("src/commandRegistry.ts");

test("评分与标签只在播放器底部保留一份", () => {
  assert.doesNotMatch(cardSource, /给影片评分/, "卡片菜单不再放评分入口，底部已经有带分值的按钮");
  assert.doesNotMatch(cardSource, /编辑标签 \/ 演员/, "卡片菜单不再放标签入口，底部「影片工具 → 管理标签」是同一件事");
  assert.match(mediaActionsSource, /给影片评分/);
  assert.match(mediaActionsSource, /管理标签/);
});

test("卡片菜单的 props 链路不再透传评分 / 标签回调", () => {
  assert.doesNotMatch(cardSource, /onOpenRating\b/);
  assert.doesNotMatch(cardSource, /onOpenTagEditor\b/);
  assert.doesNotMatch(panelSource, /onOpenRating|onOpenTagEditor/, "PlaylistPanel 还留着没人接的回调");
  assert.doesNotMatch(listSource, /onOpenRating|onOpenTagEditor/, "PlaylistVideoList 还留着没人接的回调");
  assert.doesNotMatch(appSource, /onOpenRating=\{openVideoRatingDialog\}/);
  assert.doesNotMatch(appSource, /onOpenTagEditor=\{openTagEditorFor\}/);
  // 命令面板里的等价入口不能跟着删：当前影片不在列表页时，它们是唯一的键盘路径。
  assert.match(registrySource, /id: "player\.rating"/);
  assert.match(registrySource, /id: "player\.tags\.edit"/);
});

test("版本标记收进卡片菜单里的子菜单，并标清只贴标签", () => {
  assert.match(cardSource, /<details className="episode-version-menu"/);
  assert.match(cardSource, /episode-version-menu-label">版本标记/);
  assert.match(cardSource, /仅标记，不生成文件/);
  assert.match(cardSource, /标为剪辑版|标为修复版/);
  // 当前版本徽标要出现在子菜单摘要上，用户才知道现在标的是什么。
  assert.match(cardSource, /episode-version-menu[\s\S]*episode-version-badge/);
});

test("底部把「生成新文件」和「标记」区分开", () => {
  assert.match(mediaActionsSource, /生成修复版文件/);
  assert.match(mediaActionsSource, /生成剪辑版文件/);
  assert.doesNotMatch(mediaActionsSource, /创建修复版/, "「创建」和卡片菜单里的「标为」太像，会让人以为是重复入口");
});
