import test from "node:test";
import assert from "node:assert/strict";
import {
  classifyMediaProbe,
  createNeedsLocalPathPlayability,
  detectNonMonotonicPtsFromFrames,
  mediaContentTypeForPath,
  probeVideoTimestampOrder,
  selectCompatibleMediaVideoEncoder,
} from "../server/mediaCompatibility.mjs";
import { scanMediaRoot } from "../server/mediaRoots.mjs";
import { mkdir, truncate, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

function probe({
  format = "matroska,webm",
  video = "h264",
  audio = "aac",
  pixFmt = "yuv420p",
  profile = "High",
  level,
  width = 1920,
  height = 1080,
  avgFrameRate,
  bitRate,
  subtitles = [],
} = {}) {
  return {
    format: { format_name: format, bit_rate: bitRate },
    streams: [
      {
        index: 0,
        codec_type: "video",
        codec_name: video,
        pix_fmt: pixFmt,
        profile,
        level,
        width,
        height,
        avg_frame_rate: avgFrameRate,
        bit_rate: bitRate,
      },
      ...(audio ? [{ index: 1, codec_type: "audio", codec_name: audio }] : []),
      ...subtitles.map((codec, index) => ({ index: index + 2, codec_type: "subtitle", codec_name: codec })),
    ],
  };
}

test("classifies browser direct MP4 media", () => {
  const result = classifyMediaProbe(probe({ format: "mov,mp4,m4a,3gp,3g2,mj2" }), "Episode.mp4");

  assert.equal(result.playability.status, "direct");
  assert.equal(result.canRemux, true);
  assert.equal(result.playability.videoCodec, "h264");
  assert.equal(result.playability.audioCodec, "aac");
});

test("direct MP4 media reports image subtitle limitations", () => {
  const result = classifyMediaProbe(
    probe({ format: "mov,mp4,m4a,3gp,3g2,mj2", subtitles: ["hdmv_pgs_subtitle"] }),
    "Episode.mp4",
  );

  assert.equal(result.playability.status, "direct");
  assert.match(result.playability.reason, /图片型字幕轨/);
});

test("direct H.264 media reports high decode load risk", () => {
  const result = classifyMediaProbe(
    probe({
      format: "mov,mp4,m4a,3gp,3g2,mj2",
      width: 3840,
      height: 2160,
      avgFrameRate: "60000/1001",
      bitRate: "55000000",
      level: 51,
    }),
    "Episode.mp4",
  );

  assert.equal(result.playability.status, "direct");
  assert.equal(result.playability.videoLevel, 51);
  assert.equal(Math.round(result.playability.frameRate), 60);
  assert.equal(result.playability.bitRate, 55000000);
  assert.match(result.playability.performanceWarning, /4K|60fps|高码率|Level 5\.1/);
});

test("classifies MKV with MP4-compatible streams as remux recommended", () => {
  const result = classifyMediaProbe(probe(), "Episode.mkv");

  assert.equal(result.playability.status, "remuxRecommended");
  assert.equal(result.canRemux, true);
});

// .flv/.avi 里常见的就是 H.264+AAC/MP3：容器不在浏览器支持范围内，但编码本身可播，
// 所以必须落到 remuxRecommended（无损换容器），而不是 unsupported（要转码）。
test("classifies FLV and AVI holding H.264 as lossless remux candidates", () => {
  const flv = classifyMediaProbe(probe({ format: "flv", audio: "aac" }), "Episode.flv");
  const avi = classifyMediaProbe(probe({ format: "avi", audio: "mp3" }), "Episode.avi");

  assert.equal(flv.playability.status, "remuxRecommended");
  assert.equal(flv.canRemux, true);
  assert.match(flv.playability.reason, /不能解封装/);
  assert.equal(avi.playability.status, "remuxRecommended");
  assert.equal(avi.canRemux, true);
  assert.match(avi.playability.reason, /不能解封装/);
});

// MKV 在 Chromium 里通常能播（WebM 解封装器覆盖 Matroska），和 .flv/.avi 的处境不同，
// 状态相同但文案必须分开，否则总有一种情况被说错。
test("keeps MKV wording distinct from containers browsers cannot demux", () => {
  const mkv = classifyMediaProbe(probe({ format: "matroska,webm" }), "Episode.mkv");

  assert.equal(mkv.playability.status, "remuxRecommended");
  assert.match(mkv.playability.reason, /不稳定/);
  assert.doesNotMatch(mkv.playability.reason, /不能解封装/);
});

// 客户端靠 containerUndemuxable 决定"要不要在画面区说明此文件播不了"，
// 所以这个字段在每条分支上都必须给出确定的布尔值，不能只在 remuxRecommended 分支存在。
test("always reports whether the container can be demuxed by a browser", () => {
  assert.equal(classifyMediaProbe(probe({ format: "flv" }), "a.flv").playability.containerUndemuxable, true);
  assert.equal(classifyMediaProbe(probe({ format: "avi", audio: "mp3" }), "a.avi").playability.containerUndemuxable, true);
  assert.equal(classifyMediaProbe(probe({ format: "asf", video: "vc1", audio: "wmapro" }), "a.wmv").playability.containerUndemuxable, true);
  assert.equal(classifyMediaProbe(probe({ format: "matroska,webm" }), "a.mkv").playability.containerUndemuxable, false);
  assert.equal(classifyMediaProbe(probe({ format: "mov,mp4,m4a,3gp,3g2,mj2" }), "a.mp4").playability.containerUndemuxable, false);
});

test("classifies WMV VC-1 and ASP as unsupported because the codec itself needs transcoding", () => {
  const vc1 = classifyMediaProbe(probe({ format: "asf", video: "vc1", audio: "wmapro" }), "Episode.wmv");
  const asp = classifyMediaProbe(probe({ format: "avi", video: "mpeg4", audio: "mp3" }), "Episode.avi");

  assert.equal(vc1.playability.status, "unsupported");
  assert.equal(vc1.canRemux, false);
  assert.equal(vc1.canTranscode, true);
  assert.match(vc1.playability.reason, /vc1/);
  assert.equal(asp.playability.status, "unsupported");
  assert.equal(asp.canRemux, false);
  assert.equal(asp.canTranscode, true);
});

test("classifies unsupported codecs that require transcoding", () => {
  const hevc = classifyMediaProbe(probe({ video: "hevc", pixFmt: "yuv420p10le" }), "Episode.mkv");
  const dts = classifyMediaProbe(probe({ audio: "dts" }), "Episode.mkv");

  assert.equal(hevc.playability.status, "unsupported");
  assert.match(hevc.playability.reason, /HEVC|高位深/);
  assert.equal(dts.playability.status, "unsupported");
  assert.match(dts.playability.reason, /dts/);
});

test("browser roots without localPath are marked as needing a local path", () => {
  assert.deepEqual(createNeedsLocalPathPlayability(), {
    status: "needsLocalPath",
    reason: "浏览器添加的媒体库需要先配置本机路径，才能使用 ffprobe/ffmpeg。",
    // 客户端用 containerUndemuxable 是否存在来区分"当前口径"和"旧缓存"，
    // 没探测过的分支也必须给出确定布尔值，否则会被判成旧记录反复重探。
    containerUndemuxable: false,
    nonMonotonicPts: false,
    canRemux: false,
    canTranscode: false,
  });
});

test("detectNonMonotonicPtsFromFrames catches broken B-frame MP4 PTS inversions and ignores normal streams", () => {
  const broken = detectNonMonotonicPtsFromFrames([
    { pict_type: "I", pts_time: "598.569357" },
    { pict_type: "B", pts_time: "598.602723" },
    { pict_type: "B", pts_time: "598.619406" },
    { pict_type: "P", pts_time: "598.586040" },
    { pict_type: "B", pts_time: "598.652772" },
    { pict_type: "P", pts_time: "598.636089" },
  ]);
  assert.equal(broken.nonMonotonicPts, true);
  assert.equal(broken.inversions, 2);
  assert.equal(broken.bFrameCount, 3);

  const healthy = detectNonMonotonicPtsFromFrames([
    { pict_type: "I", pts_time: "0.000000" },
    { pict_type: "B", pts_time: "0.016683" },
    { pict_type: "B", pts_time: "0.033367" },
    { pict_type: "P", pts_time: "0.050050" },
  ]);
  assert.equal(healthy.nonMonotonicPts, false);
  assert.equal(healthy.inversions, 0);
});

test("probeVideoTimestampOrder skips streams without B-frames and samples mid-video if intro has no B-frames", async () => {
  const calls = [];
  const noBFrames = await probeVideoTimestampOrder(
    async (...args) => {
      calls.push(args);
      return JSON.stringify({ frames: [] });
    },
    "clean.mp4",
    {
      format: { format_name: "mov,mp4", duration: "120" },
      streams: [{ index: 0, codec_type: "video", codec_name: "h264", has_b_frames: 0 }],
    },
  );
  assert.equal(noBFrames, false);
  assert.equal(calls.length, 0);

  const introOnlyIP = await probeVideoTimestampOrder(
    async (_cmd, args) => {
      calls.push(args);
      const interval = args[args.indexOf("-read_intervals") + 1];
      if (interval === "%+#48") {
        return JSON.stringify({
          frames: [
            { pict_type: "I", pts_time: "0.000" },
            { pict_type: "P", pts_time: "0.016" },
          ],
        });
      }
      return JSON.stringify({
        frames: [
          { pict_type: "I", pts_time: "12.000" },
          { pict_type: "B", pts_time: "12.033" },
          { pict_type: "P", pts_time: "12.016" },
          { pict_type: "B", pts_time: "12.066" },
          { pict_type: "P", pts_time: "12.050" },
        ],
      });
    },
    "broken-after-intro.mp4",
    {
      format: { format_name: "mov,mp4", duration: "120" },
      streams: [{ index: 0, codec_type: "video", codec_name: "h264", has_b_frames: 2 }],
    },
  );
  assert.equal(introOnlyIP, true);
  assert.equal(calls.length, 2);
});

test("classifyMediaProbe surfaces nonMonotonicPts and performance warning for direct MP4", () => {
  const raw = probe({ format: "mov,mp4,m4a,3gp,3g2,mj2" });
  raw.streams[0].non_monotonic_pts = true;
  const result = classifyMediaProbe(raw, "SSIS-743.mp4");
  assert.equal(result.playability.status, "direct");
  assert.equal(result.playability.nonMonotonicPts, true);
  assert.match(result.playability.performanceWarning, /时间戳|PTS/);
});

test("compatible encoder selection prefers working hardware and falls back to software", async () => {
  const attempted = [];
  const selected = await selectCompatibleMediaVideoEncoder(async (_command, args) => {
    const encoder = args[args.indexOf("-c:v") + 1];
    attempted.push(encoder);
    if (encoder !== "h264_qsv") throw new Error("unavailable");
  });
  assert.equal(selected, "h264_qsv");
  assert.deepEqual(attempted, ["h264_nvenc", "h264_qsv"]);

  const software = await selectCompatibleMediaVideoEncoder(async () => { throw new Error("unavailable"); });
  assert.equal(software, "libx264");
});

test("maps media content types by extension", () => {
  assert.equal(mediaContentTypeForPath("E01.mp4"), "video/mp4");
  assert.equal(mediaContentTypeForPath("E01.m4v"), "video/mp4");
  assert.equal(mediaContentTypeForPath("E01.webm"), "video/webm");
  assert.equal(mediaContentTypeForPath("E01.ogg"), "video/ogg");
  assert.equal(mediaContentTypeForPath("E01.ogv"), "video/ogg");
  assert.equal(mediaContentTypeForPath("E01.mov"), "video/quicktime");
  assert.equal(mediaContentTypeForPath("E01.mkv"), "video/x-matroska");
  assert.equal(mediaContentTypeForPath("E01.wmv"), "video/x-ms-wmv");
  assert.equal(mediaContentTypeForPath("E01.avi"), "video/x-msvideo");
  assert.equal(mediaContentTypeForPath("E01.flv"), "video/x-flv");
  assert.equal(mediaContentTypeForPath("E01.VTT"), "text/vtt; charset=utf-8");
  assert.equal(mediaContentTypeForPath("cover.jpeg"), "image/jpeg");
  assert.equal(mediaContentTypeForPath("cover.webp"), "image/webp");
  assert.equal(mediaContentTypeForPath("notes.txt"), "application/octet-stream");
});

test("scanMediaRoot attaches playability from the provided inspector", async () => {
  const directory = path.join(tmpdir(), `web-player-media-compat-${Date.now()}`);
  await mkdir(directory, { recursive: true });
  const videoPath = path.join(directory, "E01.mkv");
  await writeFile(videoPath, "");
  await truncate(videoPath, 51 * 1024 * 1024);

  const result = await scanMediaRoot(
    { id: "anime", label: "Anime", path: directory, source: "local" },
    {
      createVideoPlayability: async () => ({
        status: "remuxRecommended",
        reason: "测试",
      }),
    },
  );

  assert.equal(result.videos.length, 1);
  assert.equal(result.videos[0].playability.status, "remuxRecommended");
});
