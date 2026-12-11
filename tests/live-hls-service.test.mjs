import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { access, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import {
  buildLiveHlsPlaylist,
  computeLiveHlsSegmentDurations,
  createLiveHlsFfmpegArgs,
  createLiveHlsService,
  formatLiveHlsSegmentName,
  planLiveHlsEncoding,
} from "../server/liveHlsService.mjs";

function createFakeFfmpegChild(onStart) {
  const child = new EventEmitter();
  child.pid = 0;
  child.stderr = new EventEmitter();
  child.kill = () => {
    queueMicrotask(() => child.emit("close", 1));
    return true;
  };
  queueMicrotask(() => onStart?.(child));
  return child;
}

test("buildLiveHlsPlaylist generates complete VOD playlist and merges tiny tail", () => {
  const durations = computeLiveHlsSegmentDurations(10.2, 4);
  assert.deepEqual(durations, [4, 4, 2.2]);

  const mergedTail = computeLiveHlsSegmentDurations(8.2, 4);
  assert.deepEqual(mergedTail, [4, 4.2]);

  const playlist = buildLiveHlsPlaylist(10.2, 4);
  assert.match(playlist, /#EXT-X-PLAYLIST-TYPE:VOD/);
  assert.match(playlist, /#EXT-X-ENDLIST/);
  assert.match(playlist, /seg_00000\.ts/);
  assert.match(playlist, /seg_00002\.ts/);
});

test("planLiveHlsEncoding copies H.264 video and stereo AAC, transcodes WMV3 and WMA", () => {
  const h264InWmv = planLiveHlsEncoding({
    video: { codec: "h264", profile: "High", pixelFormat: "yuv420p" },
    audio: { codec: "aac", channels: 2 },
  }, "h264_nvenc");
  assert.equal(h264InWmv.videoMode, "copy");
  assert.equal(h264InWmv.audioMode, "copy");

  const wmv3 = planLiveHlsEncoding({
    video: { codec: "wmv3", pixelFormat: "yuv420p" },
    audio: { codec: "wmav2", channels: 2 },
  }, "h264_nvenc");
  assert.equal(wmv3.videoMode, "transcode");
  assert.equal(wmv3.videoEncoder, "h264_nvenc");
  assert.equal(wmv3.audioMode, "transcode");

  const tenBit = planLiveHlsEncoding({
    video: { codec: "h264", profile: "High 10", pixelFormat: "yuv420p10le" },
    audio: { codec: "aac", channels: 6 },
  }, "libx264");
  assert.equal(tenBit.videoMode, "transcode");
  assert.equal(tenBit.audioMode, "transcode");

  const brokenPtsH264 = planLiveHlsEncoding({
    video: { codec: "h264", profile: "Main", pixelFormat: "yuv420p", frameRate: 29.97, nonMonotonicPts: true },
    audio: { codec: "aac", channels: 2 },
  }, "h264_nvenc");
  assert.equal(brokenPtsH264.videoMode, "transcode");
  assert.equal(brokenPtsH264.videoEncoder, "h264_nvenc");
  assert.equal(brokenPtsH264.audioMode, "transcode");
  assert.equal(Math.round(brokenPtsH264.frameRate), 30);
});

test("createLiveHlsFfmpegArgs sets seek offset, GOP, and avoids make_zero wiping output_ts_offset", () => {
  const args = createLiveHlsFfmpegArgs({
    sourcePath: "D:\\videos\\sample.wmv",
    sessionDir: "D:\\tmp\\s1",
    startSegmentIndex: 10,
    segmentDuration: 4,
    plan: { videoMode: "transcode", videoEncoder: "libx264", audioMode: "transcode", deinterlace: false, frameRate: 30 },
  });

  assert.equal(args[args.indexOf("-ss") + 1], "40");
  assert.equal(args[args.indexOf("-output_ts_offset") + 1], "40");
  assert.equal(args.includes("-avoid_negative_ts"), false);
  assert.equal(args[args.indexOf("-muxdelay") + 1], "0");
  assert.equal(args[args.indexOf("-g") + 1], "120");
  assert.equal(args[args.indexOf("-start_number") + 1], "10");
  assert.equal(args[args.indexOf("-c:v") + 1], "libx264");
  assert.equal(args[args.indexOf("-c:a") + 1], "aac");
  assert.equal(args.includes("temp_file+independent_segments"), true);

  const qsvArgs = createLiveHlsFfmpegArgs({
    sourcePath: "D:\\videos\\sample.mp4",
    sessionDir: "D:\\tmp\\s2",
    startSegmentIndex: 0,
    segmentDuration: 4,
    plan: { videoMode: "transcode", videoEncoder: "h264_qsv", audioMode: "transcode", deinterlace: false, frameRate: 29.97 },
  });
  assert.equal(qsvArgs[qsvArgs.indexOf("-g") + 1], "120");
  assert.equal(qsvArgs[qsvArgs.indexOf("-idr_interval") + 1], "0");
  assert.equal(qsvArgs.includes("-avoid_negative_ts"), true);
});

test("createLiveHlsService serves segments, restarts ffmpeg on far seek, falls back to libx264, and cleans up", async () => {
  const rootDir = await mkdtemp(path.join(tmpdir(), "web-player-live-hls-"));
  const sourcePath = path.join(rootDir, "sample.wmv");
  await writeFile(sourcePath, "dummy-wmv");

  const spawnCalls = [];
  const service = createLiveHlsService({
    rootDir: path.join(rootDir, "sessions"),
    idleTimeoutMs: 0,
    segmentWaitTimeoutMs: 5000,
    runProcessImpl: async (command, args) => {
      if (command === "ffmpeg") {
        const enc = args[args.indexOf("-c:v") + 1];
        if (enc === "h264_nvenc") return "";
        throw new Error("unavailable");
      }
      return JSON.stringify({
        format: { format_name: "asf", duration: "120" },
        streams: [
          { index: 0, codec_type: "video", codec_name: "wmv3", pix_fmt: "yuv420p" },
          { index: 1, codec_type: "audio", codec_name: "wmav2", channels: 2 },
        ],
      });
    },
    spawnImpl: (_command, args) => {
      const startNumber = Number(args[args.indexOf("-start_number") + 1]);
      const encoder = args[args.indexOf("-c:v") + 1];
      const segTemplate = args[args.indexOf("-hls_segment_filename") + 1];
      const sessionDir = path.dirname(segTemplate);
      spawnCalls.push({ startNumber, encoder });

      return createFakeFfmpegChild(async (child) => {
        if (encoder === "h264_nvenc") {
          // 模拟硬件编码运行期失败，验证自动回退 libx264。
          child.stderr.emit("data", Buffer.from("nvenc init failed"));
          child.emit("close", 1);
          return;
        }
        await writeFile(path.join(sessionDir, formatLiveHlsSegmentName(startNumber)), "ts-segment-bytes");
      });
    },
  });

  try {
    const created = await service.createSession({ sourcePath, startSeconds: 0 });
    assert.equal(created.videoMode, "transcode");
    assert.equal(created.segmentCount, 30);
    assert.ok(service.getPlaylist(created.sessionId)?.includes("seg_00029.ts"));

    const seg0 = await service.getSegmentPath(created.sessionId, 0);
    assert.match(seg0, /seg_00000\.ts$/);
    assert.deepEqual(spawnCalls.map((item) => item.encoder), ["h264_nvenc", "libx264"]);

    // 大幅 Seek 到第 20 段（80 秒处）：触发重启 ffmpeg，且沿用已回退的 libx264。
    const seg20 = await service.getSegmentPath(created.sessionId, 20);
    assert.match(seg20, /seg_00020\.ts$/);
    assert.equal(spawnCalls.at(-1).startNumber, 20);
    assert.equal(spawnCalls.at(-1).encoder, "libx264");

    const sessionDir = path.dirname(seg20);
    await service.deleteSession(created.sessionId);
    assert.equal(service.getActiveSessionCount(), 0);
    await assert.rejects(access(sessionDir));

    // 删除文件前按 sourcePath 关闭对应实时流会话，释放 ffmpeg 文件句柄。
    const created2 = await service.createSession({ sourcePath, startSeconds: 0 });
    assert.equal(service.getActiveSessionCount(), 1);
    const closedCount = await service.closeSessionsForSourcePath(sourcePath);
    assert.equal(closedCount, 1);
    assert.equal(service.getActiveSessionCount(), 0);
    assert.equal(service.getPlaylist(created2.sessionId), null);
  } finally {
    await service.close();
    await rm(rootDir, { recursive: true, force: true });
  }
});
