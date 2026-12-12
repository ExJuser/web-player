import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  FANART_TIMELINE_ALGORITHM_VERSION,
  buildAspectCropVariants,
  classifyFanartMatch,
  computeGrayscaleZncc,
  computeSobelMagnitude,
  createFanartTimelineService,
  createFanartTimelineSummary,
  extractFrameFeatures,
  scoreFrameFeatures,
} from "../server/fanartTimelineService.mjs";
import { LocalDataSqliteStore } from "../server/sqliteStorage.mjs";

function makeSyntheticRgbFrame(seed = 0, brightnessScale = 1, brightnessOffset = 0, width = 32, height = 18) {
  const buf = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = (y * width + x) * 3;
      const baseR = ((x * 11 + y * 7 + seed * 37) % 180) + 20;
      const baseG = ((x * 5 + y * 13 + seed * 19) % 180) + 20;
      const baseB = ((x * 9 + y * 3 + seed * 29) % 180) + 20;
      buf[idx] = Math.max(0, Math.min(255, Math.round(baseR * brightnessScale + brightnessOffset)));
      buf[idx + 1] = Math.max(0, Math.min(255, Math.round(baseG * brightnessScale + brightnessOffset)));
      buf[idx + 2] = Math.max(0, Math.min(255, Math.round(baseB * brightnessScale + brightnessOffset)));
    }
  }
  return buf;
}

function makeGrayPattern(seed = 0, scale = 1, offset = 0, width = 160, height = 90) {
  const buf = Buffer.alloc(width * height);
  for (let i = 0; i < buf.length; i += 1) {
    const val = ((i * (seed + 7) + Math.floor(i / width) * 13) % 160) + 30;
    buf[i] = Math.max(0, Math.min(255, Math.round(val * scale + offset)));
  }
  return buf;
}

function createFakeChild({ stdoutBuffer = Buffer.alloc(0), stderrLines = [], exitCode = 0, delayMs = 5, holdOpen = false } = {}) {
  const child = new EventEmitter();
  child.pid = Math.floor(Math.random() * 50000) + 10000;
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.killed = false;
  child.kill = () => {
    child.killed = true;
    queueMicrotask(() => child.emit("close", null));
    return true;
  };
  if (!holdOpen) {
    setTimeout(() => {
      if (child.killed) return;
      for (const line of stderrLines) {
        child.stderr.emit("data", Buffer.from(`${line}\n`, "utf8"));
      }
      if (stdoutBuffer.length) {
        child.stdout.emit("data", stdoutBuffer);
      }
      child.emit("close", exitCode);
    }, delayMs);
  }
  return child;
}

test("extractFrameFeatures 与 scoreFrameFeatures 对亮度/对比度偏移保持高相似度", () => {
  const ref = extractFrameFeatures(makeSyntheticRgbFrame(1, 1, 0));
  const brighter = extractFrameFeatures(makeSyntheticRgbFrame(1, 0.85, 25));
  const different = extractFrameFeatures(makeSyntheticRgbFrame(4, 1, 0));

  const sameScore = scoreFrameFeatures(brighter, ref);
  const diffScore = scoreFrameFeatures(different, ref);
  assert.ok(sameScore.score > 0.97, `期望同画面高亮度偏移得分 > 0.97，实际 ${sameScore.score}`);
  assert.ok(diffScore.score < 0.7, `期望不同画面得分 < 0.7，实际 ${diffScore.score}`);
});

