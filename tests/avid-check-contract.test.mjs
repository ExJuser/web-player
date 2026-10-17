import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = (relativePath) => readFile(new URL(`../${relativePath}`, import.meta.url), "utf8");
const [appSource, topBarSource, registrySource, clipboardSource, controllerSource, dialogSource, coreSource] = await Promise.all([
  read("src/App.tsx"),
  read("src/PlayerTopBar.tsx"),
  read("src/commandRegistry.ts"),
  read("src/clipboardText.ts"),
  read("src/useAvidCheckController.ts"),
  read("src/AvidCheckDialog.tsx"),
  read("src/avidCheckCore.mjs"),
]);

test("顶栏入口、控制器、弹窗与命令总线共用同一个核对动作", () => {
  assert.match(topBarSource, /top-avid-check-button/);
  assert.match(topBarSource, /onOpenAvidCheck/);
  assert.match(appSource, /useAvidCheckController/);
  assert.match(appSource, /onOpenAvidCheck=/);
  assert.match(appSource, /<AvidCheckDialog/);
  assert.match(registrySource, /system\.avidCheck/);
  assert.match(registrySource, /openAvidCheck/);
  assert.match(registrySource, /isAvidCheckRunning/);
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
