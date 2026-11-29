import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

/**
 * 侧栏影片卡片菜单与播放器底部的分工契约。
 *
 * 侧栏卡片菜单作用于"列表里任意一条影片"，播放器底部只作用于"当前这部片"，
 * 但当前影片可能因为分页 / 标签 / 备注 / 未看完筛选而不在列表里——所以
 * 备注与标签只保留播放器这一份（一定命中当前影片），卡片菜单不再重复。
 * 评分本身已经改成只读的刮削站点评分，卡片上只做展示，没有任何编辑入口；
 * 原来的评分弹窗也换成了只写备注的 VideoCommentDialog。
 * 底栏不再有站点评分芯片与「影片工具」菜单：标签编辑是画面区的 `.tag-action`
 * 图标按钮，备注只在命令面板（`player.comment`）里给键盘路径。
 */
const readSource = async (relativePath) =>
  (await readFile(new URL(`../${relativePath}`, import.meta.url), "utf8")).replace(/\r\n/g, "\n");

const cardSource = await readSource("src/PlaylistItemCard.tsx");
const panelSource = await readSource("src/PlaylistPanel.tsx");
const listSource = await readSource("src/PlaylistVideoList.tsx");
const appSource = await readSource("src/App.tsx");
const mediaActionsSource = await readSource("src/PlayerMediaActionControls.tsx");
const viewControlsSource = await readSource("src/PlayerViewControls.tsx");
const controlBarSource = await readSource("src/PlayerControlBar.tsx");
const registrySource = await readSource("src/commandRegistry.ts");

test("备注与标签只在播放器保留一份，卡片上只剩只读的评分数值", () => {
  assert.doesNotMatch(cardSource, /给影片评分/, "卡片菜单不再放评分入口");
  assert.doesNotMatch(cardSource, /编辑备注|编辑影片备注/, "卡片菜单不再放备注入口");
  assert.doesNotMatch(cardSource, /编辑标签 \/ 演员/, "卡片菜单不再放标签入口，底栏画面区的标签按钮是同一件事");
  assert.doesNotMatch(cardSource, /rating-star-picker/, "评分改成只读展示后不能残留星标打分控件");
  // 卡片仍然要显示刮削回来的站点评分（只读），否则按评分排序时看不到数值。
  assert.match(cardSource, /RatingChip/);
  // 底栏 meta 区只剩字幕与播放设置，评分芯片与影片工具菜单都已移除。
  assert.doesNotMatch(mediaActionsSource, /player-rating-action/);
  assert.doesNotMatch(mediaActionsSource, /player-tool-menu/);
  assert.doesNotMatch(mediaActionsSource, /onOpenCommentDialog/);
  assert.match(mediaActionsSource, /subtitle-control/);
});

test("标签编辑是画面区的图标按钮，备注与标签命令仍在命令面板", () => {
  assert.doesNotMatch(cardSource, /onOpenRating\b/);
  assert.doesNotMatch(cardSource, /onOpenCommentDialog\b/);
  assert.doesNotMatch(cardSource, /onOpenTagEditor\b/);
  assert.doesNotMatch(panelSource, /onOpenRating|onOpenTagEditor/, "PlaylistPanel 还留着没人接的回调");
  assert.doesNotMatch(listSource, /onOpenRating|onOpenTagEditor/, "PlaylistVideoList 还留着没人接的回调");
  assert.doesNotMatch(appSource, /onOpenRating=\{openVideoRatingDialog\}/);
  assert.doesNotMatch(appSource, /onOpenTagEditor=\{openTagEditorFor\}/);
  // 底栏不再传备注回调；标签按钮的回调必须是真接到弹窗上的那一个。
  assert.doesNotMatch(appSource, /onOpenCommentDialog=\{/);
  assert.doesNotMatch(controlBarSource, /onOpenCommentDialog/);
  assert.match(appSource, /onOpenTagDialog=\{\(\) => \{/);
  assert.match(controlBarSource, /onOpenTagDialog=/);
  assert.match(viewControlsSource, /tag-action/);
  assert.match(viewControlsSource, /onOpenTagDialog/);
  // 命令面板里的等价入口不能跟着删：当前影片不在列表页时，它们是唯一的键盘路径。
  assert.match(registrySource, /id: "player\.comment"/);
  assert.match(registrySource, /id: "player\.tags\.edit"/);
  assert.doesNotMatch(registrySource, /id: "player\.rating"/, "旧的本机评分命令必须删掉");
});

test("卡片菜单不再提供版本标记入口", () => {
  assert.doesNotMatch(cardSource, /版本标记|标为剪辑版|标为修复版|恢复为原版/);
  assert.doesNotMatch(cardSource, /episode-version-menu/);
});

test("评分弹窗被只读备注弹窗取代，没有留下打分输入", async () => {
  const commentDialogSource = await readSource("src/VideoCommentDialog.tsx");
  const commentDialogHookSource = await readSource("src/useVideoCommentDialog.ts");

  // 新契约：弹窗只写备注，评分来自 Amane 刮削结果，界面上不给改。
  assert.match(commentDialogSource, /export function VideoCommentDialog/);
  assert.match(commentDialogSource, /站点评分/);
  assert.match(commentDialogSource, /textArea|textarea/i);
  assert.doesNotMatch(commentDialogSource, /rating-star-picker/, "不能再有星标打分控件");
  assert.doesNotMatch(commentDialogSource, /savePlayerVideoRating/, "本机手打评分的写入函数已删除");
  assert.doesNotMatch(commentDialogSource, /type="number"/, "评分不再是可输入的数字");
  assert.match(commentDialogHookSource, /export function useVideoCommentDialog/);
  assert.doesNotMatch(commentDialogHookSource, /savePlayerVideoRating/);

  // 旧的两个文件必须彻底消失，否则说明还有人能从别处打开评分弹窗。
  for (const removed of ["src/RatingDialog.tsx", "src/useRatingDialog.ts"]) {
    await assert.rejects(
      readFile(new URL(`../${removed}`, import.meta.url), "utf8"),
      `旧文件 ${removed} 应已删除`,
    );
  }
});
