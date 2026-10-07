/**
 * 马赛克修复的「并行分片」：按关键帧把待修复影片切成 N 段，同时跑 N 个 lada-cli，
 * 再无损失拼接回一个整片。
 *
 * 为什么要这么做（在 RTX 5070 / 20 核 / 1080p 29.97fps 真实片源上实测）：
 * - 单条 lada 流水线（解码 → YOLO 检测 → 片段修复 → 混合 → 编码）GPU 只占 ~35%、
 *   NVENC ~6%、CPU ~2 核（共 20）、磁盘 97% 空闲 —— 瓶颈是进程内各阶段的串行等待，
 *   不是任何一块硬件跑满了。
 * - 同一段内容跑 2 路：每路 35 → 27 fps，总吞吐 35 → 54 fps（1.6×）；3 路约 65 fps（1.9×）。
 * 所以"多开几个进程"是这里唯一能成倍提速的手段，而机器还有大量余量。
 *
 * 切点必须落在**关键帧**上：`-ss <关键帧时间> -c copy` 否则 ffmpeg 会吸附到前一个关键帧，
 * 段与段之间会重叠或漏帧，拼接后的时长与原片对不上、音画跟着错位。
 *
 * 本模块只做编排与纯计算（切段参数、拼接脚本、进度加权、显存闸门），
 * lada 自身的调用细节仍由 `ladaRestoration.mjs` 提供（`restoreLane` 回调）。
 */
import { mkdir, stat, writeFile } from "node:fs/promises";
import path from "node:path";

/** 项目口径：并行上限 3 路（实测 3 路约 1.9×，再多会被显存和单卡编码器吃掉收益）。 */
export const ladaParallelLaneLimit = 3;
export const ladaDefaultLaneCount = 2;
/**
 * 每路 lada 的显存预算。
 *
 * 实测（RTX 5070 12GB）：60 秒片段单路约 3.7GB、2 路合计 7.4GB、3 路合计 7.6GB；
 * 2.5 小时长片单路峰值约 4.8GB。按 3.5GB/路 + 1GB 余量算，
 * 空闲 9GB 时给 2 路、空闲 12GB 时才给 3 路——闸门太紧会让浏览器占了 3GB 就永远退回单路。
 */
export const ladaVramPerLaneMb = 3584;
/** 合并与切段之间留给系统/浏览器的显存余量。 */
export const ladaVramReserveMb = 1024;
/** 段太短会让"每路都要重新加载模型"的开销盖过并行收益。 */
export const ladaMinSegmentSeconds = 30;

export function normalizeLadaLaneCount(value, { fallback = ladaDefaultLaneCount, limit = ladaParallelLaneLimit } = {}) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return fallback;
  const rounded = Math.floor(numeric);
  if (rounded < 1) return 1;
  return Math.min(rounded, limit);
}

/**
 * 解析 `ffprobe -v error -select_streams v:0 -show_entries packet=pts_time,flags -of csv=p=0`。
 *
 * 同时给出**前导偏移**（最早的视频包 PTS 为负的幅度）。这类文件的展示时间轴靠 mp4 编辑列表
 * 对齐：一旦再用 `-ss ... -c copy` 切段，编辑列表就丢了，视频会带上本来就该被隐藏的前导帧，
 * 而音轨不会跟着走 —— 实测这种片子切完再拼会出现约 5 秒音画错位。所以带前导偏移的影片
 * 一律退回单路（由 lada 自己整片读，不切段就不会错位），不能用"拼出来看着能播"糊过去。
 */
export function parseVideoPacketTimeline(output) {
  const keyframeSet = new Set();
  let earliestPts = Number.POSITIVE_INFINITY;
  for (const line of String(output ?? "").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const [timeText, ...flagParts] = trimmed.split(",");
    const time = Number(timeText);
    if (!Number.isFinite(time)) continue;
    if (time < earliestPts) earliestPts = time;
    // 没有 flags 列的输出（不同 ffprobe 版本）一律不认：宁可退回单路，也不要切错点位。
    const flags = flagParts.join(",").trim().toUpperCase();
    if (!flags.includes("K")) continue;
    if (time < 0) continue;
    keyframeSet.add(time);
  }
  return {
    keyframeTimes: [...keyframeSet].sort((left, right) => left - right),
    preRollSeconds: Number.isFinite(earliestPts) && earliestPts < 0 ? -earliestPts : 0,
  };
}

export function parseVideoKeyframeTimes(output) {
  return parseVideoPacketTimeline(output).keyframeTimes;
}

