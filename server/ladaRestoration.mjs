import { access, link, mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";

import { createGlobalVideoId } from "./mediaRoots.mjs";
import { probeMediaFile } from "./mediaCompatibility.mjs";
import { createLadaTemporaryDirectoryPrefix, removeMediaTaskDirectory } from "./mediaTaskArtifacts.mjs";
import {
  detectFreeVramMb,
  ladaDefaultLaneCount,
  ladaPreRollToleranceSeconds,
  loadVideoTimeline,
  normalizeLadaLaneCount,
  resolveLaneCountByVram,
  restoreVideoInParallelLanes,
} from "./ladaParallelRestoration.mjs";
import {
  createHighlightMontageArgs,
  createLosslessHighlightMontageArgs,
  createLosslessHighlightMontageScript,
  mapHighlightsToMontage,
  normalizeMontageSegments,
  parseProgressChunk,
  selectHighlightMontageVideoEncoder,
} from "./highlightMontage.mjs";

export const ladaExecutablePath = "D:\\lada\\lada-cli.exe";
export const ladaWorkingDirectory = "D:\\lada";

export function assertLadaMediaRoot(root) {
  if (!root) throw new Error("未找到影片所属媒体库。");
  if (root.source === "browser" && !root.localPath) {
    throw new Error("浏览器添加的媒体库需要先配置本机路径，才能使用马赛克修复。");
  }
}

export async function detectLadaExecutable() {
  try {
    await access(ladaExecutablePath);
    return true;
  } catch {
    return false;
  }
}

export function parseLadaOptionTable(output) {
  const lines = String(output || "").replaceAll("\r", "").split("\n");
  const separatorIndex = lines.findIndex((line) => /^\s*-+(?:\s{2,}-+)+\s*$/.test(line));
  if (separatorIndex < 0) return [];
  return lines.slice(separatorIndex + 1).map((line) => line.trim()).filter(Boolean).map((line) => {
    const [value, ...descriptionParts] = line.split(/\s{2,}/);
    return { value, label: descriptionParts.join(" ").trim() || value };
  }).filter((item) => item.value);
}

function chooseDefault(items, preferred) {
  return items.some((item) => item.value === preferred) ? preferred : items[0]?.value ?? "";
}

export function createLadaCapabilitiesLoader(runProcess, {
  executablePath = ladaExecutablePath,
  workingDirectory = ladaWorkingDirectory,
} = {}) {
  let capabilitiesPromise = null;
  return () => {
    capabilitiesPromise ??= Promise.all([
      runProcess(executablePath, ["--list-devices"], { cwd: workingDirectory, timeoutMs: 30000 }),
      runProcess(executablePath, ["--list-encoding-presets"], { cwd: workingDirectory, timeoutMs: 30000 }),
    ]).then(([deviceOutput, presetOutput]) => {
      const devices = parseLadaOptionTable(deviceOutput);
      const encodingPresets = parseLadaOptionTable(presetOutput);
      if (!devices.length) throw new Error("LADA 未返回可用设备。");
      if (!encodingPresets.length) throw new Error("LADA 未返回可用编码预设。");
      return {
        devices,
        encodingPresets,
        defaults: {
          device: chooseDefault(devices, "cuda:0"),
          encodingPreset: chooseDefault(encodingPresets, "hevc-nvidia-gpu-hq"),
          fp16: true,
          detectFaceMosaics: false,
          laneCount: ladaDefaultLaneCount,
        },
      };
    }).catch((error) => {
      capabilitiesPromise = null;
      throw error;
    });
    return capabilitiesPromise;
  };
}

export function normalizeLadaOptions(source, capabilities) {
  const device = typeof source?.device === "string" ? source.device : "";
  const encodingPreset = typeof source?.encodingPreset === "string" ? source.encodingPreset : "";
  if (!capabilities?.devices?.some((item) => item.value === device)) {
    throw new Error("请选择有效的 LADA 处理设备。");
  }
  if (!capabilities?.encodingPresets?.some((item) => item.value === encodingPreset)) {
    throw new Error("请选择有效的 LADA 编码预设。");
  }
  if (typeof source?.fp16 !== "boolean") throw new Error("FP16 参数无效。");
  if (typeof source?.detectFaceMosaics !== "boolean") throw new Error("人脸马赛克检测参数无效。");
  return {
    device,
    encodingPreset,
    fp16: source.fp16,
    detectFaceMosaics: source.detectFaceMosaics,
    // 老版本存在浏览器里的偏好没有这个字段：缺失按默认路数走，给了非法值就收敛到 1~3。
    laneCount: normalizeLadaLaneCount(source?.laneCount ?? ladaDefaultLaneCount),
  };
}

export function createLadaArgs(sourcePath, outputPath, temporaryDirectory, options) {
  return [
    "--input", sourcePath,
    "--output", outputPath,
    "--temporary-directory", temporaryDirectory,
    "--device", options.device,
    options.fp16 ? "--fp16" : "--no-fp16",
    "--encoding-preset", options.encodingPreset,
    options.detectFaceMosaics ? "--detect-face-mosaics" : "--no-detect-face-mosaics",
  ];
}

export function createLadaProgressParser(onProgress) {
  let buffer = "";
  let lastPercent = 0;
  let audioReported = false;
  const processLine = (line) => {
    const percentMatch = /(\d{1,3})%\|/.exec(line);
    if (percentMatch) {
      const percent = Math.max(lastPercent, Math.min(99, Number(percentMatch[1])));
      if (percent > lastPercent) {
        lastPercent = percent;
        onProgress?.({ percent, message: `正在修复影片 ${percent}%` });
      }
    }
    if (!audioReported && /processing audio|处理音频|合并音频/i.test(line)) {
      audioReported = true;
      lastPercent = Math.max(lastPercent, 99);
      onProgress?.({ percent: lastPercent, message: "正在合并音频..." });
    }
  };

  return (chunk) => {
    buffer += chunk.toString("utf8");
    const lines = buffer.split(/[\r\n]+/);
    buffer = lines.pop() ?? "";
    for (const line of lines) processLine(line);
    if (buffer.length > 8192) buffer = buffer.slice(-8192);
  };
}

function outputFileName(sourcePath, sequence, highlightsOnly = false) {
  const stem = path.parse(sourcePath).name;
  const suffix = highlightsOnly ? ".highlights.restored" : ".restored";
  return sequence === 1 ? `${stem}${suffix}.mp4` : `${stem}${suffix}-${sequence}.mp4`;
}

async function commitTemporaryOutput(temporaryPath, sourcePath, highlightsOnly) {
  for (let sequence = 1; ; sequence += 1) {
    const fileName = outputFileName(sourcePath, sequence, highlightsOnly);
    const outputPath = path.join(path.dirname(sourcePath), fileName);
    try {
      await link(temporaryPath, outputPath);
      return { fileName, outputPath };
    } catch (error) {
      if (error?.code === "EEXIST") continue;
      throw error;
    }
  }
}

function createOutputRelativePath(sourceRelativePath, fileName) {
  const normalized = String(sourceRelativePath || "").replaceAll("\\", "/");
  const directory = path.posix.dirname(normalized);
  return directory === "." ? fileName : path.posix.join(directory, fileName);
}

/**
 * 并行路数：请求 2/3 路时先看空闲显存能装几路，装不下就自动收敛（并在进度里说清楚），
 * 读不到显存信息就按请求值走——真要 OOM 由 lada 自己报错，由任务状态把原因带出去。
 */
async function resolveUsableLaneCount(runProcess, requested, { signal, onProgress } = {}) {
  const lanes = normalizeLadaLaneCount(requested);
  if (lanes <= 1) return 1;
  const freeVramMb = await detectFreeVramMb(runProcess);
  const usable = resolveLaneCountByVram({ requested: lanes, freeVramMb });
  if (usable < lanes) {
    onProgress?.({
      percent: 0,
      message: usable > 1
        ? `显存不足以同时跑 ${lanes} 路，已降为 ${usable} 路并行修复...`
        : "显存不足以并行修复，改用单路...",
    });
  }
  return usable;
}

/** 并行修复的主体：切段 → 每路一个 lada 进程 → 无损拼接。失败/切段不可用都返回 null 让调用方退回单路。 */
async function tryRestoreWithLanes({
  runProcess,
  restorationSourcePath,
  taskDirectory,
  temporaryOutputPath,
  laneCount,
  normalizedOptions,
  reportRestorationProgress,
  signal,
  onProgress,
}) {
  if (laneCount <= 1) return null;
  onProgress?.({ percent: 0, message: `正在读取关键帧，准备 ${laneCount} 路并行修复...` });
  const probe = await probeMediaFile(runProcess, restorationSourcePath, { signal }).catch((error) => {
    if (signal?.aborted) throw error;
    return null;
  });
  const durationSeconds = Number(probe?.format?.duration);
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) return null;
  const streams = Array.isArray(probe?.streams) ? probe.streams : [];
  const hasAudio = streams.some((stream) => stream?.codec_type === "audio");

  const timeline = await loadVideoTimeline(runProcess, restorationSourcePath, { signal });
  if (!timeline) {
    onProgress?.({ percent: 0, message: "读不到关键帧时间表，改用单路修复..." });
    return null;
  }
  if (timeline.preRollSeconds > ladaPreRollToleranceSeconds) {
    // 切段会丢 mp4 编辑列表 → 拼出来音画错位约等于前导长度；宁可慢一点也不能给错片。
    onProgress?.({
      percent: 0,
      message: `影片时间戳带 ${timeline.preRollSeconds.toFixed(1)} 秒前导偏移，切段会破坏音画同步，改用单路修复...`,
    });
    return null;
  }

  onProgress?.({ percent: 0, message: `正在把影片切成 ${laneCount} 段并同时修复...` });
  const laneResult = await restoreVideoInParallelLanes({
    runProcess,
    sourcePath: restorationSourcePath,
    taskDirectory,
    mergedOutputPath: temporaryOutputPath,
    laneCount,
    durationSeconds,
    keyframeTimes: timeline.keyframeTimes,
    hasAudio,
    signal,
    onPlanned: ({ laneCount: plannedLanes }) => {
      // 实际切出来的段数可能与请求路数不同（关键帧分布不均），按真实的段数报话。
      onProgress?.({ percent: 0, message: `正在把影片切成 ${plannedLanes} 段并同时修复...` });
    },
    onLanesProgress: ({ percent, laneCount: activeLanes, lanePercents }) => {
      const laneDetail = Array.isArray(lanePercents) && lanePercents.length > 1
        ? `（${activeLanes} 路：${lanePercents.map((value) => `${Math.round(value)}%`).join("/")}）`
        : "";
      reportRestorationProgress?.({ percent, message: `正在并行修复影片 ${percent}%${laneDetail}` });
    },
    onFallback: (error) => {
      onProgress?.({
        percent: 0,
        message: `并行切段不可用（${error instanceof Error ? error.message : "原因未知"}），改用单路修复...`,
      });
    },
    restoreLane: async ({ inputPath, outputPath, temporaryDirectory, onProgress: onLaneProgress, signal: laneSignal }) => {
      const parseLaneProgress = createLadaProgressParser((event) => onLaneProgress?.(event.percent));
      await runProcess(
        ladaExecutablePath,
        createLadaArgs(inputPath, outputPath, temporaryDirectory, normalizedOptions),
        {
          cwd: ladaWorkingDirectory,
          timeoutMs: 0,
          signal: laneSignal,
          abortMessage: "已取消马赛克修复。",
          killTree: true,
          stderrTailBytes: 64 * 1024,
          includeStdoutOnError: true,
          onStdout: parseLaneProgress,
          onStderr: parseLaneProgress,
        },
      );
    },
  });
  return laneResult.outputPath ? { outputPath: laneResult.outputPath, laneCount: laneResult.laneCount } : null;
}

