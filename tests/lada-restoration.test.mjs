import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import {
  assertLadaMediaRoot,
  createLadaArgs,
  createLadaCapabilitiesLoader,
  createLadaProgressParser,
  normalizeLadaOptions,
  parseLadaOptionTable,
  restoreVideoWithLada,
} from "../server/ladaRestoration.mjs";
import {
  readStoredLadaOptions,
  resolveLadaOptions,
  writeStoredLadaOptions,
} from "../src/ladaPreferences.ts";

const capabilities = {
  devices: [
    { value: "cpu", label: "CPU" },
    { value: "cuda:0", label: "NVIDIA GeForce RTX 5070" },
  ],
  encodingPresets: [
    { value: "h264-cpu-fast", label: "H.264 CPU" },
    { value: "hevc-nvidia-gpu-hq", label: "H.265 NVIDIA" },
  ],
  defaults: {
    device: "cuda:0",
    encodingPreset: "hevc-nvidia-gpu-hq",
    fp16: true,
    detectFaceMosaics: false,
    // 这些用例覆盖单路路径；并行路径由 lada-parallel-restoration.test.mjs 覆盖。
    laneCount: 1,
  },
};

test("restores valid LADA preferences and falls back from stale choices", () => {
  assert.deepEqual(resolveLadaOptions({
    device: "cpu",
    encodingPreset: "h264-cpu-fast",
    fp16: false,
    detectFaceMosaics: true,
  }, capabilities), {
    device: "cpu",
    encodingPreset: "h264-cpu-fast",
    fp16: false,
    detectFaceMosaics: true,
    laneCount: 1,
  });
  assert.deepEqual(resolveLadaOptions({
    device: "cuda:9",
    encodingPreset: "removed-preset",
    fp16: false,
    detectFaceMosaics: true,
    laneCount: 3,
  }, capabilities), {
    ...capabilities.defaults,
    fp16: false,
    detectFaceMosaics: true,
    laneCount: 3,
  });
  // 旧偏好没有并行路数、或存了越界值：分别落到默认与上限，不能让弹窗读到 NaN。
  assert.equal(resolveLadaOptions({ ...capabilities.defaults, laneCount: 9 }, capabilities).laneCount, 3);
  assert.equal(resolveLadaOptions({ ...capabilities.defaults, laneCount: "abc" }, capabilities).laneCount, 1);
});

test("reads and writes LADA preferences through storage", () => {
  const values = new Map();
  const storage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  };
  writeStoredLadaOptions(capabilities.defaults, storage);
  assert.deepEqual(readStoredLadaOptions(storage), capabilities.defaults);
});

test("parses localized LADA option tables without depending on headers", () => {
  const chinese = [
    "可用设备：",
    "  设备    描述",
    "  ------  -----------------------",
    "  cpu     CPU",
    "  cuda:0  NVIDIA GeForce RTX 5070",
  ].join("\n");
  const english = [
    "Available encoding presets:",
    "  Name                      Description",
    "  ------------------------  -------------------------",
    "  h264-cpu-fast             H.264 / AVC, Fast",
    "  hevc-nvidia-gpu-hq        H.265 / HEVC, High Quality",
  ].join("\n");

  assert.deepEqual(parseLadaOptionTable(chinese), capabilities.devices);
  assert.deepEqual(parseLadaOptionTable(english), [
    { value: "h264-cpu-fast", label: "H.264 / AVC, Fast" },
    { value: "hevc-nvidia-gpu-hq", label: "H.265 / HEVC, High Quality" },
  ]);
});

test("loads and caches LADA devices and encoding presets", async () => {
  const calls = [];
  const loadCapabilities = createLadaCapabilitiesLoader(async (command, args, options) => {
    calls.push({ command, args, options });
    if (args[0] === "--list-devices") {
      return "Device  Description\n------  -----------\ncpu     CPU\ncuda:0  NVIDIA GPU";
    }
    return "Name  Description\n----  -----------\nh264-cpu-fast  H.264 CPU\nhevc-nvidia-gpu-hq  H.265 GPU";
  });

  const first = await loadCapabilities();
  const second = await loadCapabilities();

  assert.equal(first, second);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls.map((call) => call.args), [["--list-devices"], ["--list-encoding-presets"]]);
  assert.equal(first.defaults.device, "cuda:0");
  assert.equal(first.defaults.encodingPreset, "hevc-nvidia-gpu-hq");
  assert.equal(calls.every((call) => call.command === "D:\\lada\\lada-cli.exe"), true);
  assert.equal(calls.every((call) => call.options.cwd === "D:\\lada"), true);
});

