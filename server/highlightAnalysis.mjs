import { readFile } from "node:fs/promises";

import { probeMediaFile } from "./mediaCompatibility.mjs";

// 分析器升级到 3：候选窗口从 4 个固定相对位置改为全片均匀取样。
// 版本号参与自动片段的 id，旧自动片段会在下一次识别时被新结果替换。
const ANALYZER_VERSION = 3;
const DEFAULT_HIGHLIGHT_LIMIT = 8;
const MAX_HIGHLIGHT_LIMIT = 12;
const LONG_VIDEO_SECONDS = 30 * 60;
// 单个候选窗口的探针只解码前 30 秒：ffmpeg 的 fps/scale 过滤器在解码之后，窗口越长解码越贵，
// 而画面/声音/静音统计用 30 秒已经足够代表这个窗口，真正播出的片段长度不受影响。
const MAX_PROBE_SECONDS = 30;
const CANCELLED_MESSAGE = "高能识别任务已取消。";

function clamp(value, minimum, maximum) {
  return Math.min(maximum, Math.max(minimum, value));
}

function parseTimestamp(value) {
  const match = String(value).trim().match(/^(?:(\d+):)?(\d{2}):(\d{2})[,.](\d{3})$/u);
  if (!match) return null;
  return Number(match[1] ?? 0) * 3600 + Number(match[2]) * 60 + Number(match[3]) + Number(match[4]) / 1000;
}

export function parseSubtitleCues(source) {
  const cues = [];
  for (const block of String(source ?? "").replace(/\r/g, "").split(/\n{2,}/u)) {
    const lines = block.split("\n").map((line) => line.trim()).filter(Boolean);
    const timingIndex = lines.findIndex((line) => line.includes("-->"));
    if (timingIndex < 0) continue;
    const [rawStart, rawEnd] = lines[timingIndex].split("-->").map((value) => value.trim().split(/\s+/u)[0]);
    const startTime = parseTimestamp(rawStart);
    const endTime = parseTimestamp(rawEnd);
    if (startTime === null || endTime === null || endTime <= startTime) continue;
    cues.push({ startTime, endTime, text: lines.slice(timingIndex + 1).join(" ").replace(/<[^>]+>/gu, "") });
  }
  return cues;
}

function subtitleScore(cues, startTime, endTime) {
  const visible = cues.filter((cue) => cue.endTime > startTime && cue.startTime < endTime);
  if (!visible.length) return { score: 0, cueCount: 0 };
  const text = visible.map((cue) => cue.text).join("");
  const density = clamp(visible.length / 15, 0, 1);
  const expressive = clamp((text.match(/[!?！？…]/gu)?.length ?? 0) / 6, 0, 1);
  const hookWords = text.match(/但是|原来|终于|竟然|为什么|不要|快走|危险|真相|秘密|喜欢|爱|死|杀|赢|输/gu)?.length ?? 0;
  return { score: density * 0.55 + expressive * 0.25 + clamp(hookWords / 4, 0, 1) * 0.2, cueCount: visible.length };
}

function parseSignalLog(log, durationSeconds) {
  const sceneScores = Array.from(String(log).matchAll(/lavfi\.scene_score=([\d.]+)/gu), (match) => Number(match[1])).filter(Number.isFinite);
  const meanVolume = Number(String(log).match(/mean_volume:\s*(-?[\d.]+) dB/u)?.[1]);
  const silenceStarts = Array.from(String(log).matchAll(/silence_start:\s*([\d.]+)/gu), (match) => Number(match[1]));
  const silenceEnds = Array.from(String(log).matchAll(/silence_end:\s*([\d.]+)/gu), (match) => Number(match[1]));
  let silenceSeconds = 0;
  for (let index = 0; index < Math.min(silenceStarts.length, silenceEnds.length); index += 1) {
    silenceSeconds += Math.max(0, silenceEnds[index] - silenceStarts[index]);
  }
  const sceneScore = sceneScores.length
    ? clamp(sceneScores.reduce((total, value) => total + value, 0) / sceneScores.length * 8, 0, 1)
    : 0;
  const audioScore = Number.isFinite(meanVolume) ? clamp((meanVolume + 42) / 28, 0, 1) : 0;
  const speechRatio = clamp(1 - silenceSeconds / Math.max(1, durationSeconds), 0, 1);
  // sceneSampleCount 用来区分"这个窗口画面确实平淡"和"这次探针根本没跑出数据"：
  // 前者是有效的低分，后者必须当成失败，否则整部影片会拿一堆零分窗口冒充"选出来的片段"。
  return { sceneScore, audioScore, speechRatio, sceneSampleCount: sceneScores.length };
}