test("computeGrayscaleZncc 与 classifyFanartMatch 正确划分精准/疑似/未命中并拦截边缘失配", () => {
  const a = makeGrayPattern(2, 1, 0);
  const b = makeGrayPattern(2, 0.8, 20);
  const c = makeGrayPattern(9, 1, 0);
  assert.ok(computeGrayscaleZncc(a, b) > 0.99);
  assert.ok(computeGrayscaleZncc(a, c) < 0.5);
  assert.ok(computeGrayscaleZncc(computeSobelMagnitude(a, 160, 90), computeSobelMagnitude(b, 160, 90)) > 0.99);

  assert.deepEqual(
    classifyFanartMatch({ refinedScore: 0.912, hiResZncc: 0.884, edgeZncc: 0.45, timestampSeconds: 123.44 }),
    { status: "matched", confidence: "exact", timestampSeconds: 123.4, score: 0.912, hiResScore: 0.884, edgeScore: 0.45 },
  );
  assert.deepEqual(
    classifyFanartMatch({ refinedScore: 0.78, hiResZncc: 0.65, edgeZncc: 0.25, timestampSeconds: 456.78 }),
    { status: "matched", confidence: "approximate", timestampSeconds: 456.8, score: 0.78, hiResScore: 0.65, edgeScore: 0.25 },
  );
  // 只有亮度相似但边缘结构完全不匹配（例如纯光影巧合或错帧）必须被挡掉。
  assert.deepEqual(
    classifyFanartMatch({ refinedScore: 0.74, hiResZncc: 0.71, edgeZncc: 0.08, timestampSeconds: 200 }),
    { status: "unmatched", confidence: "none", timestampSeconds: null, score: 0.74, hiResScore: 0.71, edgeScore: 0.08 },
  );
  assert.deepEqual(
    classifyFanartMatch({ refinedScore: 0.68, hiResZncc: 0.58, edgeZncc: 0.3, timestampSeconds: 200 }),
    { status: "unmatched", confidence: "none", timestampSeconds: null, score: 0.68, hiResScore: 0.58, edgeScore: 0.3 },
  );

  const landscapeVariants = buildAspectCropVariants(800, 450).map((item) => item.key);
  assert.deepEqual(landscapeVariants, ["full100", "center85"]);
  const threeTwoVariants = buildAspectCropVariants(800, 534).map((item) => item.key);
  assert.deepEqual(threeTwoVariants, ["asp100", "asp85", "full100"]);
  const portraitVariants = buildAspectCropVariants(534, 800).map((item) => item.key);
  assert.deepEqual(portraitVariants, ["port100"]);
});

test("createFanartTimelineSummary 统计横屏 16:9 与各置信度计数", () => {
  const summary = createFanartTimelineSummary([
    { isLandscape16x9: true, confidence: "exact" },
    { isLandscape16x9: true, confidence: "approximate" },
    { isLandscape16x9: false, confidence: "none" },
  ]);
  assert.deepEqual(summary, {
    total: 3,
    landscapeCount: 2,
    exactCount: 1,
    approximateCount: 1,
    matchedCount: 2,
    unmatchedCount: 1,
  });
});