test("validates LADA choices and creates explicit CLI arguments", () => {
  const options = normalizeLadaOptions({
    device: "cuda:0",
    encodingPreset: "hevc-nvidia-gpu-hq",
    fp16: false,
    detectFaceMosaics: true,
  }, capabilities);
  const args = createLadaArgs("D:\\Media\\Movie.mkv", "D:\\Media\\.output.tmp.mp4", "D:\\Media\\.lada-temp", options);

  assert.deepEqual(args, [
    "--input", "D:\\Media\\Movie.mkv",
    "--output", "D:\\Media\\.output.tmp.mp4",
    "--temporary-directory", "D:\\Media\\.lada-temp",
    "--device", "cuda:0",
    "--no-fp16",
    "--encoding-preset", "hevc-nvidia-gpu-hq",
    "--detect-face-mosaics",
  ]);
  assert.throws(() => normalizeLadaOptions({ ...options, device: "cuda:9" }, capabilities), /设备/);
  assert.throws(() => normalizeLadaOptions({ ...options, encodingPreset: "bad; calc" }, capabilities), /编码预设/);
  assert.throws(() => normalizeLadaOptions({ ...options, fp16: "true" }, capabilities), /FP16/);
});

test("parses fragmented carriage-return progress and the audio stage", () => {
  const events = [];
  const parseProgress = createLadaProgressParser((event) => events.push(event));

  parseProgress(Buffer.from("Processing vid"));
  parseProgress(Buffer.from("eo:  42%|####\r正在处理视频: 100%|########\r"));
  parseProgress(Buffer.from("Processing audio\n"));

  assert.deepEqual(events, [
    { percent: 42, message: "正在修复影片 42%" },
    { percent: 99, message: "正在修复影片 99%" },
    { percent: 99, message: "正在合并音频..." },
  ]);
});

test("requires a server-accessible media root", () => {
  assert.throws(() => assertLadaMediaRoot(null), /未找到/);
  assert.throws(() => assertLadaMediaRoot({ source: "browser" }), /配置本机路径/);
  assert.doesNotThrow(() => assertLadaMediaRoot({ source: "browser", localPath: "D:/Media" }));
});

