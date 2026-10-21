import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const { shouldKeepPictureInPictureInBackground, shouldPauseWhenLeavingPlayer } = await importTsModule(
  new URL("../src/backgroundPlaybackPlan.ts", import.meta.url),
);

const appSource = fs.readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
const stylesSource = fs.readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");
const pipHookSource = fs.readFileSync(new URL("../src/useDocumentPictureInPicture.ts", import.meta.url), "utf8");

const base = {
  hasCurrentVideo: true,
  isMultiViewOpen: false,
  isPrivacyMode: false,
  isIdleVisible: false,
  isCasting: false,
};

test("回首页 / 片库等非播放视图允许画中画继续播", () => {
  assert.equal(shouldKeepPictureInPictureInBackground(base), true);
});

test("会卸载画面或不允许出声的视图不让小窗留在后台", () => {
  for (const override of [
    { hasCurrentVideo: false },
    { isMultiViewOpen: true },
    { isPrivacyMode: true },
    { isIdleVisible: true },
    { isCasting: true },
  ]) {
    assert.equal(
      shouldKeepPictureInPictureInBackground({ ...base, ...override }),
      false,
      `不应在 ${JSON.stringify(override)} 时后台播放`,
    );
  }
});

test("离开播放器只在没有画中画时暂停", () => {
  assert.equal(shouldPauseWhenLeavingPlayer({ isPictureInPictureActive: false }), true);
  assert.equal(shouldPauseWhenLeavingPlayer({ isPictureInPictureActive: true }), false);
});

test("App 的两个画中画入口共用同一份后台播放 id", () => {
  assert.match(appSource, /activeVideoId: pictureInPictureVideoId/);
  assert.match(appSource, /usePictureInPictureState\(videoRef, pictureInPictureVideoId\)/);
  assert.match(appSource, /isPictureInPictureActive: isPictureInPicture/);
});

test("回到播放器时静默收窗，不把正在播的画面暂停", () => {
  assert.match(appSource, /documentPictureInPicture\.close\(\{ pause: false, notice: "" \}\)/);
  assert.match(appSource, /documentPictureInPicture\.returnToPlayer\(\)/);
  assert.match(pipHookSource, /skipPauseOnCloseRef\.current = options\.pause === false/);
  assert.match(pipHookSource, /const shouldPause = skipPauseOnCloseRef\.current \? false : intent\.shouldPause/);
  assert.match(pipHookSource, /const returnToPlayer = useCallback\(\(\) => \{/);
});

test("原生画中画时首页不把整块播放器 display:none，避免小窗被收走", () => {
  assert.match(appSource, /isNativePictureInPicture \? "native-pip-active"/);
  assert.match(stylesSource, /\.player-frame\.home-hidden\.native-pip-active \{[\s\S]*?display: block;/);
  assert.match(stylesSource, /\.player-frame\.home-hidden\.native-pip-active \{[\s\S]*?width: 1px;/);
});
