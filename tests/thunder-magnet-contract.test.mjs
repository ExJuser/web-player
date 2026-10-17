import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = (relativePath) => readFile(new URL(`../${relativePath}`, import.meta.url), "utf8");
const [appSource, topBarSource, registrySource, apiSource, clientSource, clipboardSource, controllerSource, dialogSource] = await Promise.all([
  read("src/App.tsx"),
  read("src/PlayerTopBar.tsx"),
  read("src/commandRegistry.ts"),
  read("server/playerDataApiPlugin.mjs"),
  read("src/thunderMagnetClient.ts"),
  read("src/clipboardText.ts"),
  read("src/useThunderMagnetController.ts"),
  read("src/ThunderMagnetDialog.tsx"),
]);

test("顶栏入口、控制器与命令总线共用同一个拉起动作", () => {
  assert.match(topBarSource, /top-thunder-button/);
  assert.match(topBarSource, /onOpenThunderDownload/);
  assert.match(appSource, /useThunderMagnetController/);
  assert.match(appSource, /onOpenThunderDownload=/);
  assert.match(appSource, /<ThunderMagnetDialog/);
  assert.match(registrySource, /system\.thunderMagnet/);
  assert.match(registrySource, /openThunderMagnet/);
  assert.match(registrySource, /isThunderLaunching/);
});

test("剪贴板只在页面侧读取，服务端只接收选中的链接", () => {
  assert.match(clipboardSource, /navigator\.clipboard/);
  assert.match(clientSource, /readClipboardText/);
  assert.match(clientSource, /\/api\/thunder\/magnet\/open/);
  assert.match(apiSource, /\/api\/thunder\/magnet\/open/);
  assert.match(apiSource, /openThunderMagnets\(\{ links \}\)/);
  // 服务端读本机剪贴板会让局域网设备也能拿到跑服务这台机器的剪贴板；这条边界不能被悄悄改回去。
  assert.doesNotMatch(apiSource, /Get-Clipboard/);
});

test("单条直接拉起，多条与读不到剪贴板时都有可继续操作的弹窗", () => {
  assert.match(controllerSource, /links\.length === 1/);
  assert.match(controllerSource, /mode: "manual"/);
  assert.match(controllerSource, /mode: "select"/);
  assert.match(dialogSource, /thunder-magnet-field/);
  assert.match(dialogSource, /thunder-magnet-option/);
});