/**
 * 取整片的切段信息（关键帧时间表 + 前导偏移）。
 *
 * 只解复用不解码（`-show_entries packet=...`），6GB / 2.5 小时的片子约 1~2 分钟；
 * 输出行数随帧数增长，所以要放开 stdout 上限（默认 10MB 对长片不够）。
 * 读不到就返回 null，调用方退回单路。
 */
export async function loadVideoTimeline(runProcess, sourcePath, { signal, timeoutMs = 30 * 60 * 1000 } = {}) {
  try {
    const output = await runProcess("ffprobe", [
      "-v", "error",
      "-select_streams", "v:0",
      "-show_entries", "packet=pts_time,flags",
      "-of", "csv=p=0",
      sourcePath,
    ], {
      signal,
      timeoutMs,
      timeoutMessage: "读取视频关键帧超时。",
      abortMessage: "已取消马赛克修复。",
      maxStdoutBytes: 64 * 1024 * 1024,
    });
    const timeline = parseVideoPacketTimeline(output);
    return timeline.keyframeTimes.length ? timeline : null;
  } catch (error) {
    if (signal?.aborted) throw error;
    return null;
  }
}

/** 声明"前导偏移"的阈值：小于它的偏移按 0 处理（浮点噪声）。 */
export const ladaPreRollToleranceSeconds = 0.05;

function pickBalancedCut(keyframeTimes, target, previousCut, duration, minSegmentSeconds) {  let best = null;
  for (const time of keyframeTimes) {
    if (time <= previousCut + minSegmentSeconds) continue;
    if (time >= duration - minSegmentSeconds) continue;
    if (best === null || Math.abs(time - target) < Math.abs(best - target)) best = time;
  }
  return best;
}

/**
 * 把 [0, duration] 按关键帧切成尽量均匀的多段；切不满（关键帧太少/关键帧间隔过大）时返回空数组，
 * 由调用方退回单路修复。
 */
export function planLadaRestorationSegments({
  durationSeconds,
  keyframeTimes,
  laneCount,
  minSegmentSeconds = ladaMinSegmentSeconds,
} = {}) {
  const duration = Number(durationSeconds);
  const lanes = normalizeLadaLaneCount(laneCount);
  if (!Number.isFinite(duration) || duration <= 0 || lanes <= 1) return [];

  const usableLanes = Math.min(lanes, Math.max(1, Math.floor(duration / Math.max(1, minSegmentSeconds))));
  if (usableLanes <= 1) return [];

  const candidates = (Array.isArray(keyframeTimes) ? keyframeTimes : [])
    .map((time) => Number(time))
    .filter((time) => Number.isFinite(time) && time > 0 && time < duration)
    .sort((left, right) => left - right);
  if (!candidates.length) return [];

  const cuts = [0];
  for (let index = 1; index < usableLanes; index += 1) {
    const target = (duration * index) / usableLanes;
    const cut = pickBalancedCut(candidates, target, cuts.at(-1), duration, minSegmentSeconds);
    if (cut !== null) cuts.push(cut);
  }
  if (cuts.length < 2) return [];
  cuts.push(duration);

  const segments = [];
  for (let index = 0; index < cuts.length - 1; index += 1) {
    const startTime = cuts[index];
    const endTime = cuts[index + 1];
    if (!(endTime - startTime > 0)) continue;
    segments.push({
      index: segments.length,
      startTime: Number(startTime.toFixed(3)),
      endTime: Number(endTime.toFixed(3)),
      durationSeconds: Number((endTime - startTime).toFixed(3)),
    });
  }
  return segments.length > 1 ? segments : [];
}

/**
 * 切段时的定位超前量。
 *
 * ffmpeg 的 `-ss`（配合 `-c copy`）会吸附到**目标时间点之前**的那个关键帧。实测只要定位时间
 * 比真实关键帧早 0.4ms（关键帧 41.708375 被四舍五入写成 41.708），整段就会往前多带一个 GOP：
 * 两段拼起来比原片多 250 帧、时长多 8.4 秒。所以定位时间统一往后挪一点点（远小于任何 GOP），
 * 再用 `-noaccurate_seek` 让 ffmpeg 从找出来的关键帧原样开始复制，不丢那个 IDR。
 */
export const ladaSegmentSeekEpsilonSeconds = 0.05;

function formatSeconds(value) {
  return Number(value).toFixed(4);
}

/**
 * 切段：`-ss` 放在 `-i` 之前做输入定位，配合 `-c copy` 直接复制码流（秒级完成，不重编码）。
 * 音频一起切走，让每段产物自成一体（也便于部分结果单独可用）。
 */