test("restores to an incremented file and removes all temporary content", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "web-player-lada-"));
  const sourcePath = path.join(directory, "Movie.mkv");
  await writeFile(sourcePath, "source");
  await writeFile(path.join(directory, "Movie.restored.mp4"), "existing");
  const progressEvents = [];
  const persisted = [];
  const sourceHighlights = [{ id: "h1", startTime: 12, endTime: 15, tag: "高能", updatedAt: 1 }];

  try {
    const result = await restoreVideoWithLada({
      runProcess: async (command, args, options) => {
        assert.equal(command, "D:\\lada\\lada-cli.exe");
        assert.equal(options.timeoutMs, 0);
        assert.equal(options.killTree, true);
        options.onStderr(Buffer.from("Processing video:  50%|####\r"));
        options.onStdout(Buffer.from("Processing audio\n"));
        const outputPath = args[args.indexOf("--output") + 1];
        await writeFile(outputPath, "restored-video");
        return "";
      },
      sourcePath,
      rootId: "movies",
      relativePath: "Classics/Movie.mkv",
      sourceHighlights,
      persistHighlights: (videoId, highlights) => persisted.push({ videoId, highlights }),
      options: capabilities.defaults,
      capabilities,
      now: () => 1234,
      onProgress: (event) => progressEvents.push(event),
    });

    assert.equal(result.fileName, "Movie.restored-2.mp4");
    assert.equal(result.relativePath, "Classics/Movie.restored-2.mp4");
    assert.equal(result.size, Buffer.byteLength("restored-video"));
    assert.match(persisted[0].videoId, /^movies\|Classics\/Movie\.restored-2\.mp4\|/);
    assert.deepEqual(persisted[0].highlights, sourceHighlights);
    assert.equal(await readFile(path.join(directory, result.fileName), "utf8"), "restored-video");
    assert.deepEqual((await readdir(directory)).sort(), ["Movie.mkv", "Movie.restored-2.mp4", "Movie.restored.mp4"]);
    assert.equal(progressEvents.some((event) => event.percent === 50), true);
    assert.equal(progressEvents.some((event) => event.message === "正在合并音频..."), true);
    assert.equal(progressEvents.at(-1).percent, 100);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("restores only high energy segments after concatenating them", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "web-player-lada-highlights-"));
  const sourcePath = path.join(directory, "Movie.mkv");
  const sourceHighlights = [
    { id: "h1", startTime: 10, endTime: 15, tag: "高能", updatedAt: 1 },
    { id: "h2", startTime: 30, endTime: 34, tag: "爆发", updatedAt: 2 },
  ];
  const persisted = [];
  const progressEvents = [];
  await writeFile(sourcePath, "source");

  try {
    const result = await restoreVideoWithLada({
      runProcess: async (command, args, processOptions) => {
        if (command === "ffprobe") return JSON.stringify({
          format: { duration: "60" },
          streams: [{ codec_type: "video" }, { codec_type: "audio" }],
        });
        if (command === "ffmpeg" && args.includes("-filter_complex")) {
          processOptions.onStdout(Buffer.from("out_time_us=4500000\n"));
          await writeFile(args.at(-1), "highlight-montage");
          return "";
        }
        if (command === "ffmpeg") throw new Error("encoder unavailable");
        assert.equal(command, "D:\\lada\\lada-cli.exe");
        assert.match(args[args.indexOf("--input") + 1], /highlights\.mp4$/);
        processOptions.onStderr(Buffer.from("Processing video:  50%|####\r"));
        await writeFile(args[args.indexOf("--output") + 1], "restored-highlights");
        return "";
      },
      sourcePath,
      rootId: "movies",
      relativePath: "Movie.mkv",
      sourceHighlights,
      highlightsOnly: true,
      highlightMontageMode: "precise",
      persistHighlights: (videoId, highlights) => persisted.push({ videoId, highlights }),
      options: capabilities.defaults,
      capabilities,
      onProgress: (event) => progressEvents.push(event),
    });

    assert.equal(result.fileName, "Movie.highlights.restored.mp4");
    assert.deepEqual(persisted[0].highlights.map(({ startTime, endTime }) => ({ startTime, endTime })), [
      { startTime: 0, endTime: 5 },
      { startTime: 5, endTime: 9 },
    ]);
    assert.equal(progressEvents.some((event) => event.percent === 5 && event.message === "正在拼接高能片段 50%"), true);
    assert.equal(progressEvents.some((event) => event.percent === 55 && event.message === "正在修复影片 50%"), true);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("uses lossless concatenation by default for high energy segments", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "web-player-lada-lossless-highlights-"));
  const sourcePath = path.join(directory, "Movie.mkv");
  await writeFile(sourcePath, "source");
  let concatScript = "";

  try {
    await restoreVideoWithLada({
      runProcess: async (command, args) => {
        if (command === "ffprobe") return JSON.stringify({
          format: { duration: "60" },
          streams: [{ codec_type: "video" }, { codec_type: "audio" }],
        });
        if (command === "ffmpeg") {
          assert.equal(args.includes("-c") && args.includes("copy"), true);
          assert.equal(args.includes("-filter_complex"), false);
          concatScript = await readFile(args[args.indexOf("-i") + 1], "utf8");
          await writeFile(args.at(-1), "lossless-montage");
          return "";
        }
        assert.match(args[args.indexOf("--input") + 1], /highlights\.mkv$/);
        await writeFile(args[args.indexOf("--output") + 1], "restored-highlights");
        return "";
      },
      sourcePath,
      rootId: "movies",
      relativePath: "Movie.mkv",
      sourceHighlights: [{ id: "h1", startTime: 10, endTime: 15, updatedAt: 1 }],
      highlightsOnly: true,
      options: capabilities.defaults,
      capabilities,
    });

    assert.match(concatScript, /inpoint 10\noutpoint 15/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("removes partial output and task directories after failure", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "web-player-lada-failure-"));
  const sourcePath = path.join(directory, "Movie.mp4");
  await writeFile(sourcePath, "source");

  try {
    await assert.rejects(() => restoreVideoWithLada({
      runProcess: async (command, args) => {
        await writeFile(args[args.indexOf("--output") + 1], "partial");
        throw new Error("LADA crashed");
      },
      sourcePath,
      relativePath: "Movie.mp4",
      options: capabilities.defaults,
      capabilities,
      now: () => 2345,
    }), /LADA crashed/);

    assert.deepEqual(await readdir(directory), ["Movie.mp4"]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("rejects an empty LADA output", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "web-player-lada-empty-"));
  const sourcePath = path.join(directory, "Movie.mp4");
  await writeFile(sourcePath, "source");

  try {
    await assert.rejects(() => restoreVideoWithLada({
      runProcess: async (command, args) => writeFile(args[args.indexOf("--output") + 1], ""),
      sourcePath,
      relativePath: "Movie.mp4",
      options: capabilities.defaults,
      capabilities,
      now: () => 3456,
    }), /输出文件为空/);
    assert.deepEqual(await readdir(directory), ["Movie.mp4"]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("reports when LADA exits without creating an output file", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "web-player-lada-missing-"));
  const sourcePath = path.join(directory, "Movie.mp4");
  await writeFile(sourcePath, "source");

  try {
    await assert.rejects(() => restoreVideoWithLada({
      runProcess: async () => "",
      sourcePath,
      relativePath: "Movie.mp4",
      options: capabilities.defaults,
      capabilities,
      now: () => 4567,
    }), /未生成输出文件/);
    assert.deepEqual(await readdir(directory), ["Movie.mp4"]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("uses distinct owned temporary directories for concurrent restorations", async () => {  const directory = await mkdtemp(path.join(tmpdir(), "web-player-lada-concurrent-"));
  const sourcePath = path.join(directory, "Movie.mp4");
  await writeFile(sourcePath, "source");
  const temporaryDirectories = [];
  let releaseBoth;
  const bothStarted = new Promise((resolve) => { releaseBoth = resolve; });

  try {
    const runProcess = async (command, args) => {
      temporaryDirectories.push(args[args.indexOf("--temporary-directory") + 1]);
      if (temporaryDirectories.length === 2) releaseBoth();
      await bothStarted;
      await writeFile(args[args.indexOf("--output") + 1], "restored");
      return "";
    };
    const results = await Promise.all([
      restoreVideoWithLada({ runProcess, sourcePath, relativePath: "Movie.mp4", options: capabilities.defaults, capabilities, now: () => 9999 }),
      restoreVideoWithLada({ runProcess, sourcePath, relativePath: "Movie.mp4", options: capabilities.defaults, capabilities, now: () => 9999 }),
    ]);

    assert.equal(new Set(temporaryDirectories).size, 2);
    assert.deepEqual(results.map((result) => result.fileName).sort(), ["Movie.restored-2.mp4", "Movie.restored.mp4"]);
    assert.deepEqual((await readdir(directory)).sort(), ["Movie.mp4", "Movie.restored-2.mp4", "Movie.restored.mp4"]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("splits on keyframes and runs two lada lanes in parallel", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "web-player-lada-parallel-"));
  const sourcePath = path.join(directory, "Movie.mp4");
  await writeFile(sourcePath, "source");
  const progressEvents = [];
  const ladaInputs = [];
  const temporaryDirectories = [];
  const cutSegments = [];

  try {
    const result = await restoreVideoWithLada({
      runProcess: async (command, args, processOptions) => {
        if (command === "nvidia-smi") return "12227, 1200\n";
        if (command === "ffprobe") {
          if (args.includes("-show_entries")) return "0.000000,K__\n600.000000,K__\n1200.000000,K__\n";
          return JSON.stringify({
            format: { duration: "2400" },
            streams: [{ codec_type: "video" }, { codec_type: "audio" }],
          });
        }
        if (command === "ffmpeg") {
          if (args.includes("concat")) {
            await writeFile(args.at(-1), await readFile(args[args.indexOf("-i") + 1], "utf8"));
            return "";
          }
          cutSegments.push({ start: args[args.indexOf("-ss") + 1], duration: args[args.indexOf("-t") + 1] });
          await mkdir(path.dirname(args.at(-1)), { recursive: true });
          await writeFile(args.at(-1), "cut");
          return "";
        }
        assert.equal(command, "D:\\lada\\lada-cli.exe");
        ladaInputs.push(args[args.indexOf("--input") + 1]);
        temporaryDirectories.push(args[args.indexOf("--temporary-directory") + 1]);
        processOptions.onStderr(Buffer.from("Processing video:  50%|####\r"));
        await writeFile(args[args.indexOf("--output") + 1], "restored");
        return "";
      },
      sourcePath,
      rootId: "movies",
      relativePath: "Classics/Movie.mp4",
      options: { ...capabilities.defaults, laneCount: 2 },
      capabilities,
      onProgress: (event) => progressEvents.push(event),
    });

    assert.equal(result.fileName, "Movie.restored.mp4");
    assert.equal(result.relativePath, "Classics/Movie.restored.mp4");
    // 两段都切在关键帧上（定位时间统一往后挪 0.05 秒，避免吸附到上一个关键帧），且首尾相接。
    assert.deepEqual(cutSegments, [
      { start: "0.0500", duration: "1200.0000" },
      { start: "1200.0500", duration: "1200.0000" },
    ]);
    assert.equal(ladaInputs.length, 2);
    assert.equal(new Set(ladaInputs).size, 2);
    // 每路必须有自己独立的临时目录，否则两个 lada 会互相踩缓存。
    assert.equal(new Set(temporaryDirectories).size, 2);
    assert.equal(progressEvents.some((event) => event.message === "正在并行修复影片 50%（2 路：50%/50%）"), true);
    assert.equal(progressEvents.at(-1).message, "已生成 Movie.restored.mp4（2 路并行）");
    // 拼接结果（这里是 concat 脚本内容）被硬链接成正式产物，任务目录整棵删掉。
    assert.match(await readFile(path.join(directory, "Movie.restored.mp4"), "utf8"), /lane-1\/output\.mp4/);
    assert.deepEqual((await readdir(directory)).sort(), ["Movie.mp4", "Movie.restored.mp4"]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("falls back to one lane when the video has too few keyframes", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "web-player-lada-single-lane-"));
  const sourcePath = path.join(directory, "Movie.mp4");
  await writeFile(sourcePath, "source");
  const progressEvents = [];
  let ladaCalls = 0;

  try {
    await restoreVideoWithLada({
      runProcess: async (command, args, processOptions) => {
        if (command === "nvidia-smi") return "12227, 1200\n";
        if (command === "ffprobe") {
          if (args.includes("-show_entries")) return "0.000000,K__\n";
          return JSON.stringify({ format: { duration: "2400" }, streams: [{ codec_type: "video" }] });
        }
        if (command === "ffmpeg") throw new Error("不该切段");
        assert.equal(command, "D:\\lada\\lada-cli.exe");
        ladaCalls += 1;
        processOptions.onStderr(Buffer.from("Processing video:  40%|####\r"));
        await writeFile(args[args.indexOf("--output") + 1], "restored");
        return "";
      },
      sourcePath,
      relativePath: "Movie.mp4",
      options: { ...capabilities.defaults, laneCount: 3 },
      capabilities,
      onProgress: (event) => progressEvents.push(event),
    });

    assert.equal(ladaCalls, 1);
    // 降级必须说清原因，不能一声不吭从 3 路变单路。
    assert.equal(progressEvents.some((event) => event.message === "并行切段不可用（关键帧太少，切不出两段），改用单路修复..."), true);
    assert.equal(progressEvents.some((event) => event.percent === 40), true);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("refuses to split videos whose timeline hides negative leading frames", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "web-player-lada-preroll-"));
  const sourcePath = path.join(directory, "Movie.mp4");
  await writeFile(sourcePath, "source");
  const progressEvents = [];
  let ladaCalls = 0;

  try {
    await restoreVideoWithLada({
      runProcess: async (command, args, processOptions) => {
        if (command === "nvidia-smi") return "12227, 1200\n";
        if (command === "ffprobe") {
          // 前导 5.94 秒为负：这种片子一旦按段 -c copy 切，编辑列表就丢，拼出来音画错约 5 秒。
          if (args.includes("-show_entries")) return "-5.939273,KD_\n0.000000,K__\n44.111000,K__\n90.190000,K__\n";
          return JSON.stringify({ format: { duration: "90.19" }, streams: [{ codec_type: "video" }] });
        }
        if (command === "ffmpeg") throw new Error("不该切段");
        assert.equal(command, "D:\\lada\\lada-cli.exe");
        ladaCalls += 1;
        processOptions.onStderr(Buffer.from("Processing video:  30%|####\r"));
        await writeFile(args[args.indexOf("--output") + 1], "restored");
        return "";
      },
      sourcePath,
      relativePath: "Movie.mp4",
      options: { ...capabilities.defaults, laneCount: 2 },
      capabilities,
      onProgress: (event) => progressEvents.push(event),
    });

    assert.equal(ladaCalls, 1);
    assert.equal(progressEvents.some((event) => event.message === "影片时间戳带 5.9 秒前导偏移，切段会破坏音画同步，改用单路修复..."), true);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