export function createHighlightCandidates(duration, mode = "balanced") {
  if (!Number.isFinite(duration) || duration <= 0) return [];
  const segmentDuration = clamp(duration * 0.06, 30, Math.min(75, duration));
  const step = mode === "rich" ? Math.max(12, segmentDuration * 0.3) : mode === "precise" ? Math.max(20, segmentDuration * 0.65) : Math.max(15, segmentDuration * 0.45);
  const analysisStep = Math.max(step, duration / 160);
  const candidates = [];
  for (let startTime = 0; startTime < duration; startTime += analysisStep) {
    const endTime = Math.min(duration, startTime + segmentDuration);
    if (endTime - startTime >= 8) candidates.push({ startTime, endTime });
  }
  return candidates;
}

export function selectHighlightWindows(candidates, {
  duration,
  mode = "balanced",
  limit,
  minGap = 8,
} = {}) {
  const normalizedDuration = Number(duration) || 0;
  const durationLimit = clamp(Math.ceil(normalizedDuration / (12 * 60)), DEFAULT_HIGHLIGHT_LIMIT, MAX_HIGHLIGHT_LIMIT);
  const requestedLimit = Number.isFinite(Number(limit)) && Number(limit) > 0 ? Math.floor(Number(limit)) : durationLimit;
  const maxSegments = mode === "precise" ? Math.min(requestedLimit, 5) : mode === "rich" ? Math.max(requestedLimit, 12) : requestedLimit;
  const sorted = (Array.isArray(candidates) ? candidates : [])
    .filter((candidate) => Number.isFinite(candidate?.score) && Number.isFinite(candidate?.startTime) && Number.isFinite(candidate?.endTime) && candidate.endTime > candidate.startTime)
    .sort((left, right) => right.score - left.score);
  const selected = [];
  for (const candidate of sorted) {
    const candidateDuration = candidate.endTime - candidate.startTime;
    const isLongVideo = normalizedDuration >= LONG_VIDEO_SECONDS;
    const targetDuration = isLongVideo
      ? clamp(normalizedDuration * 0.03, mode === "precise" ? 90 : 120, mode === "rich" ? 300 : mode === "precise" ? 180 : 240)
      : candidateDuration;
    const expandedDuration = Math.max(candidateDuration, targetDuration);
    const startTime = clamp(candidate.startTime - (isLongVideo ? Math.max(3, (expandedDuration - candidateDuration) * 0.25) : 3), 0, Math.max(0, normalizedDuration - expandedDuration));
    const endTime = isLongVideo
      ? clamp(startTime + expandedDuration, startTime + 0.2, normalizedDuration || candidate.endTime)
      : clamp(candidate.endTime, startTime + 0.2, normalizedDuration || candidate.endTime);
    if (selected.some((item) => startTime < item.endTime + minGap && endTime > item.startTime - minGap)) continue;
    selected.push({ ...candidate, startTime, endTime });
    if (selected.length >= maxSegments) break;
  }
  return selected.sort((left, right) => left.startTime - right.startTime);
}

