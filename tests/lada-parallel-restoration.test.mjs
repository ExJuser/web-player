import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import {
  createSegmentConcatScript,
  createSegmentExtractionArgs,
  createSegmentMergeArgs,
  ladaDefaultLaneCount,
  mergeLaneProgress,
  normalizeLadaLaneCount,
  parseVideoKeyframeTimes,
  parseVideoPacketTimeline,
  planLadaRestorationSegments,
  resolveLaneCountByVram,
  restoreVideoInParallelLanes,
} from "../server/ladaParallelRestoration.mjs";
import { removeMediaTaskDirectory } from "../server/mediaTaskArtifacts.mjs";

test("parses keyframe times from ffprobe packet csv and ignores non-keyframes", () => {
  const output = [
    "0.000000,K__",
    "0.033367,__",
    "0.066733,__",
    "10.010000,K__",
    "10.043367,__",
    "",
    "not-a-number,K__",
    "5.005000,K__",
    "5.005000,K__",
  ].join("\n");

  assert.deepEqual(parseVideoKeyframeTimes(output), [0, 5.005, 10.01]);
  // 没有 flags 列的输出（不同 ffprobe 版本）不认：宁可退回单路，也不要切错点位。
  assert.deepEqual(parseVideoKeyframeTimes("0.000000\n10.000000\n"), []);
  assert.deepEqual(parseVideoKeyframeTimes(""), []);
});

test("detects the negative leading pts that would break audio sync when cutting", () => {
  // 干净文件：包从 0 开始。
  assert.deepEqual(parseVideoPacketTimeline("0.000000,K__\n0.033367,__\n10.010000,K__\n"), {
    keyframeTimes: [0, 10.01],
    preRollSeconds: 0,
  });
  // 用 `-ss ... -c copy` 切过的文件：前导帧 PTS 为负、靠编辑列表对齐；
  // 再切一次就会丢编辑列表 → 音画错位约等于前导长度，必须退回单路。
  assert.deepEqual(parseVideoPacketTimeline("-5.939273,KD_\n0.000000,K__\n8.341000,K__\n"), {
    keyframeTimes: [0, 8.341],
    preRollSeconds: 5.939273,
  });
});

test("plans balanced keyframe-aligned segments without gaps or overlaps", () => {
  const keyframeTimes = Array.from({ length: 60 }, (_, index) => index * 100);
  const segments = planLadaRestorationSegments({
    durationSeconds: 6000,
    keyframeTimes,
    laneCount: 3,
  });

  assert.equal(segments.length, 3);
  assert.equal(segments[0].startTime, 0);
  assert.equal(segments.at(-1).endTime, 6000);
  for (let index = 1; index < segments.length; index += 1) {
    assert.equal(segments[index].startTime, segments[index - 1].endTime);
    // 切点必须在关键帧上，否则 ffmpeg 会吸附到前一个关键帧，段间就重叠/漏帧。
    assert.equal(keyframeTimes.includes(segments[index].startTime), true);
  }
  const durations = segments.map((segment) => segment.durationSeconds);
  assert.equal(Math.max(...durations) - Math.min(...durations) <= 200, true);
});

test("refuses to split when keyframes are missing or the video is too short", () => {
  assert.deepEqual(planLadaRestorationSegments({ durationSeconds: 6000, keyframeTimes: [], laneCount: 2 }), []);
  assert.deepEqual(planLadaRestorationSegments({ durationSeconds: 6000, keyframeTimes: [0], laneCount: 1 }), []);
  // 只有首帧一个关键帧：切不出两段，交给调用方退回单路。
  assert.deepEqual(planLadaRestorationSegments({ durationSeconds: 6000, keyframeTimes: [0, 6000], laneCount: 2 }), []);
  // 片段太短，切了反而多付模型加载开销。
  assert.deepEqual(planLadaRestorationSegments({ durationSeconds: 40, keyframeTimes: [0, 10, 20, 30], laneCount: 2 }), []);
});

test("clamps lane count and converges on the vram gate", () => {
  assert.equal(ladaDefaultLaneCount, 2);
  assert.equal(normalizeLadaLaneCount(undefined), 2);
  assert.equal(normalizeLadaLaneCount(0), 1);
  assert.equal(normalizeLadaLaneCount(9), 3);
  assert.equal(normalizeLadaLaneCount("2"), 2);

  // 空闲 9GB 左右（浏览器还占着 3GB）要给到 2 路，只有显存基本空着才放 3 路。
  assert.equal(resolveLaneCountByVram({ requested: 3, freeVramMb: 9000 }), 2);
  assert.equal(resolveLaneCountByVram({ requested: 2, freeVramMb: 9000 }), 2);
  assert.equal(resolveLaneCountByVram({ requested: 3, freeVramMb: 30000 }), 3);
  assert.equal(resolveLaneCountByVram({ requested: 2, freeVramMb: 2000 }), 1);
  // 读不到显存（没有 nvidia-smi）时不拦，按请求值走。
  assert.equal(resolveLaneCountByVram({ requested: 2, freeVramMb: null }), 2);
});

