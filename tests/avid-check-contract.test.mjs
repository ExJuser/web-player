import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = (relativePath) => readFile(new URL(`../${relativePath}`, import.meta.url), "utf8");
const [appSource, topBarSource, registrySource, clipboardSource, controllerSource, dialogSource, coreSource, intentSource, intentPanelSource] = await Promise.all([
  read("src/App.tsx"),
  read("src/PlayerTopBar.tsx"),
  read("src/commandRegistry.ts"),
  read("src/clipboardText.ts"),
  read("src/useAvidCheckController.ts"),
  read("src/AvidCheckDialog.tsx"),
  read("src/avidCheckCore.mjs"),
  read("src/useClipboardIntentController.ts"),
  read("src/ClipboardIntentPanel.tsx"),
]);

test("首页搜索框是统一入口，番号核对不再占一个顶栏按钮", () => {
  // 意图面板与粘贴入口只在首页那层传进搜索视图（播放器顶栏浮层刻意不接管粘贴）。
  assert.match(topBarSource, /renderVideoSearchView\(\{ withHomeIntent: true \}\)/);
  assert.match(topBarSource, /intent=\{options\.withHomeIntent \? videoSearchIntent : undefined\}/);
  assert.match(topBarSource, /onPasteText=\{options\.withHomeIntent \? onPasteVideoSearchText : undefined\}/);
  assert.doesNotMatch(topBarSource, /top-avid-check-button/);
  assert.doesNotMatch(topBarSource, /onOpenAvidCheck/);
  assert.match(appSource, /useClipboardIntentController/);
  assert.match(appSource, /analyzeClipboardInput/);
  assert.match(appSource, /<ClipboardIntentPanel/);
  assert.match(appSource, /<AvidCheckDialog/);
  assert.doesNotMatch(registrySource, /system\.avidCheck/);
  assert.match(registrySource, /system\.clipboardIntent/);
  assert.match(registrySource, /openClipboardIntent/);
  assert.match(registrySource, /isClipboardIntentBusy/);
});

test("首页把番号命中结果内联渲染，完整清单仍可回退到弹窗", () => {
  assert.match(intentPanelSource, /avidItems/);
  assert.match(intentPanelSource, /copyMissingAvids/);
  assert.match(intentPanelSource, /showAvidResults/);
  assert.match(intentSource, /openFullAvidResult/);
  assert.match(controllerSource, /openResult/);
});

test("剪贴板仍在页面侧读取，番号解析复用同一份番号口径", () => {
  assert.match(clipboardSource, /navigator\.clipboard/);
  assert.match(controllerSource, /readClipboardText/);
  assert.match(coreSource, /extractFilenameAvid/);
  assert.match(coreSource, /normalizeAvidKey/);
  // 核对是纯本地索引查询，不新增服务端接口。
  assert.doesNotMatch(controllerSource, /fetch\(/);
});

test("结果弹窗同时给出已在库、缺失与未识别三个出口", () => {
  assert.match(dialogSource, /已在库/);
  assert.match(dialogSource, /缺失/);
  assert.match(dialogSource, /未识别/);
  assert.match(dialogSource, /onCopyMissing/);
  assert.match(dialogSource, /onOpenVideo/);
  assert.match(dialogSource, /avid-check-field/);
});
