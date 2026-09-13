import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const notices = await importTsModule(new URL("../src/playerStageNotices.ts", import.meta.url));

test("picture-in-picture notice never claims playback while paused", () => {
  const playing = notices.describePictureInPictureNotice({
    videoName: "第 03 集.mkv",
    isPlaying: true,
    isDanmakuVisible: false,
  });
  assert.equal(playing.title, "正在画中画播放");
  assert.equal(playing.meta, "第 03 集.mkv");
  assert.equal(playing.actionLabel, "退出画中画");
  assert.match(playing.detail, /画中画窗口/);

  const paused = notices.describePictureInPictureNotice({
    videoName: "第 03 集.mkv",
    isPlaying: false,
    isDanmakuVisible: false,
  });
  assert.equal(paused.title, "画中画已暂停");
});

test("picture-in-picture notice mentions danmaku only when danmaku is on screen", () => {
  const withDanmaku = notices.describePictureInPictureNotice({
    videoName: "a.mkv",
    isPlaying: true,
    isDanmakuVisible: true,
  });
  assert.match(withDanmaku.detail, /弹幕只在播放器画面里显示/);

  const withoutDanmaku = notices.describePictureInPictureNotice({
    videoName: "a.mkv",
    isPlaying: true,
    isDanmakuVisible: false,
  });
  assert.doesNotMatch(withoutDanmaku.detail, /弹幕/);
});

test("cast notice falls back when the device name is unknown", () => {
  const known = notices.describeCastNotice({ deviceName: " 客厅电视 ", videoName: "a.mkv" });
  assert.equal(known.title, "正在投屏到 客厅电视");
  assert.equal(known.meta, "a.mkv");
  assert.match(known.detail, /客厅电视/);

  const unknown = notices.describeCastNotice({ deviceName: "   ", videoName: "a.mkv" });
  assert.equal(unknown.title, "正在投屏中");
  assert.doesNotMatch(unknown.detail, /undefined/);
  // 投屏提示不给操作按钮：停止投屏在播放器下方的投屏面板里，不在画面区另开一个入口。
  assert.equal(unknown.actionLabel, "");
});

test("pip detection only matches this player's video element", () => {
  const video = { tagName: "VIDEO" };
  const other = { tagName: "VIDEO" };

  assert.equal(notices.isVideoInPictureInPicture({ pictureInPictureElement: video }, video), true);
  assert.equal(notices.isVideoInPictureInPicture({ pictureInPictureElement: other }, video), false);
  assert.equal(notices.isVideoInPictureInPicture({ pictureInPictureElement: null }, video), false);
  assert.equal(notices.isVideoInPictureInPicture(null, video), false);
  assert.equal(notices.isVideoInPictureInPicture({ pictureInPictureElement: video }, null), false);
});
