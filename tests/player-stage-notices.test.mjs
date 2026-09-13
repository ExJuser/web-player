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

const unplayableBase = {
  videoName: "第 01 话.Flv",
  containerUndemuxable: true,
  hasCompatibleMedia: false,
  detail: "此容器浏览器不能解封装，但内部编码可播：生成兼容 MP4 只换容器，不转码。",
  actionLabel: "生成兼容 MP4",
};

test("unplayable notice replaces a black screen only when the container truly cannot be demuxed", () => {
  const notice = notices.describeUnplayableMediaNotice(unplayableBase);

  assert.equal(notice.title, "此格式浏览器不能直接播放");
  assert.equal(notice.meta, "第 01 话.Flv");
  assert.equal(notice.actionLabel, "生成兼容 MP4");
  assert.match(notice.detail, /不能解封装/);

  // 编码层面不可播（HEVC / 10-bit 之类）不能断言"播不了"：用户机器上有硬解或系统解码器时
  // 可能真的能放，误报一张大卡片比不报更糟。
  assert.equal(notices.describeUnplayableMediaNotice({ ...unplayableBase, containerUndemuxable: false }), null);
  // 已经生成过兼容 MP4 时画面能正常播，不能再盖一层。
  assert.equal(notices.describeUnplayableMediaNotice({ ...unplayableBase, hasCompatibleMedia: true }), null);
});

test("unplayable VC-1 notice offers the server-confirmed transcode action", () => {
  const vc1 = notices.describeUnplayableMediaNotice({
    ...unplayableBase,
    videoName: "MIDD-791.wmv",
    detail: "vc1 视频编码可转码为 H.264 兼容 MP4。",
    actionLabel: "转码为兼容 MP4",
  });

  assert.equal(vc1.title, "此格式浏览器不能直接播放");
  assert.equal(vc1.actionLabel, "转码为兼容 MP4");
  assert.match(vc1.detail, /vc1/);

  // 服务端没给原因时也不能把 undefined 写进卡片。
  const withoutDetail = notices.describeUnplayableMediaNotice({ ...unplayableBase, detail: "", actionLabel: "" });
  assert.doesNotMatch(withoutDetail.detail, /undefined/);
  assert.match(withoutDetail.detail, /转码/);
});

// 容器层面没有预判、浏览器又真的放不出来时（编码 unsupported、浏览器媒体库没有本机路径），
// 画面元素会报错。以前没有任何提示，用户只看到一块黑屏。
test("media element error notice explains what the browser actually hit", () => {
  const decodeFailed = notices.describeMediaElementErrorNotice({
    videoName: "MKBD-03.avi",
    errorCode: 3,
    actionLabel: "生成兼容 MP4",
  });

  assert.equal(decodeFailed.title, "此影片无法播放");
  assert.equal(decodeFailed.meta, "MKBD-03.avi");
  assert.equal(decodeFailed.actionLabel, "生成兼容 MP4");
  assert.match(decodeFailed.detail, /解码失败/);
  assert.match(decodeFailed.detail, /生成兼容 MP4/);

  const notSupported = notices.describeMediaElementErrorNotice({ videoName: "a.wmv", errorCode: 4, actionLabel: "" });
  assert.match(notSupported.detail, /容器或编码/);
  // 不能无损转封装时不许编一个按钮出来。
  assert.equal(notSupported.actionLabel, "");

  // 拿不到错误码时也要给一句人话，而不是 undefined。
  const unknownCode = notices.describeMediaElementErrorNotice({ videoName: "a.bin", errorCode: 0, actionLabel: "" });
  assert.doesNotMatch(unknownCode.detail, /undefined/);
  assert.match(unknownCode.detail, /浏览器没能播放/);

  const needsPath = notices.describeMediaElementErrorNotice({
    videoName: "a.avi",
    errorCode: 4,
    actionLabel: "",
    detail: "请先配置本机路径，再判断能否无损生成兼容 MP4。",
  });
  assert.match(needsPath.detail, /配置本机路径/);
  assert.doesNotMatch(needsPath.detail, /需要转码/);
});
