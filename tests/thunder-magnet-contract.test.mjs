import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = (relativePath) => readFile(new URL(`../${relativePath}`, import.meta.url), "utf8");
const [appSource, topBarSource, registrySource, apiSource, clientSource, clipboardSource, controllerSource, dialogSource, intentSource] = await Promise.all([
  read("src/App.tsx"),
  read("src/PlayerTopBar.tsx"),
  read("src/commandRegistry.ts"),
  read("server/playerDataApiPlugin.mjs"),
  read("src/thunderMagnetClient.ts"),
  read("src/clipboardText.ts"),
  read("src/useThunderMagnetController.ts"),
  read("src/ThunderMagnetDialog.tsx"),
  read("src/useClipboardIntentController.ts"),
]);

test("首页搜索框统一入口接管迅雷下载，顶栏不再保留第二个按钮", () => {
  assert.match(topBarSource, /onReadClipboard=\{onReadVideoSearchClipboard\}/);
  assert.match(topBarSource, /onPasteText=\{onPasteVideoSearchText\}/);
  assert.doesNotMatch(topBarSource, /top-thunder-button/);
  assert.doesNotMatch(topBarSource, /onOpenThunderDownload/);
  assert.match(appSource, /useClipboardIntentController/);
  assert.match(appSource, /useThunderMagnetController/);
  assert.match(appSource, /<ThunderMagnetDialog/);
  assert.doesNotMatch(registrySource, /system\.thunderMagnet/);
  assert.match(registrySource, /system\.clipboardIntent/);
  assert.match(registrySource, /openClipboardIntent/);
  assert.match(registrySource, /isClipboardIntentBusy/);
  assert.match(intentSource, /requestLaunchThunderMagnets/);
  assert.match(intentSource, /retryMagnetWithDuplicates/);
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

test("拉起迅雷前先查重，命中后要用户确认才放行", () => {
  // 服务端：查重发生在 openThunderMagnets 之前，命中回 409 而不是直接下载。
  assert.match(apiSource, /findThunderMagnetLibraryDuplicates\(links\)/);
  assert.match(apiSource, /LIBRARY_DUPLICATE/);
  assert.match(apiSource, /allowDuplicates !== true/);
  assert.match(apiSource, /matchMagnetsAgainstLibrary/);
  // 客户端：默认不带确认；只有同一组链接被拦下、用户再点一次才传 true。
  assert.match(clientSource, /allowDuplicates = false/);
  assert.match(clientSource, /code === "LIBRARY_DUPLICATE"/);
  assert.match(controllerSource, /duplicateWarningKey/);
  assert.match(controllerSource, /allowDuplicates/);
  // 弹窗把库内那份摆出来，并提供"仍然拉起"与"只下载另外几个"两个出口。
  assert.match(dialogSource, /thunder-magnet-duplicate/);
  assert.match(dialogSource, /onSkipDuplicates/);
});

test("单条直接拉起，多条与读不到剪贴板时都有可继续操作的弹窗", () => {
  assert.match(intentSource, /analysis\.magnets\.length === 1/);
  assert.match(intentSource, /openMagnetSelection/);
  assert.match(controllerSource, /links\.length === 1/);
  assert.match(controllerSource, /mode: "manual"/);
  assert.match(controllerSource, /mode: "select"/);
  assert.match(dialogSource, /thunder-magnet-field/);
  assert.match(dialogSource, /thunder-magnet-option/);
});