test("builds lossless cut, concat and merge arguments", () => {
  const segment = { index: 0, startTime: 12.5, endTime: 30, durationSeconds: 17.5 };
  const cutArgs = createSegmentExtractionArgs("D:\\Media\\Movie.mkv", segment, "D:\\Media\\lane-1\\segment.mkv");
  assert.deepEqual(cutArgs.slice(0, 8), ["-v", "error", "-y", "-ss", "12.5500", "-noaccurate_seek", "-i", "D:\\Media\\Movie.mkv"]);
  // `-t` 只按段长截断；定位时间往后挪一点点是为了不吸附到上一个关键帧（会多带一个 GOP）。
  assert.equal(cutArgs[9], "17.5000");
  assert.equal(cutArgs.includes("copy"), true);
  assert.equal(cutArgs.includes("-an"), false);

  const script = createSegmentConcatScript(["D:\\Media\\lane-1\\output.mp4", "D:\\Media\\lane-2\\output.mp4"]);
  assert.match(script, /^ffconcat version 1\.0\nfile 'D:\/Media\/lane-1\/output\.mp4'\nfile 'D:\/Media\/lane-2\/output\.mp4'\n$/);

  // 没有音轨时不要凭空映射一条音轨出来。
  assert.equal(createSegmentExtractionArgs("a.mp4", segment, "b.mp4", { hasAudio: false }).includes("0:a:0?"), false);
  assert.equal(createSegmentMergeArgs("a.ffconcat", "b.mp4", { hasAudio: false }).includes("0:a:0?"), false);

  const mergeArgs = createSegmentMergeArgs("D:\\Media\\lanes.ffconcat", "D:\\Media\\output.mp4");
  assert.deepEqual(mergeArgs.slice(0, 6), ["-v", "error", "-y", "-f", "concat", "-safe"]);
  assert.equal(mergeArgs.includes("copy"), true);
  assert.equal(mergeArgs.at(-1), "D:\\Media\\output.mp4");
});

test("weights lane progress by segment length", () => {
  const segments = [
    { durationSeconds: 90 },
    { durationSeconds: 10 },
  ];
  assert.equal(mergeLaneProgress(segments, [100, 0]), 90);
  assert.equal(mergeLaneProgress(segments, [0, 100]), 10);
  assert.equal(mergeLaneProgress(segments, [50, 50]), 50);
  // 全部跑完也只到 99：整片进度留给"合并完成"那一步。
  assert.equal(mergeLaneProgress(segments, [100, 100]), 99);
  assert.equal(mergeLaneProgress([], [100]), 0);
});

function createParallelHarness({ failLane = 0 } = {}) {
  const calls = [];
  const runProcess = async (command, args) => {
    calls.push({ command, args: [...args] });
    if (command === "ffmpeg" && args.includes("-ss")) {
      const outputPath = args.at(-1);
      await mkdir(path.dirname(outputPath), { recursive: true });
      await writeFile(outputPath, "cut");
      return "";
    }
    if (command === "ffmpeg" && args.includes("concat")) {
      const concatPath = args[args.indexOf("-i") + 1];
      const outputPath = args.at(-1);
      const script = await readFile(concatPath, "utf8");
      await writeFile(outputPath, script);
      return "";
    }
    if (command === "lada") {
      const outputPath = args[args.indexOf("--output") + 1];
      const inputPath = args[args.indexOf("--input") + 1];
      if (failLane && inputPath.endsWith(`lane-${failLane}${path.sep}segment.mp4`)) throw new Error("LADA crashed");
      await writeFile(outputPath, "restored");
      return "";
    }
    throw new Error(`unexpected command ${command}`);
  };
  return { runProcess, calls };
}