export function createSegmentExtractionArgs(sourcePath, segment, outputPath, { hasAudio = true } = {}) {
  return [
    "-v", "error",
    "-y",
    "-ss", formatSeconds(Number(segment.startTime) + ladaSegmentSeekEpsilonSeconds),
    "-noaccurate_seek",
    "-i", sourcePath,
    "-t", formatSeconds(segment.durationSeconds),
    "-map", "0:v:0",
    ...(hasAudio ? ["-map", "0:a:0?"] : []),
    "-c", "copy",
    "-map_metadata", "-1",
    "-map_chapters", "-1",
    "-avoid_negative_ts", "make_zero",
    outputPath,
  ];
}

/** concat 解复用器脚本：列出各段修复结果，按顺序无损拼接。 */
export function createSegmentConcatScript(outputPaths) {
  const lines = ["ffconcat version 1.0"];
  for (const outputPath of outputPaths) {
    const escaped = String(outputPath).replaceAll("\\", "/").replaceAll("'", "'\\''");
    lines.push(`file '${escaped}'`);
  }
  lines.push("");
  return lines.join("\n");
}

/** 拼接：码流直接复制，避免二次损失；`+faststart` 让结果能边下边播。 */
export function createSegmentMergeArgs(concatPath, outputPath, { hasAudio = true } = {}) {
  return [
    "-v", "error",
    "-y",
    "-f", "concat",
    "-safe", "0",
    "-i", concatPath,
    "-map", "0:v:0",
    ...(hasAudio ? ["-map", "0:a:0?"] : []),
    "-c", "copy",
    "-map_metadata", "-1",
    "-map_chapters", "-1",
    "-movflags", "+faststart",
    outputPath,
  ];
}

/** 各路进度按段长加权成整片进度：短段跑完不该把整体进度推到大段前面。 */
export function mergeLaneProgress(segments, lanePercents) {
  const list = Array.isArray(segments) ? segments : [];
  const total = list.reduce((sum, segment) => sum + (Number(segment?.durationSeconds) || 0), 0);
  if (!list.length || !(total > 0)) return 0;
  let done = 0;
  list.forEach((segment, index) => {
    const percent = Math.max(0, Math.min(100, Number(lanePercents?.[index]) || 0));
    done += (Number(segment.durationSeconds) || 0) * percent;
  });
  return Math.max(0, Math.min(99, Math.round(done / total)));
}

/**
 * 显存闸门：并行路数按"空闲显存能装下几路"收敛。
 * 读不到显存（没有 nvidia-smi / 非 N 卡）时不拦，按请求值走——真要 OOM 会由 lada 报错，
 * 再由任务状态把原因说清楚。
 */
export function resolveLaneCountByVram({
  requested,
  freeVramMb,
  vramPerLaneMb = ladaVramPerLaneMb,
  reserveMb = ladaVramReserveMb,
} = {}) {
  const lanes = normalizeLadaLaneCount(requested);
  const free = Number(freeVramMb);
  if (!Number.isFinite(free) || free <= 0) return lanes;
  const usable = free - reserveMb;
  if (!(usable > 0)) return 1;
  return Math.max(1, Math.min(lanes, Math.floor(usable / vramPerLaneMb)));
}

export async function detectFreeVramMb(runProcess) {
  try {
    const output = await runProcess("nvidia-smi", [
      "--query-gpu=memory.total,memory.used",
      "--format=csv,noheader,nounits",
    ], { timeoutMs: 10000 });
    let best = 0;
    for (const line of String(output ?? "").split(/\r?\n/)) {
      const [totalText, usedText] = line.split(",");
      const total = Number(String(totalText ?? "").trim());
      const used = Number(String(usedText ?? "").trim());
      if (!Number.isFinite(total) || !Number.isFinite(used)) continue;
      best = Math.max(best, total - used);
    }
    return best > 0 ? best : null;
  } catch {
    return null;
  }
}

async function fileHasContent(filePath, statImpl) {
  try {
    const info = await statImpl(filePath);
    return info.isFile() && info.size > 0;
  } catch {
    return false;
  }
}

/**
 * 按段并行修复再拼接。
 *
 * 返回值：
 * - `{ laneCount: 1, segments: [], outputPath: null }`：切段不可用（关键帧不足/切段失败），
 *   调用方必须退回单路修复——这是"降级"不是"失败"。
 * - `{ laneCount: n, segments, outputPath }`：已合并好的整片，可直接进入提交流程。
 *
 * 任何一路失败都会中止其余路（否则会继续白烧几十分钟 GPU），并把是哪一路失败带出去。
 */
