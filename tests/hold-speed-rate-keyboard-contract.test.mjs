import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const appSource = fs.readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
const controllerSource = fs.readFileSync(new URL("../src/documentPipController.ts", import.meta.url), "utf8");
const controllerHookSource = fs.readFileSync(new URL("../src/useDocumentPictureInPicture.ts", import.meta.url), "utf8");
const shortcutDialogSource = fs.readFileSync(new URL("../src/ShortcutDialog.tsx", import.meta.url), "utf8");

test("长按倍速进行中，上/下方向键改调加速倍率而不是音量", () => {
  assert.match(appSource, /const adjustHoldSpeedRate = useCallback\(\(direction: number\) => \{/);
  // 两个键都必须先看"长按倍速是否正在生效"：长按期间还去调音量，用户看到的就是"上下键没反应（音量在动）"。
  assert.match(
    appSource,
    /playbackShortcutAction === "volumeUp"\) \{\s*event\.preventDefault\(\);[\s\S]{0,200}?if \(isHoldSpeedActiveRef\.current\) \{\s*adjustHoldSpeedRate\(1\);\s*\} else \{\s*adjustPlaybackVolume\(volumeStep\);\s*\}/,
  );
  assert.match(
    appSource,
    /playbackShortcutAction === "volumeDown"\) \{\s*event\.preventDefault\(\);[\s\S]{0,200}?if \(isHoldSpeedActiveRef\.current\) \{\s*adjustHoldSpeedRate\(-1\);\s*\} else \{\s*adjustPlaybackVolume\(-volumeStep\);\s*\}/,
  );
  // 档位来自设置里的同一份预设，并且要写回偏好：只改这一次的话，下次长按又跳回旧档位。
  assert.match(appSource, /const nextRate = stepHoldPlaybackRate\(holdPlaybackRateRef\.current, direction\);/);
  assert.match(appSource, /if \(nextRate !== playerPreferencesRef\.current\.holdPlaybackRate\) \{\s*updateHoldPlaybackRate\(nextRate\);\s*\}/);
  // 画面中央 OSD 给连续反馈（与音量/快进同一口径）。
  assert.match(appSource, /showPlayerOverlayFeedback\(`倍速 \$\{displayRate\}x`\);/);
});

test("小窗里的长按倍速同样支持上下键调倍率，松手才回报一次", () => {
  assert.match(controllerSource, /import \{ stepHoldPlaybackRate \} from "\.\/playerInteractionUtils";/);
  assert.match(controllerSource, /const adjustHoldRate = \(direction: number\) => \{/);
  // 长按倍速生效中（savedPlaybackRate 非 null）调倍率，否则仍是音量。
  assert.match(
    controllerSource,
    /if \(savedPlaybackRate !== null\) \{\s*adjustHoldRate\(direction\);\s*\} else \{\s*adjustVolume\(direction\);\s*\}/,
  );
  // 过程里不逐次回报：主窗口不知道小窗正在长按，中途回报会把元素倍速刷回固定倍速、长按当场失效。
  assert.match(
    controllerSource,
    /if \(pendingHoldRate !== null\) \{\s*const nextRate = pendingHoldRate;\s*pendingHoldRate = null;\s*options\.onHoldPlaybackRateChange\(nextRate\);/,
  );
  // 长按倍速读的是设置里的档位，不再自己拍一个"至少 2x"。
  assert.match(controllerSource, /const holdRate = options\.getHoldPlaybackRate\(\);/);
  assert.doesNotMatch(controllerSource, /Math\.max\(2, savedPlaybackRate\)/);
  assert.match(controllerHookSource, /getHoldPlaybackRate: \(\) => optionsRef\.current\.getHoldPlaybackRate\(\)/);
  assert.match(controllerHookSource, /onHoldPlaybackRateChange: \(rate\) => optionsRef\.current\.onHoldPlaybackRateChange\(rate\)/);
  assert.match(appSource, /getHoldPlaybackRate: \(\) => holdPlaybackRate,/);
  assert.match(appSource, /onHoldPlaybackRateChange: updateHoldPlaybackRate,/);
});

test("快捷键设置里说明长按倍速期间的上下键行为", () => {
  assert.match(shortcutDialogSource, /上\/下方向键调节加速倍率/);
});
