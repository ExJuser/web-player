import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const appSource = await readFile(new URL("../src/App.tsx", import.meta.url), "utf8");
const toolActionsSource = await readFile(new URL("../src/usePlayerToolActions.ts", import.meta.url), "utf8");
const preferencesSource = await readFile(new URL("../src/usePlayerPreferencesController.ts", import.meta.url), "utf8");
const stylesSource = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");

/** App.tsx 里从某个标记开始的一段源码，用来把断言限定在单个函数内。 */
function sliceFrom(startMarker, endMarker) {
  const start = appSource.indexOf(startMarker);
  assert.notEqual(start, -1, `找不到 ${startMarker}`);
  const end = appSource.indexOf(endMarker, start);
  assert.notEqual(end, -1, `找不到 ${endMarker}`);
  return appSource.slice(start, end);
}

test("播放器视图也要渲染全局提示条：否则收藏 / 复制这些回执发出去没人看见", () => {
  // 以前只在 isNonPlayerViewVisible 时渲染，播放器视图里的消息只喂给"没有当前影片"的占位
  // （PlayerStagePlaceholders）和空播放列表，有片在放时等于完全没有反馈。
  assert.match(
    appSource,
    /appNotice && \(isNonPlayerViewVisible \? !isPhotoImmersive : !isPrivacyMode\)/,
    "整页视图防沉浸式阅读，播放器视图防隐私模式（提示里会带片名）",
  );
  assert.match(appSource, /isNonPlayerViewVisible \? "" : " is-player-stage"/, "播放器视图要用左下角变体");
  // 两条例外之外的任何视图都必须渲染，不允许再退回去只给整页视图。
  assert.doesNotMatch(appSource, /appNotice && isNonPlayerViewVisible && !isPhotoImmersive/);
});

test("播放器视图的提示条贴画面左下角并让开常驻控制条", () => {
  assert.match(
    stylesSource,
    /\.app-notice\.is-player-stage\s*\{[^}]*left:\s*calc\(var\(--app-shell-padding\)\s*\+\s*var\(--player-frame-inset,\s*0px\)\s*\+\s*6px\);[^}]*right:\s*auto;[^}]*bottom:\s*calc\(var\(--player-control-bar-height,\s*88px\)\s*\+\s*18px\);[^}]*\}/s,
    "右下角是侧边播放列表的底栏、左下角是控制条，必须贴住画面左下角并抬到控制条上方",
  );
  // 列表封顶后画面会在播放器列里居中，左锚点写死 18px 就会浮在画面外的空白上。
  assert.match(appSource, /--player-frame-inset/, "提示条左锚点要跟着画面左边缘走");
  // 控制条高度只能实测：桌面两行约 80px，窄屏 control-row 变成两行网格、按钮 44px 能到
  // 150px 以上，收起播放列表让画面变窄还会再换行，写死一个数必然在某个布局下压住控件。
  assert.match(appSource, /--player-control-bar-height/);
  assert.match(appSource, /new ResizeObserver\(updateControlBarHeight\)/);
  // 收起状态的控制条只有 5px，这个值不能采信，否则提示条会跟着控制条上下跳、关闭按钮追不上。
  assert.match(appSource, /classList\.contains\("controls-hidden"\)/);
});

test("复制番号 / 演员名走提示条，不再吐在画面正中", () => {
  const block = sliceFrom("const copyCurrentVideoAvid", "const isCurrentHighEnergyMarkPending");
  assert.doesNotMatch(block, /showPlayerOverlayFeedback/, "复制结果不该继续占用画面中央的 900ms OSD");
  assert.match(block, /setMessage\(`已复制番号：\$\{avid\}`\)/);
  assert.match(block, /setMessage\(`已复制演员名：\$\{currentVideoActorName\}`\)/);
  // 失败原因要能被读完：warning 的停留时间比 info 长。
  assert.match(block, /setMessage\("这段文件名里没有可识别的番号。", "warning"\)/);
  assert.match(block, /setMessage\("当前影片没有唯一的演员数据，无法复制。", "warning"\)/);
});

test("片段边界调整的成功与失败走同一条通道", () => {
  const block = sliceFrom("const adjustCurrentVideoHighlightRange", "// 挂机不渲染常驻音量滑块");
  assert.doesNotMatch(block, /showPlayerOverlayFeedback/, "成功只在画面正中闪一下、失败才进提示条，口径不一致");
  assert.match(block, /已调整高能片段边界：\$\{formatTime\(range\.start\)\} - \$\{formatTime\(range\.end\)\}/);
  assert.match(block, /已调整剪辑片段边界：\$\{formatTime\(range\.start\)\} - \$\{formatTime\(range\.end\)\}/);
});

test("没有反馈的开关类动作补齐回执", () => {
  // 旋转画面：不报角度的话用户看不出转到了哪一档（0/90/180/270）。
  assert.match(toolActionsSource, /videoRotation: number;/);
  assert.match(toolActionsSource, /画面已旋转 \$\{nextRotation\}°/);
  // 影院模式与从高能点开始播放：以前点完只有界面变化，没有一句话。
  assert.match(preferencesSource, /已进入影院模式。/);
  assert.match(preferencesSource, /已退出影院模式。/);
  assert.match(preferencesSource, /已开启：从高能点开始播放。/);
  assert.match(preferencesSource, /已关闭：从高能点开始播放。/);
  // 弹幕开关：danmakuMessage 只在弹幕弹窗里显示，弹窗关着时等于没有反馈。
  assert.match(appSource, /setMessage\(nextEnabled \? "已开启弹幕。" : "已关闭弹幕。"\)/);
  // 标签保存成功后弹窗直接关闭，必须靠提示条回执。
  assert.match(appSource, /已保存《\$\{tagEditorVideo\.name\}》的\$\{savedParts\.join\("与"\)\}。/);
});