test("runs one lada lane per segment and merges them in order", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "web-player-lada-lanes-"));
  const sourcePath = path.join(directory, "Movie.mp4");
  await writeFile(sourcePath, "source");
  const progressEvents = [];
  const { runProcess, calls } = createParallelHarness();

  try {
    const result = await restoreVideoInParallelLanes({
      runProcess: async (command, args, options) => {
        if (command === "lada") options.onStdout(Buffer.from("Processing video:  50%|\r"));
        return runProcess(command, args);
      },
      sourcePath,
      taskDirectory: directory,
      laneCount: 2,
      durationSeconds: 3600,
      keyframeTimes: [0, 300, 600, 900, 1200, 1500, 1800, 2100, 2400, 2700, 3000, 3300, 3600],
      onLanesProgress: (event) => progressEvents.push(event),
      restoreLane: async ({ inputPath, outputPath, onProgress }) => {
        await runProcess("lada", ["--input", inputPath, "--output", outputPath]);
        onProgress(100);
      },
      mkdirImpl: mkdir,
    });

    assert.equal(result.laneCount, 2);
    assert.equal(result.segments.length, 2);
    assert.equal(path.basename(result.outputPath), "output.mp4");
    // 切段 2 次 + 合并 1 次，lada 每段各一次。
    assert.equal(calls.filter((call) => call.command === "ffmpeg" && call.args.includes("-ss")).length, 2);
    assert.equal(calls.filter((call) => call.command === "lada").length, 2);
    assert.equal(calls.filter((call) => call.command === "ffmpeg" && call.args.includes("concat")).length, 1);

    const merged = await readFile(result.outputPath, "utf8");
    assert.match(merged, /lane-1\/output\.mp4/);
    assert.match(merged, /lane-2\/output\.mp4/);
    assert.equal(progressEvents.at(-1).percent, 99);
    assert.equal(progressEvents.at(-1).laneCount, 2);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("aborts the remaining lanes and names the failed lane", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "web-player-lada-lanes-fail-"));
  const sourcePath = path.join(directory, "Movie.mp4");
  await writeFile(sourcePath, "source");
  const { runProcess } = createParallelHarness({ failLane: 2 });
  const aborted = [];
  const controller = new AbortController();

  try {
    await assert.rejects(() => restoreVideoInParallelLanes({
      runProcess,
      sourcePath,
      taskDirectory: directory,
      laneCount: 2,
      durationSeconds: 3600,
      keyframeTimes: [0, 300, 600, 900, 1200, 1500, 1800, 2100, 2400, 2700, 3000, 3300, 3600],
      signal: controller.signal,
      restoreLane: async ({ inputPath, outputPath, signal }) => {
        if (inputPath.endsWith(`lane-2${path.sep}segment.mp4`)) {
          throw new Error("LADA crashed");
        }
        aborted.push(signal.aborted);
        // 另一条路会被中止：这里模拟"取消后拒绝"。
        await new Promise((resolve, reject) => {
          signal.addEventListener("abort", () => reject(new Error("已取消马赛克修复。")), { once: true });
          setTimeout(resolve, 50);
        });
        await runProcess("lada", ["--input", inputPath, "--output", outputPath]);
      },
    }), /第 2\/2 路修复失败：LADA crashed/);

    await new Promise((resolve) => setTimeout(resolve, 120));
    assert.equal(aborted.every((value) => value === false), true);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("falls back to a single lane when cutting is unavailable", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "web-player-lada-lanes-fallback-"));
  const sourcePath = path.join(directory, "Movie.mp4");
  await writeFile(sourcePath, "source");
  const fallbacks = [];

  try {
    const result = await restoreVideoInParallelLanes({
      runProcess: async () => {
        throw new Error("ffmpeg is not installed");
      },
      sourcePath,
      taskDirectory: directory,
      laneCount: 2,
      durationSeconds: 3600,
      keyframeTimes: [0, 300, 600, 900, 1200, 1800, 2400, 3000, 3600],
      onFallback: (error) => fallbacks.push(error.message),
      restoreLane: async () => { throw new Error("不该跑到这里"); },
    });

    assert.deepEqual(result, { laneCount: 1, segments: [], outputPath: null });
    assert.deepEqual(fallbacks, ["ffmpeg is not installed"]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("retries deleting the task directory and reports what is left behind", async () => {
  const attempts = [];
  const removed = await removeMediaTaskDirectory("D:\\Media\\.Movie-lada-1-abcd", {
    rmImpl: async (target, options) => {
      attempts.push({ target, options });
    },
  });
  assert.deepEqual(removed, { removed: true, message: "" });
  // 必须让 node 自己重试 EBUSY：一次失败就会把上 GB 半成品永远留在媒体库目录里。
  assert.equal(attempts[0].options.recursive, true);
  assert.equal(attempts[0].options.force, true);
  assert.equal(attempts[0].options.maxRetries > 0, true);
  assert.equal(attempts[0].options.retryDelay > 0, true);

  const failed = await removeMediaTaskDirectory("D:\\Media\\.Movie-lada-1-abcd", {
    rmImpl: async () => { throw new Error("EBUSY: resource busy or locked"); },
  });
  assert.equal(failed.removed, false);
  assert.match(failed.message, /EBUSY/);

  assert.deepEqual(await removeMediaTaskDirectory(null), { removed: false, message: "" });
});
