import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const notices = await importTsModule(new URL("../src/playerStageNotices.ts", import.meta.url));

test("picture-in-picture notice never claims playback while paused", () => {
  const playing = notices.describePictureInPictureNotice({
    videoName: "第 03 集.mkv",
    isPlaying: true,
  });
  assert.equal(playing.title, "正在画中画播放");
  assert.equal(playing.meta, "第 03 集.mkv");
  assert.equal(playing.actionLabel, "退出画中画");
  assert.match(playing.detail, /画中画窗口/);

  const paused = notices.describePictureInPictureNotice({
    videoName: "第 03 集.mkv",
    isPlaying: false,
  });
  assert.equal(paused.title, "画中画已暂停");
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
  videoTrackUndecoded: false,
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

// "有视频轨却一帧都解不出来"是独立于容器的第三个口径。实测（headless Chrome 154）播
// mpeg4 / MPEG-4 Part 2 的 MP4 时：error 为 null、readyState 4、音频照放、videoWidth 0、
// totalVideoFrames 0——既不满足容器不解封装，也永远不会有 error 事件，
// 于是用户只看到"有声黑屏 + 一句话都没有"。
test("video track without picture needs both a probed track and a dimensionless element", () => {
  const undecoded = { readyState: 4, videoWidth: 0, probedVideoCodec: "mpeg4" };
  assert.equal(notices.isVideoTrackUndecoded(undecoded), true);
  // 有画面尺寸就是真的解出来了，不能报"解不开"。
  assert.equal(notices.isVideoTrackUndecoded({ ...undecoded, videoWidth: 1280 }), false);
  // 纯音频文件没有视频轨（ffprobe 没报 videoCodec），videoWidth 为 0 是正常的。
  assert.equal(notices.isVideoTrackUndecoded({ ...undecoded, probedVideoCodec: undefined }), false);
  assert.equal(notices.isVideoTrackUndecoded({ ...undecoded, probedVideoCodec: "" }), false);
  // 元数据都还没到就没有结论：换片的瞬间元素会先回到 readyState 0。
  assert.equal(notices.isVideoTrackUndecoded({ ...undecoded, readyState: 0 }), false);
  assert.equal(notices.isVideoTrackUndecoded({ ...undecoded, readyState: 1 }), false);
});

test("undecoded video track notice offers the transcode action instead of a silent black screen", () => {
  const notice = notices.describeUnplayableMediaNotice({
    ...unplayableBase,
    videoName: "259LUXU-714.mp4",
    containerUndemuxable: false,
    videoTrackUndecoded: true,
    detail: "mpeg4 视频编码可转码为 H.264 兼容 MP4。",
    actionLabel: "转码为兼容 MP4",
  });

  assert.equal(notice.title, "此影片在本机显示不出画面");
  assert.equal(notice.meta, "259LUXU-714.mp4");
  assert.equal(notice.actionLabel, "转码为兼容 MP4");
  assert.match(notice.detail, /mpeg4/);

  // 没探测到视频编码时不能只凭元素状态弹卡（可能是纯音频文件）。
  assert.equal(
    notices.describeUnplayableMediaNotice({ ...unplayableBase, containerUndemuxable: false, videoTrackUndecoded: false }),
    null,
  );
  // 没有可用入口时也照样把原因说清楚（例如浏览器媒体库缺本机路径）。
  const withoutAction = notices.describeUnplayableMediaNotice({
    ...unplayableBase,
    containerUndemuxable: false,
    videoTrackUndecoded: true,
    detail: "",
    actionLabel: "",
  });
  assert.equal(withoutAction.actionLabel, "");
  assert.match(withoutAction.detail, /只有声音/);
  assert.doesNotMatch(withoutAction.detail, /undefined/);
});

// 容器层面没有预判、浏览器又真的放不出来时（编码 unsupported、浏览器媒体库没有本机路径），
// 画面元素会报错。以前没有任何提示，用户只看到一块黑屏。
test("media element error notice explains what the browser actually hit", () => {
  const decodeFailed = notices.describeMediaElementErrorNotice({
    videoName: "MKBD-03.avi",
    errorCode: 3,
    actionLabel: "生成兼容 MP4",
    actionMode: "remux",
  });

  assert.equal(decodeFailed.title, "此影片无法播放");
  assert.equal(decodeFailed.meta, "MKBD-03.avi");
  assert.equal(decodeFailed.actionLabel, "生成兼容 MP4");
  assert.match(decodeFailed.detail, /解码失败/);
  assert.match(decodeFailed.detail, /生成兼容 MP4/);
  // 换封装不改编码，代价必须说清楚，用户才知道不用等重编码。
  assert.match(decodeFailed.detail, /不转码/);

  const notSupported = notices.describeMediaElementErrorNotice({
    videoName: "a.wmv",
    errorCode: 4,
    actionLabel: "",
    actionMode: "remux",
  });
  assert.match(notSupported.detail, /容器或编码/);
  // 不能无损转封装时不许编一个按钮出来。
  assert.equal(notSupported.actionLabel, "");

  // 拿不到错误码时也要给一句人话，而不是 undefined。
  const unknownCode = notices.describeMediaElementErrorNotice({
    videoName: "a.bin",
    errorCode: 0,
    actionLabel: "",
    actionMode: "remux",
  });
  assert.doesNotMatch(unknownCode.detail, /undefined/);
  assert.match(unknownCode.detail, /浏览器没能播放/);

  const needsPath = notices.describeMediaElementErrorNotice({
    videoName: "a.avi",
    errorCode: 4,
    actionLabel: "",
    actionMode: "remux",
    detail: "请先配置本机路径，再判断能否无损生成兼容 MP4。",
  });
  assert.match(needsPath.detail, /配置本机路径/);
  assert.doesNotMatch(needsPath.detail, /需要转码/);
});

// 按钮写"转码为兼容 MP4"、说明却写"只换容器、不转码"是同一张卡片当场自相矛盾
// （mpeg4/VC-1 这类编码走的就是转码入口），两者的代价差一个量级，必须分开说。
test("transcode remedy never claims the file is only remuxed", () => {
  const transcode = notices.describeMediaElementErrorNotice({
    videoName: "259LUXU-714.mp4",
    errorCode: 4,
    actionLabel: "转码为兼容 MP4",
    actionMode: "transcode",
  });

  assert.equal(transcode.title, "此影片无法播放");
  assert.equal(transcode.actionLabel, "转码为兼容 MP4");
  assert.match(transcode.detail, /转码为兼容 MP4/);
  assert.match(transcode.detail, /重新编码/);
  assert.doesNotMatch(transcode.detail, /不转码/);
  assert.doesNotMatch(transcode.detail, /undefined/);
});