export async function restoreVideoInParallelLanes({
  runProcess,
  sourcePath,
  taskDirectory,
  mergedOutputPath = null,
  laneCount,
  durationSeconds,
  keyframeTimes,
  hasAudio = true,
  restoreLane,
  onLanesProgress,
  onPlanned,
  signal,
  minSegmentSeconds = ladaMinSegmentSeconds,
  ffmpegCommand = "ffmpeg",
  mkdirImpl = mkdir,
  statImpl = stat,
  writeFileImpl = writeFile,
  onFallback,
} = {}) {
  const segments = planLadaRestorationSegments({ durationSeconds, keyframeTimes, laneCount, minSegmentSeconds });
  if (segments.length < 2) {
    onFallback?.(new Error("关键帧太少，切不出两段"));
    return { laneCount: 1, segments: [], outputPath: null };
  }
  onPlanned?.({ laneCount: segments.length, segments });

  const extension = path.extname(sourcePath) || ".mp4";
  const lanes = segments.map((segment, index) => {
    const directory = path.join(taskDirectory, `lane-${index + 1}`);
    return {
      segment,
      directory,
      inputPath: path.join(directory, `segment${extension}`),
      temporaryDirectory: path.join(directory, "work"),
      outputPath: path.join(directory, "output.mp4"),
    };
  });
  const finalOutputPath = mergedOutputPath || path.join(taskDirectory, "output.mp4");
  const lanePercents = new Array(segments.length).fill(0);
  const reportProgress = () => {
    onLanesProgress?.({
      percent: mergeLaneProgress(segments, lanePercents),
      laneCount: segments.length,
      // 每一路各自的进度：并行任务只报一个总百分比，用户看不出"是不是有一路卡住了"。
      lanePercents: [...lanePercents],
    });
  };

  const controller = new AbortController();
  const abortFromParent = () => controller.abort();
  if (signal?.aborted) controller.abort();
  else signal?.addEventListener("abort", abortFromParent, { once: true });

  try {
    for (const lane of lanes) await mkdirImpl(lane.directory, { recursive: true });
    try {
      for (const lane of lanes) {
        await runProcess(ffmpegCommand, createSegmentExtractionArgs(sourcePath, lane.segment, lane.inputPath, { hasAudio }), {
          timeoutMs: 60 * 60 * 1000,
          timeoutMessage: "切分影片片段超时。",
          signal: controller.signal,
          abortMessage: "已取消马赛克修复。",
        });
      }
    } catch (error) {
      // 取消要原样抛出；切段本身失败（没有 ffmpeg / 码流异常）只降级成单路。
      if (signal?.aborted || controller.signal.aborted) throw error;
      onFallback?.(error);
      return { laneCount: 1, segments: [], outputPath: null };
    }
    for (const lane of lanes) {
      if (!await fileHasContent(lane.inputPath, statImpl)) {
        onFallback?.(new Error(`${path.basename(lane.inputPath)} 切分结果为空。`));
        return { laneCount: 1, segments: [], outputPath: null };
      }
    }

    reportProgress();
    await Promise.all(lanes.map(async (lane, index) => {
      try {
        await restoreLane({
          segment: lane.segment,
          inputPath: lane.inputPath,
          outputPath: lane.outputPath,
          temporaryDirectory: lane.temporaryDirectory,
          onProgress: (percent) => {
            lanePercents[index] = Math.max(0, Math.min(100, Number(percent) || 0));
            reportProgress();
          },
          signal: controller.signal,
        });
      } catch (error) {
        lanePercents[index] = 0;
        // 一路倒下就别让其余几路继续占着 GPU 跑几十分钟。
        controller.abort();
        const message = error instanceof Error ? error.message : "并行修复失败。";
        throw new Error(`第 ${index + 1}/${lanes.length} 路修复失败：${message}`, { cause: error });
      }
      lanePercents[index] = 100;
      reportProgress();
    }));

    for (const lane of lanes) {
      if (!await fileHasContent(lane.outputPath, statImpl)) throw new Error(`第 ${lane.segment.index + 1} 路未生成输出文件。`);
    }
    const concatPath = path.join(taskDirectory, "lanes.ffconcat");
    await writeFileImpl(concatPath, createSegmentConcatScript(lanes.map((lane) => lane.outputPath)), "utf8");
    await runProcess(ffmpegCommand, createSegmentMergeArgs(concatPath, finalOutputPath, { hasAudio }), {
      timeoutMs: 2 * 60 * 60 * 1000,
      timeoutMessage: "拼接并行修复结果超时。",
      signal: controller.signal,
      abortMessage: "已取消马赛克修复。",
    });
    if (!await fileHasContent(finalOutputPath, statImpl)) throw new Error("拼接并行修复结果失败。");
    return { laneCount: segments.length, segments, outputPath: finalOutputPath };
  } finally {
    signal?.removeEventListener("abort", abortFromParent);
  }
}
