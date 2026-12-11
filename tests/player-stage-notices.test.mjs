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
  isLiveHlsActive: false,
  detail: "此容器浏览器不能解封装，但内部编码可播：将自动实时换封装播放，不重新编码。",
  actionLabel: "",
};

test("live HLS notice reports starting and error states clearly", () => {
  const starting = notices.describeLiveHlsNotice({ videoName: "060212-038-UC.wmv", status: "starting" });
  assert.equal(starting.title, "正在准备实时播放");
  assert.equal(starting.meta, "060212-038-UC.wmv");
  assert.equal(starting.actionLabel, "");

  const failed = notices.describeLiveHlsNotice({ videoName: "060212-038-UC.wmv", status: "error", error: "ffmpeg 退出" });
  assert.equal(failed.title, "实时转码播放失败");
  assert.equal(failed.detail, "ffmpeg 退出");
  assert.equal(failed.actionLabel, "重试实时播放");

  assert.equal(notices.describeLiveHlsNotice({ videoName: "a.wmv", status: "playing" }), null);
  assert.equal(notices.describeLiveHlsNotice({ videoName: "a.wmv", status: "idle" }), null);
});

test("unplayable notice replaces a black screen only when the container truly cannot be demuxed", () => {
  const notice = notices.describeUnplayableMediaNotice(unplayableBase);

  assert.equal(notice.title, "此格式当前无法播放");
  assert.equal(notice.meta, "第 01 话.Flv");
  assert.equal(notice.actionLabel, "");
  assert.match(notice.detail, /不能解封装/);

  // 编码层面不可播（HEVC / 10-bit 之类）不能断言"播不了"：用户机器上有硬解或系统解码器时
  // 可能真的能放，误报一张大卡片比不报更糟。
  assert.equal(notices.describeUnplayableMediaNotice({ ...unplayableBase, containerUndemuxable: false }), null);
  // 实时 HLS 已接管时不再显示静态"不能播放"拦截卡。
  assert.equal(notices.describeUnplayableMediaNotice({ ...unplayableBase, isLiveHlsActive: true }), null);
});

test("unplayable VC-1 notice falls back to clear explanation when server tools are unavailable", () => {
  const vc1 = notices.describeUnplayableMediaNotice({
    ...unplayableBase,
    videoName: "MIDD-791.wmv",
    detail: "vc1 视频编码将自动实时转码为 H.264 播放。",
  });

  assert.equal(vc1.title, "此格式当前无法播放");
  assert.match(vc1.detail, /vc1/);

  // 服务端没给原因时也不能把 undefined 写进卡片。
  const withoutDetail = notices.describeUnplayableMediaNotice({ ...unplayableBase, detail: "", actionLabel: "" });
  assert.doesNotMatch(withoutDetail.detail, /undefined/);
  assert.match(withoutDetail.detail, /实时转码/);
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

test("undecoded video track notice explains why there is no picture when live HLS is unavailable", () => {
  const notice = notices.describeUnplayableMediaNotice({
    ...unplayableBase,
    videoName: "259LUXU-714.mp4",
    containerUndemuxable: false,
    videoTrackUndecoded: true,
    detail: "mpeg4 视频编码将自动实时转码为 H.264 播放。",
  });

  assert.equal(notice.title, "此影片在本机显示不出画面");
  assert.equal(notice.meta, "259LUXU-714.mp4");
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
    actionLabel: "重试实时播放",
  });

  assert.equal(decodeFailed.title, "此影片无法播放");
  assert.equal(decodeFailed.meta, "MKBD-03.avi");
  assert.equal(decodeFailed.actionLabel, "重试实时播放");
  assert.match(decodeFailed.detail, /解码失败/);
  assert.match(decodeFailed.detail, /重试实时播放/);

  const notSupported = notices.describeMediaElementErrorNotice({
    videoName: "a.wmv",
    errorCode: 4,
    actionLabel: "",
  });
  assert.match(notSupported.detail, /容器或编码/);
  assert.equal(notSupported.actionLabel, "");

  // 拿不到错误码时也要给一句人话，而不是 undefined。
  const unknownCode = notices.describeMediaElementErrorNotice({
    videoName: "a.bin",
    errorCode: 0,
    actionLabel: "",
  });
  assert.doesNotMatch(unknownCode.detail, /undefined/);
  assert.match(unknownCode.detail, /浏览器没能播放/);

  const needsPath = notices.describeMediaElementErrorNotice({
    videoName: "a.avi",
    errorCode: 4,
    actionLabel: "",
    detail: "请先配置本机路径，以启用实时转码播放。",
  });
  assert.match(needsPath.detail, /配置本机路径/);
});

test("live HLS notice uses smooth-playback wording for non-monotonic PTS", () => {
  const notice = notices.describeLiveHlsNotice({
    videoName: "SSIS-743.mp4",
    status: "starting",
    reason: "non-monotonic-pts",
  });
  assert.equal(notice.title, "正在准备平滑播放");
  assert.match(notice.detail, /时间戳/);
  assert.doesNotMatch(notice.detail, /无法直接解码/);
});