test("fanartTimelineService 完成扫描落库、缓存命中与剧照变更失效", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "lwp-fanart-svc-"));
  const dataRoot = path.join(root, ".data");
  const mediaRoot = path.join(root, "media");
  const videoDir = path.join(mediaRoot, "TestTitle");
  const fanartDir = path.join(videoDir, "extrafanart");
  await mkdir(fanartDir, { recursive: true });
  await mkdir(path.join(dataRoot, "libraries"), { recursive: true });
  await mkdir(path.join(dataRoot, "photo-albums"), { recursive: true });

  await writeFile(path.join(videoDir, "TEST-001.mp4"), "video");
  await writeFile(path.join(fanartDir, "1.jpg"), "img1");
  await writeFile(path.join(fanartDir, "2.jpg"), "img2");
  await writeFile(path.join(fanartDir, "3.jpg"), "img3");

  const store = new LocalDataSqliteStore({
    dataRoot,
    librariesRoot: path.join(dataRoot, "libraries"),
    photoAlbumsRoot: path.join(dataRoot, "photo-albums"),
    indexPath: path.join(dataRoot, "index.json"),
    globalDataPath: path.join(dataRoot, "global.json"),
  });

  const frame1Rgb = makeSyntheticRgbFrame(1);
  const frameOtherRgb = makeSyntheticRgbFrame(7);
  const frame1Gray = makeGrayPattern(1);
  const frameOtherGray = makeGrayPattern(5);
  // 第三张是画面靠右的竖图，精筛位置不在粗筛的 5 像素网格上。
  const portraitRgb = makeSyntheticRgbFrame(11, 1, 0, 12, 18);
  const portraitGray = makeGrayPattern(11, 1, 0, 60, 90);
  for (let y = 0; y < 18; y += 1) {
    portraitRgb.copy(frameOtherRgb, (y * 32 + 18) * 3, y * 36, (y + 1) * 36);
  }
  for (let y = 0; y < 90; y += 1) {
    portraitGray.copy(frameOtherGray, y * 160 + 92, y * 60, (y + 1) * 60);
  }

  const runProcessImpl = async (command, args) => {
    const target = args.at(-1);
    if (command === "ffprobe" && args.includes("stream=duration:format=duration")) {
      return JSON.stringify({ streams: [{ duration: "120.0" }] });
    }
    if (command === "ffprobe" && args.includes("stream=width,height")) {
      return target.endsWith("1.jpg") ? "840,472" : "534,800";
    }
    throw new Error(`Unexpected runProcess: ${command} ${args.join(" ")}`);
  };

  const spawnImpl = (command, args) => {
    if (command === "ffmpeg" && args.some((arg) => arg.includes("showinfo"))) {
      assert.ok(!args.includes("nokey"));
      assert.match(args[args.indexOf("-vf") + 1], /^fps=2,/u);
      return createFakeChild({
        stdoutBuffer: Buffer.concat([frameOtherRgb, frame1Rgb, frame1Rgb]),
        stderrLines: [
          "[Parsed_showinfo_2 @ 0] n:0 pts:0 pts_time:1.000",
          "[Parsed_showinfo_2 @ 0] n:1 pts:100 pts_time:45.000",
          "[Parsed_showinfo_2 @ 0] n:2 pts:200 pts_time:50.000",
        ],
      });
    }
    const iIdx = args.indexOf("-i");
    const input = iIdx >= 0 ? args[iIdx + 1] : "";
    const vfArg = args[args.indexOf("-vf") + 1] ?? "";
    const scaleMatch = vfArg.match(/scale=(\d+):(\d+)/u);
    const targetWidth = scaleMatch ? Number(scaleMatch[1]) : 32;
    const targetHeight = scaleMatch ? Number(scaleMatch[2]) : 18;
    const isGray = args.includes("gray");
    if (input.endsWith("1.jpg")) {
      return createFakeChild({
        stdoutBuffer: isGray
          ? makeGrayPattern(1, 1, 0, targetWidth, targetHeight)
          : makeSyntheticRgbFrame(1, 1, 0, targetWidth, targetHeight),
      });
    }
    if (input.endsWith("3.jpg")) {
      return createFakeChild({ stdoutBuffer: isGray
        ? makeGrayPattern(11, 1, 0, targetWidth, targetHeight)
        : makeSyntheticRgbFrame(11, 1, 0, targetWidth, targetHeight) });
    }
    if (input.endsWith("2.jpg")) {
      return createFakeChild({
        stdoutBuffer: isGray
          ? makeGrayPattern(5, 1, 0, targetWidth, targetHeight)
          : makeSyntheticRgbFrame(2, 1, 0, targetWidth, targetHeight),
      });
    }
    if (vfArg.includes("fps=10,scale=160:90")) {
      if (args[args.indexOf("-ss") + 1] === "0.000") {
        return createFakeChild({ stdoutBuffer: Buffer.concat([frame1Gray, frameOtherGray]) });
      }
      // 前一个镜头已达旧版提前退出条件，但 5 秒后才是真正的原图。
      if (args[args.indexOf("-ss") + 1] === "43.500") {
        const similar = Buffer.from(frame1Gray);
        frameOtherGray.copy(similar, 0, 0, 1200);
        return createFakeChild({ stdoutBuffer: similar });
      }
      return createFakeChild({ stdoutBuffer: Buffer.concat([Buffer.alloc(frame1Gray.length), frame1Gray]) });
    }
    return createFakeChild({ stdoutBuffer: frame1Gray });
  };

  try {
    await store.initialize();
    const service = createFanartTimelineService({
      loadConfig: async () => ({
        media: { roots: [{ id: "root-1", label: "M", path: mediaRoot, source: "local" }] },
      }),
      getStore: async () => store,
      getTools: async () => ({ ffmpeg: true, ffprobe: true }),
      runProcessImpl,
      spawnImpl,
    });

    const initial = await service.query({ rootId: "root-1", relativePath: "TestTitle/TEST-001.mp4" });
    assert.equal(initial.status, "idle");

    const started = await service.start({ rootId: "root-1", relativePath: "TestTitle/TEST-001.mp4" });
    assert.equal(started.status, "running");

    // 并发重入不重复启动。
    const duplicate = await service.start({ rootId: "root-1", relativePath: "TestTitle/TEST-001.mp4" });
    assert.equal(duplicate.job.jobId, started.job.jobId);

    let snapshot = started.job;
    for (let i = 0; i < 40 && snapshot.state !== "done"; i += 1) {
      await new Promise((r) => setTimeout(r, 20));
      snapshot = service.getJob(started.job.jobId);
    }
    assert.equal(snapshot.state, "done");
    assert.equal(snapshot.result.algorithmVersion, FANART_TIMELINE_ALGORITHM_VERSION);
    assert.equal(snapshot.result.summary.matchedCount, 2);
    assert.equal(snapshot.result.items[0].name, "1.jpg");
    assert.equal(snapshot.result.items[0].confidence, "exact");
    assert.equal(snapshot.result.items[0].timestampSeconds, 48.6);
    assert.equal(snapshot.result.items[1].status, "unmatched");
    assert.equal(snapshot.result.items[2].confidence, "exact");
    assert.equal(snapshot.result.items[2].timestampSeconds, 0.1);

    // 再次 query 命中 SQLite 缓存。
    const cached = await service.query({ rootId: "root-1", relativePath: "TestTitle/TEST-001.mp4" });
    assert.equal(cached.status, "cached");
    assert.equal(cached.cache.summary.matchedCount, 2);

    // 剧照内容变化后缓存自动失效回落 idle。
    await writeFile(path.join(fanartDir, "2.jpg"), "img2-updated-length");
    const invalidated = await service.query({ rootId: "root-1", relativePath: "TestTitle/TEST-001.mp4" });
    assert.equal(invalidated.status, "idle");
  } finally {
    store.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("fanartTimelineService 支持取消运行中的定位任务且状态置为 cancelled", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "lwp-fanart-cancel-"));
  const dataRoot = path.join(root, ".data");
  const mediaRoot = path.join(root, "media");
  const videoDir = path.join(mediaRoot, "V");
  const fanartDir = path.join(videoDir, "extrafanart");
  await mkdir(fanartDir, { recursive: true });
  await mkdir(path.join(dataRoot, "libraries"), { recursive: true });
  await mkdir(path.join(dataRoot, "photo-albums"), { recursive: true });
  await writeFile(path.join(videoDir, "V-1.mp4"), "video");
  await writeFile(path.join(fanartDir, "1.jpg"), "img1");

  const store = new LocalDataSqliteStore({
    dataRoot,
    librariesRoot: path.join(dataRoot, "libraries"),
    photoAlbumsRoot: path.join(dataRoot, "photo-albums"),
    indexPath: path.join(dataRoot, "index.json"),
    globalDataPath: path.join(dataRoot, "global.json"),
  });

  try {
    await store.initialize();
    const service = createFanartTimelineService({
      loadConfig: async () => ({
        media: { roots: [{ id: "root-1", label: "M", path: mediaRoot, source: "local" }] },
      }),
      getStore: async () => store,
      getTools: async () => ({ ffmpeg: true, ffprobe: true }),
      runProcessImpl: async (_cmd, args) => (
        args.includes("stream=duration:format=duration")
          ? JSON.stringify({ streams: [{ duration: "60.0" }] })
          : "840,472"
      ),
      spawnImpl: (_cmd, args) => (
        args.some((arg) => arg.includes("showinfo"))
          ? createFakeChild({ holdOpen: true })
          : createFakeChild({ stdoutBuffer: makeSyntheticRgbFrame(1) })
      ),
    });

    const started = await service.start({ rootId: "root-1", relativePath: "V/V-1.mp4" });
    await new Promise((r) => setTimeout(r, 40));
    const cancelled = service.cancelJob(started.job.jobId);
    assert.equal(cancelled.state, "cancelled");
    assert.equal(cancelled.error, null);
    await service.close();
  } finally {
    store.close();
    await rm(root, { recursive: true, force: true });
  }
});