export function createHighlightAnalysisService({
  loadConfig,
  loadPlayerStore,
  loadLocalDataStore,
  resolveMediaPath,
  resolveVideoPath,
  runProcess,
  scanMediaRoots,
}) {
  const findSubtitleCues = async (config, scan, video) => {
    const videoBase = String(video.relativePath).replace(/\\/g, "/").replace(/\.[^.]+$/u, "").toLowerCase();
    const candidates = scan.subtitles.filter((subtitle) => {
      if (subtitle.mediaRootId !== video.mediaRootId) return false;
      const base = String(subtitle.relativePath).replace(/\\/g, "/").replace(/\.[^.]+$/u, "").toLowerCase();
      return base === videoBase || base === `${videoBase}-translated`;
    }).sort((left) => String(left.relativePath).toLowerCase().includes("-translated.") ? -1 : 1);
    const subtitle = candidates[0];
    if (!subtitle) return [];
    try {
      const subtitlePath = resolveMediaPath(config, subtitle.mediaRootId, subtitle.relativePath);
      return parseSubtitleCues(await readFile(subtitlePath, "utf8"));
    } catch {
      return [];
    }
  };

  const analyzeSignals = async (filePath, candidate, hasAudio, signal) => {
    let log = "";
    const windowSeconds = candidate.endTime - candidate.startTime;
    const probeSeconds = clamp(windowSeconds, 1, MAX_PROBE_SECONDS);
    const args = [
      "-hide_banner", "-nostats", "-ss", String(candidate.startTime), "-t", String(probeSeconds), "-i", filePath,
      "-map", "0:v:0", "-vf", "fps=2,scale=320:-2,select='gte(scene,0)',metadata=print",
    ];
    if (hasAudio) args.push("-map", "0:a:0?", "-af", "silencedetect=noise=-35dB:d=0.45,volumedetect");
    args.push("-f", "null", "-");
    try {
      await runProcess("ffmpeg", args, {
        signal,
        timeoutMs: 30000,
        stderrTailBytes: 2 * 1024 * 1024,
        onStderr(chunk) { log += chunk.toString("utf8"); },
      });
      const signals = parseSignalLog(log, probeSeconds);
      // 正常解码一定会打出 scene_score 样本；一个都没有说明 ffmpeg 缺失、超时或文件解不开。
      return signals.sceneSampleCount > 0
        ? { ...signals, probeOk: true }
        : { sceneScore: 0, audioScore: 0, speechRatio: 0, probeOk: false };
    } catch {
      // 暂停/取消会中断 ffmpeg：这不是"解码失败"，必须让上层按取消处理，不能记成失败项。
      if (signal?.aborted) throw new Error(CANCELLED_MESSAGE);
      return { sceneScore: 0, audioScore: 0, speechRatio: 0, probeOk: false };
    }
  };

  return {
    async analyzeHighlights({ videoId, mode = "balanced", limit, signal, onProgress } = {}) {
      const normalizedVideoId = typeof videoId === "string" ? videoId.trim() : "";
      if (!normalizedVideoId) throw new Error("缺少影片 ID。");
      if (signal?.aborted) throw new Error(CANCELLED_MESSAGE);
      onProgress?.({ percent: 1, message: "正在读取影片信息..." });
      const [config, scan, startupStore, deferredStore] = await Promise.all([
        loadConfig(),
        scanMediaRoots(),
        loadPlayerStore("startup"),
        loadPlayerStore("deferred"),
      ]);
      const store = { ...(startupStore ?? {}), ...(deferredStore ?? {}) };
      const video = scan.videos.find((item) => item.id === normalizedVideoId);
      if (!video) throw new Error("影片不存在或尚未完成媒体库扫描。");
      const root = scan.roots.find((item) => item.root.id === video.mediaRootId)?.root;
      if (root?.source === "browser" && !root.localPath) throw new Error("浏览器目录尚未授权服务端路径，无法分析高能片段。");
      const filePath = resolveVideoPath(config, video.mediaRootId, video.relativePath);
      const mediaInfo = await probeMediaFile(runProcess, filePath);
      if (signal?.aborted) throw new Error(CANCELLED_MESSAGE);
      const duration = Number(mediaInfo?.format?.duration);
      if (!Number.isFinite(duration) || duration <= 0) throw new Error("无法读取影片时长。");
      const hasAudio = mediaInfo?.streams?.some((stream) => stream.codec_type === "audio") ?? false;
      const cues = await findSubtitleCues(config, scan, video);
      const windows = createHighlightCandidates(duration, mode);
      const stride = Math.max(1, Math.ceil(windows.length / 60));
      const sampledWindows = windows.filter((_candidate, index) => index % stride === 0);
      const scored = [];
      let failedProbes = 0;
      onProgress?.({ percent: 5, message: `正在分析 ${sampledWindows.length} 个候选窗口...` });
      for (let index = 0; index < sampledWindows.length; index += 1) {
        if (signal?.aborted) throw new Error(CANCELLED_MESSAGE);
        const candidate = sampledWindows[index];
        const signals = await analyzeSignals(filePath, candidate, hasAudio, signal);
        // 探针没拿到画面数据的窗口不计分：否则全部失败时会得出"未达到高能阈值"，
        // 让用户以为这部片本来就没有高能片段，而真实原因是 ffmpeg 没能解码。
        if (!signals.probeOk) {
          failedProbes += 1;
          onProgress?.({ percent: 5 + ((index + 1) / Math.max(1, sampledWindows.length)) * 90, message: `正在分析候选窗口 ${index + 1}/${sampledWindows.length}` });
          continue;
        }
        const subtitles = subtitleScore(cues, candidate.startTime, candidate.endTime);
        const score = signals.sceneScore * 0.38 + signals.audioScore * 0.30 + signals.speechRatio * 0.10 + subtitles.score * 0.22;
        scored.push({ ...candidate, ...signals, score });
        onProgress?.({ percent: 5 + ((index + 1) / Math.max(1, sampledWindows.length)) * 90, message: `正在分析候选窗口 ${index + 1}/${sampledWindows.length}` });
      }
      if (!scored.length) {
        throw new Error(failedProbes
          ? `画面信号提取失败：${failedProbes}/${sampledWindows.length} 个候选窗口都没能解码，请确认 ffmpeg 可用且文件可正常播放。`
          : "没有可分析的候选窗口。");
      }
      const threshold = mode === "precise" ? 0.5 : mode === "rich" ? 0.26 : 0.36;
      const minimumThreshold = mode === "precise" ? 0.3 : mode === "rich" ? 0.14 : 0.18;
      const targetLimit = Number.isFinite(Number(limit)) && Number(limit) > 0
        ? Math.floor(Number(limit))
        : clamp(Math.ceil(duration / (12 * 60)), DEFAULT_HIGHLIGHT_LIMIT, MAX_HIGHLIGHT_LIMIT);
      const rankedScores = scored.map((candidate) => candidate.score).sort((left, right) => right - left);
      const adaptiveThreshold = Math.max(minimumThreshold, Math.min(threshold, rankedScores[targetLimit - 1] ?? threshold));
      const candidates = selectHighlightWindows(scored.filter((candidate) => candidate.score >= adaptiveThreshold), { duration, mode, limit });
      const existing = store?.videoHighlights?.[video.id] ?? [];
      const manual = existing.filter((highlight) => highlight.source !== "auto");
      const adjustedAuto = existing.filter((highlight) => highlight.source === "auto" && Number.isFinite(highlight.adjustedAt));
      const protectedHighlights = [...manual, ...adjustedAuto];
      const generated = candidates
        .filter((candidate) => !protectedHighlights.some((highlight) => candidate.startTime < highlight.endTime && candidate.endTime > highlight.startTime))
        .map((candidate, index) => ({
          id: `auto-v${ANALYZER_VERSION}-${Math.round(candidate.startTime * 10)}-${index.toString(36)}`,
          startTime: candidate.startTime,
          endTime: candidate.endTime,
          source: "auto",
          confidence: Math.min(1, Math.max(0, candidate.score)),
          detectedStartTime: candidate.startTime,
          analyzerVersion: ANALYZER_VERSION,
          updatedAt: Date.now(),
        }));
      const nextHighlights = [...manual, ...adjustedAuto, ...generated]
        .sort((left, right) => left.startTime - right.startTime || left.endTime - right.endTime);
      const localDataStore = await loadLocalDataStore();
      localDataStore.replaceVideoHighlights("global", video.id, nextHighlights);
      onProgress?.({ percent: 99, message: `已识别 ${generated.length} 个高能片段，正在保存...` });
      return { videoId: video.id, duration, generated: generated.length, preserved: manual.length + adjustedAuto.length, highlights: nextHighlights };
    },
  };
}