export async function restoreVideoWithLada({
  runProcess,
  sourcePath,
  rootId,
  relativePath,
  sourceVideoId = null,
  relationGroupId = null,
  sourceHighlights = [],
  highlightsOnly = false,
  highlightMontageMode = "lossless",
  options,
  capabilities,
  signal,
  onProgress,
  persistHighlights,
}) {
  await access(sourcePath);
  const normalizedOptions = normalizeLadaOptions(options, capabilities);
  let taskDirectory = null;
  let temporaryDirectory = null;
  let temporaryOutputPath = null;
  let restorationSourcePath = sourcePath;
  let outputHighlights = sourceHighlights;
  let committedPath = null;
  let failure = null;
  let result = null;
  onProgress?.({ percent: 0, message: "正在准备马赛克修复..." });

  try {
    taskDirectory = await mkdtemp(createLadaTemporaryDirectoryPrefix(sourcePath));
    temporaryDirectory = path.join(taskDirectory, "work");
    temporaryOutputPath = path.join(taskDirectory, "output.mp4");
    await mkdir(temporaryDirectory, { recursive: true });
    if (highlightsOnly) {
      if (!Array.isArray(sourceHighlights) || !sourceHighlights.length) throw new Error("请至少标记一个高能片段。");
      const rawProbe = await probeMediaFile(runProcess, sourcePath);
      const durationSeconds = Number(rawProbe?.format?.duration);
      const streams = Array.isArray(rawProbe?.streams) ? rawProbe.streams : [];
      if (!streams.some((stream) => stream?.codec_type === "video")) throw new Error("原片没有可用的视频流。");
      const segments = normalizeMontageSegments(sourceHighlights, durationSeconds);
      const montageDuration = segments.reduce((total, segment) => total + segment.endTime - segment.startTime, 0);
      outputHighlights = mapHighlightsToMontage(sourceHighlights, segments);
      const useLosslessMontage = highlightMontageMode !== "precise";
      restorationSourcePath = path.join(taskDirectory, `highlights${useLosslessMontage ? path.extname(sourcePath) || ".mkv" : ".mp4"}`);
      onProgress?.({ percent: 0, message: "正在拼接高能片段..." });
      const hasAudio = streams.some((stream) => stream?.codec_type === "audio");
      let montageArgs;
      if (useLosslessMontage) {
        const concatPath = path.join(taskDirectory, "highlights.ffconcat");
        await writeFile(concatPath, createLosslessHighlightMontageScript(sourcePath, segments), "utf8");
        montageArgs = createLosslessHighlightMontageArgs(concatPath, restorationSourcePath, { hasAudio });
      } else {
        montageArgs = createHighlightMontageArgs(sourcePath, restorationSourcePath, segments, {
          hasAudio,
          videoEncoder: await selectHighlightMontageVideoEncoder(runProcess, { signal }),
        });
      }
      const montageProgressState = { buffer: "", lastPercent: 0 };
      await runProcess("ffmpeg", montageArgs, {
        timeoutMs: 2 * 60 * 60 * 1000,
        timeoutMessage: "拼接高能片段超时。",
        signal,
        abortMessage: "已取消马赛克修复。",
        onStdout: (chunk) => parseProgressChunk(chunk, montageProgressState, montageDuration, (event) => {
          onProgress?.({
            percent: Math.max(1, Math.round(event.percent / 10)),
            message: `正在拼接高能片段 ${event.percent}%`,
          });
        }),
      });
      const montageStat = await stat(restorationSourcePath);
      if (!montageStat.isFile() || montageStat.size <= 0) throw new Error("拼接高能片段失败。");
    }
    const reportRestorationProgress = highlightsOnly
      ? (event) => onProgress?.({ ...event, percent: Math.min(99, 10 + Math.round(event.percent * 0.9)) })
      : onProgress;

    // 先试并行：切段/关键帧/显存任一条件不满足都会返回 null，退回下面这条单路路径。
    const laneCount = await resolveUsableLaneCount(runProcess, normalizedOptions.laneCount, { signal, onProgress });
    const laneResult = await tryRestoreWithLanes({
      runProcess,
      restorationSourcePath,
      taskDirectory,
      temporaryOutputPath,
      laneCount,
      normalizedOptions,
      reportRestorationProgress,
      signal,
      onProgress,
    });
    let restorationOutputPath = null;
    let usedLaneCount = 1;
    if (laneResult) {
      restorationOutputPath = laneResult.outputPath;
      usedLaneCount = laneResult.laneCount;
    }
    if (!restorationOutputPath) {
      const parseStdoutProgress = createLadaProgressParser(reportRestorationProgress);
      const parseStderrProgress = createLadaProgressParser(reportRestorationProgress);
      await runProcess(
        ladaExecutablePath,
        createLadaArgs(restorationSourcePath, temporaryOutputPath, temporaryDirectory, normalizedOptions),
        {
          cwd: ladaWorkingDirectory,
          timeoutMs: 0,
          signal,
          abortMessage: "已取消马赛克修复。",
          killTree: true,
          stderrTailBytes: 64 * 1024,
          includeStdoutOnError: true,
          onStdout: parseStdoutProgress,
          onStderr: parseStderrProgress,
        },
      );
      restorationOutputPath = temporaryOutputPath;
    }

    let temporaryStat;
    try {
      temporaryStat = await stat(restorationOutputPath);
    } catch (error) {
      if (error?.code === "ENOENT") throw new Error("LADA 未生成输出文件。");
      throw error;
    }
    if (!temporaryStat.isFile() || temporaryStat.size <= 0) throw new Error("LADA 输出文件为空。");

    const committed = await commitTemporaryOutput(restorationOutputPath, sourcePath, highlightsOnly);
    committedPath = committed.outputPath;
    await rm(restorationOutputPath, { force: true });
    const outputStat = await stat(committed.outputPath);
    const outputRelativePath = createOutputRelativePath(relativePath, committed.fileName);
    const lastModified = Math.round(outputStat.mtimeMs);
    const videoId = createGlobalVideoId(rootId, outputRelativePath, outputStat.size, lastModified);
    await persistHighlights?.(videoId, outputHighlights);
    // 说清这次用了几路：用户下次判断"要不要开并行"只能靠这句回执。
    const laneSuffix = usedLaneCount > 1 ? `（${usedLaneCount} 路并行）` : "";
    onProgress?.({ percent: 100, message: `已生成 ${committed.fileName}${laneSuffix}` });
    result = {
      fileName: committed.fileName,
      relativePath: outputRelativePath,
      size: outputStat.size,
      lastModified,
      videoId,
      sourceVideoId,
      relationGroupId,
      role: "restored",
    };
  } catch (error) {
    if (committedPath) await rm(committedPath, { force: true }).catch(() => undefined);
    failure = error;
  }

  // 清理任务目录必须重试：Windows 上刚被 kill 的子进程还会短暂占着它写过的文件，
  // 一次 EBUSY 就会把上 GB 的半成品永远留在媒体库目录里。
  const cleanup = taskDirectory
    ? await removeMediaTaskDirectory(taskDirectory)
    : { removed: true, message: "" };
  if (failure) {
    const message = failure instanceof Error ? failure.message : "马赛克修复失败。";
    throw cleanup.removed
      ? failure
      : new Error(`${message}；临时产物清理失败：${cleanup.message}（残留目录 ${taskDirectory}）`, { cause: failure });
  }
  if (!cleanup.removed && result) {
    // 修复本身成功了：产物已经生成，但残留目录删不掉必须说出来让用户能自己收拾。
    onProgress?.({ percent: 100, message: `已生成 ${result.fileName}；临时产物清理失败：${cleanup.message}（残留目录 ${taskDirectory}）` });
  }
  return result;
}
