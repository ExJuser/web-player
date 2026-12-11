import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const appSource = await readFile(new URL("../src/App.tsx", import.meta.url), "utf8");

/** App.tsx 里从某个标记开始的一段源码，用来把断言限定在单个函数内。 */
function sliceFrom(startMarker, endMarker) {
  const start = appSource.indexOf(startMarker);
  assert.notEqual(start, -1, `找不到 ${startMarker}`);
  const end = appSource.indexOf(endMarker, start);
  assert.notEqual(end, -1, `找不到 ${endMarker}`);
  return appSource.slice(start, end);
}

/**
 * 实测背景（headless Chrome 154 播 mpeg4 / MPEG-4 Part 2 的 MP4）：
 * `error === null`、`readyState === 4`、`paused === false`、时间在走、`videoWidth === 0`、
 * `totalVideoFrames === 0`——它只是把解不开的视频轨丢掉、照常放音频。
 *
 * 于是"容器不解封装"（ffprobe 预判）和"媒体元素报错"（error 事件）两条路都不成立，
 * 用户看到的是**有声黑屏、一句话都没有**。这条链路一旦被摘掉就会退回那个状态：
 * 元素事实要持续记账 → 和 ffprobe 的视频编码一起判定 → 交给画面区提示卡。
 */
test("有视频轨却解不出画面时，画面区必须给出提示与转码入口", () => {
  const recorder = sliceFrom("const handleVideoTrackPicture", 'element.addEventListener("loadedmetadata"');
  // 事实直接来自画面元素，不是按扩展名猜的。
  assert.match(recorder, /element\.videoWidth/, "判定必须读画面元素解出来的宽度");
  assert.match(recorder, /element\.readyState/, "元数据没到之前不能下结论");
  // 只认当前这一部影片：换片时元素会先回到 readyState 0，结论必须跟着影片走。
  assert.match(recorder, /activeVideoElement\(\) !== element \|\| currentVideoIdRef\.current !== currentVideo\.id/);
  // 值没变就返回原对象，否则 timeupdate 每秒几次把整棵 App 重渲染。
  assert.match(recorder, /\? previous\s*\n?\s*: \{ videoId: currentVideo\.id, videoWidth, readyState \}/);

  // canplay 只来一次，必须有持续事件兜住"播放中途才知道解不出画面"和"换到兼容 MP4 之后恢复"。
  assert.match(appSource, /element\.addEventListener\("canplay", handleCanPlay/, "canplay 上要先记一次画面事实");
  assert.match(appSource, /element\.addEventListener\("timeupdate", handleVideoTrackPicture\)/, "播放过程中要持续刷新");
  assert.match(appSource, /element\.removeEventListener\("timeupdate", handleVideoTrackPicture\)/, "收尾要摘掉监听");

  const decision = sliceFrom("const videoTrackUndecoded = useMemo(", "const liveHlsTriggerReason = useMemo(");
  assert.match(decision, /isVideoTrackUndecoded\(\{/);
  // 纯音频文件的 videoWidth 也是 0，必须由 ffprobe 说"确实有视频轨"才敢弹卡。
  assert.match(decision, /probedVideoCodec: currentVideo\.playability\?\.videoCodec/);
  assert.match(decision, /videoElementPicture\?\.videoId === currentVideo\.id/, "不能拿上一部影片的元素状态判这一部");

  const liveHlsDecision = sliceFrom("const liveHlsTriggerReason = useMemo(", "const liveHlsStartSeconds = useMemo(");
  assert.match(liveHlsDecision, /resolveLiveHlsTriggerReason\(\{/);
  assert.match(liveHlsDecision, /videoTrackUndecoded,/);

  const notice = sliceFrom("const unplayableMediaNotice = useMemo(", "const mediaErrorNotice = useMemo(");
  assert.match(notice, /videoTrackUndecoded,/, "判定结果必须进画面区提示卡");
  assert.match(notice, /isLiveHlsActive,/, "实时 HLS 接管后不显示静态拦截卡");
});
