import { readFile } from "node:fs/promises";
import path from "node:path";

import { fnv1aNumberOverCodePoints } from "../shared/hashUtils.mjs";
import { probeMediaFile } from "./mediaCompatibility.mjs";

const CACHE_VERSION = 1;
// 分析器升级到 3：候选窗口从 4 个固定相对位置改为全片均匀取样，并产出可轮换的片段池。
// 版本号参与 videoFingerprint，旧缓存会因此失效并重新分析，才能拿到片段池。
const ANALYZER_VERSION = 3;
// 并发 2：刷片深度分析是"没人等着也照跑"的长尾任务，3 路 ffmpeg 会跟播放和其他任务抢 CPU。
const ANALYSIS_CONCURRENCY = 2;
const ANALYSIS_RETRY_BACKOFF_MS = 60 * 60 * 1000;
// 让路（正在播放/已有其他 ffmpeg 任务）后的重试间隔：不能忙等轮询，也不该让升级停太久。
const ANALYSIS_YIELD_RETRY_MS = 20_000;
const ANALYSIS_INTERRUPTED_MESSAGE = "分析已暂停。";
const STORE_SNAPSHOT_TTL_MS = 30_000;
const DEFAULT_SEGMENT_SECONDS = 52;
const MIN_SEGMENT_SECONDS = 30;
const MAX_SEGMENT_SECONDS = 90;
const MAX_BEHAVIOR_WINDOWS = 2;
const DEFAULT_HIGHLIGHT_LIMIT = 8;
const MAX_HIGHLIGHT_LIMIT = 12;
const LONG_VIDEO_SECONDS = 30 * 60;
// 每部影片后台分析的候选窗口数按"片段池能装下多少段"推导（见 createAnalysisWindows），
// 上限 12、下限 8；超长影片不需要铺满上限，因为池内片段本来就要求相隔片长 1/6。
const ANALYSIS_WINDOW_MIN = 8;
const ANALYSIS_WINDOW_MAX = 12;
const ANALYSIS_WINDOW_HEADROOM = 1.8;
// 单个候选窗口的探针只解码前 30 秒：ffmpeg 的 fps/scale 过滤器在解码之后，窗口越长解码越贵，
// 而画面/声音/静音统计用 30 秒已经足够代表这个窗口，真正播出的片段长度不受影响。
const MAX_PROBE_SECONDS = 30;
// 片段池容量：池内片段互不重叠且至少相隔片长的 1/6，保证"换一段"看起来真的换了一段。
const SEGMENT_POOL_SIZE = 5;
const SEGMENT_POOL_SEPARATION_RATIO = 1 / 6;
// 曝光回避：最近 30 天内播过的窗口优先不再播（含本会话刚播过的），池内全都播过时改选最久没播的那一段。
const EXPOSURE_LOOKBACK_MS = 30 * 24 * 60 * 60 * 1000;
const EXPOSURE_MIN_TOLERANCE_SECONDS = 20;
// 后台全库升级的批大小：每次从待升级列表取这么多部补进队列。
const UPGRADE_BATCH_SIZE = 6;

function clamp(value, minimum, maximum) {
  return Math.min(maximum, Math.max(minimum, value));
}

function stableNumber(value) {
  // 本体在 shared/hashUtils.mjs，用的是"按码点遍历"那个变体（口径见该文件注释）。
  return fnv1aNumberOverCodePoints(value);
}

function videoFingerprint(video) {
  return `${video.id}|${video.size}|${video.lastModified}|${ANALYZER_VERSION}`;
}

function videoSeriesKey(video) {
  const normalized = String(video.relativePath ?? "").replace(/\\/g, "/");
  return normalized.includes("/") ? normalized.slice(0, normalized.lastIndexOf("/")) : video.name;
}

/** 同系列影片入口：与当前影片同目录的相邻影片（最近修改优先），供"看下一部/同系列"跳转。 */
function buildSeriesEntries(video, libraryVideos, limit = 4) {
  const key = videoSeriesKey(video);
  if (!key) return undefined;
  const siblings = libraryVideos
    .filter((candidate) => candidate.id !== video.id && videoSeriesKey(candidate) === key)
    .sort((left, right) => Number(right.lastModified || 0) - Number(left.lastModified || 0))
    .slice(0, limit);
  if (!siblings.length) return undefined;
  return siblings.map((candidate) => ({
    videoId: candidate.id,
    title: path.basename(candidate.name, path.extname(candidate.name)),
    relativePath: candidate.relativePath,
    mediaRootId: candidate.mediaRootId,
    playbackUrl: candidate.playability?.compatibleUrl || candidate.url,
    thumbnailUrl: candidate.thumbnailUrl || candidate.thumbUrl || candidate.posterUrl,
    duration: Number(candidate.duration) || 0,
  }));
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

/**
 * 全片均匀取样的分析窗口。
 *
 * 旧实现只在 [0.18, 0.38, 0.58, 0.78] 四个固定相对位置取样，于是所有影片的片段都落在同样四个位置，
 * 刷片时看起来"换汤不换药"。这里改为按片长均匀铺满整部影片，并为每个影片、每个槽位加各自的抖动，
 * 让不同影片的片段既不集中在少数位置，也不会在同样的绝对时间点对齐。
 */
export function createAnalysisWindows(duration, seed = "") {
  if (!Number.isFinite(duration) || duration <= 0) return [];
  const segmentDuration = clamp(duration * 0.08, MIN_SEGMENT_SECONDS, Math.min(MAX_SEGMENT_SECONDS, duration));
  const usableDuration = Math.max(0, duration - segmentDuration);
  // 池内片段彼此至少相隔片长 1/6，所以一部影片真正能装下的段数是有限的；候选窗口只需比它略多。
  // 这一步直接决定后台要解码多少素材：旧口径给 4 小时影片铺 12 个窗口纯属浪费。
  const poolCapacity = duration / Math.max(1, segmentDuration + duration * SEGMENT_POOL_SEPARATION_RATIO);
  const desiredCount = Math.round(poolCapacity * ANALYSIS_WINDOW_HEADROOM);
  // 窗口中心按片长均匀铺开，但不能密到互相重叠：spacing >= segmentDuration 时才算"各自独立的一段"。
  const fitCount = Math.max(1, Math.floor(duration / segmentDuration) - 1);
  const windowCount = clamp(desiredCount, ANALYSIS_WINDOW_MIN, Math.min(ANALYSIS_WINDOW_MAX, fitCount));
  const spacing = usableDuration / windowCount;
  // 抖动只在"窗口之间还有空隙"时启用，既打散不同影片的绝对时间点，也不会让窗口互相重叠。
  const slack = Math.max(0, spacing - segmentDuration) * 0.3;
  return Array.from({ length: windowCount }, (_unused, index) => {
    const offset = slack > 0 ? ((stableNumber(`${seed}#${index}`) % 1000) / 1000 - 0.5) * 2 * slack : 0;
    const startTime = clamp((index + 0.5) * spacing + offset, 0, usableDuration);
    return { startTime, endTime: Math.min(duration, startTime + segmentDuration) };
  });
}

/** 每个候选窗口各写一份推荐理由：片段池里被轮换到的可能是任意一段，理由必须跟着那一段走。 */
function describeWindow(candidate) {
  const reasons = [];
  if (candidate.behavior) reasons.push("你反复回看的段落");
  if (candidate.segmentHeat !== null && candidate.segmentHeat !== undefined && candidate.segmentHeat > 0.6) reasons.push("你标记过的精彩段落");
  if (candidate.sceneScore > 0.42) reasons.push("镜头变化活跃");
  if (candidate.audioScore > 0.45) reasons.push("声音张力较强");
  if (candidate.subtitles?.score > 0.4) reasons.push("对白密集且语义完整");
  if (!reasons.length) reasons.push("综合画面、声音与片段位置选出");
  return reasons;
}

/**
 * 从打分后的候选里选出片段池：按分数降序贪心，保证入选片段互不重叠且彼此至少相隔 minSeparationSeconds。
 * 返回按时间升序排列，便于展示与按轮次轮换。
 */
export function selectSegmentPool(candidates, { duration, size = SEGMENT_POOL_SIZE, minSeparationSeconds } = {}) {
  const normalizedDuration = Number(duration) || 0;
  const separation = Number.isFinite(minSeparationSeconds) && minSeparationSeconds > 0
    ? minSeparationSeconds
    : Math.max(0, normalizedDuration * SEGMENT_POOL_SEPARATION_RATIO);
  const sorted = (Array.isArray(candidates) ? candidates : [])
    .filter((candidate) => Number.isFinite(candidate?.score) && Number.isFinite(candidate?.startTime) && Number.isFinite(candidate?.endTime) && candidate.endTime > candidate.startTime)
    .sort((left, right) => right.score - left.score);
  const selected = [];
  for (const candidate of sorted) {
    if (selected.some((item) => candidate.startTime < item.endTime + separation && candidate.endTime > item.startTime - separation)) continue;
    selected.push(candidate);
    if (selected.length >= Math.max(1, Math.floor(size))) break;
  }
  return selected.sort((left, right) => left.startTime - right.startTime || left.endTime - right.endTime);
}

/** 归一化人工/自动高能片段为片段池条目，并去掉彼此过近的重复段（保持顺序，pool[0] 为当前主片段）。 */
export function buildHighlightPool(highlights, duration) {
  const normalizedDuration = Number(duration) || 0;
  const entries = (Array.isArray(highlights) ? highlights : [])
    .filter((highlight) => Number.isFinite(Number(highlight?.startTime)))
    .map((highlight) => {
      const window = normalizedDuration > 0
        ? normalizeManualSegment(highlight, normalizedDuration)
        : { startTime: Math.max(0, Number(highlight.startTime)), endTime: Math.max(Number(highlight.startTime), Number(highlight.endTime) || Number(highlight.startTime)) };
      const manual = highlight.source !== "auto";
      return {
        startTime: window.startTime,
        endTime: window.endTime,
        score: Number.isFinite(Number(highlight.confidence)) ? Number(highlight.confidence) : 1,
        source: manual ? "manual" : "signals",
        reasons: [highlight.tag
          ? `${manual ? "人工标记" : "自动识别"}：${highlight.tag}`
          : manual ? "人工标记的高能片段" : "全片画面、声音与字幕信号分析"],
      };
    })
    .filter((entry) => entry.endTime > entry.startTime);
  const separation = normalizedDuration > 0 ? normalizedDuration * SEGMENT_POOL_SEPARATION_RATIO : MIN_SEGMENT_SECONDS;
  const kept = [];
  for (const entry of entries) {
    if (kept.some((item) => entry.startTime < item.endTime + separation && entry.endTime > item.startTime - separation)) continue;
    kept.push(entry);
  }
  return kept.slice(0, MAX_HIGHLIGHT_LIMIT);
}

/** 该窗口是否命中某条刷片反馈事件（事件只记录起点，用片段时长的一半或 20 秒兜底做容差）。 */
function windowMatchesEvent(entry, event) {
  const eventTime = Number(event?.t);
  if (!Number.isFinite(eventTime)) return false;
  const tolerance = Math.max(EXPOSURE_MIN_TOLERANCE_SECONDS, (entry.endTime - entry.startTime) * 0.5);
  return Math.abs(eventTime - entry.startTime) < tolerance;
}

/** 该窗口最近一次被播出的时间；从未播出过返回 -Infinity。 */
function lastExposureAt(entry, exposedEvents) {
  let newest = -Infinity;
  for (const event of exposedEvents) {
    if (!windowMatchesEvent(entry, event)) continue;
    newest = Math.max(newest, Number(event.at) || 0);
  }
  return newest;
}

/**
 * 片段池轮换：会话内同一影片每出现一轮就换池中下一段（occurrence 递增保证相邻两轮必不相同），
 * 会话之间由 seed 决定起始偏移；再避开最近播过的窗口（含本会话刚播过的，它们的时间戳最新），
 * 池内全都播过时选最久没播的那一段，形成跨会话的轮转。
 */
export function choosePoolEntry(pool, { rotation = 0, occurrence = 0, exposedEvents = [], now = Date.now() } = {}) {
  const entries = (Array.isArray(pool) ? pool : []).filter((entry) => Number.isFinite(entry?.startTime) && Number.isFinite(entry?.endTime));
  if (!entries.length) return null;
  if (entries.length === 1) return entries[0];
  const start = ((Math.trunc(rotation) % entries.length) + entries.length) % entries.length;
  const order = Array.from({ length: entries.length }, (_unused, step) => entries[(start + Math.trunc(occurrence) + step) % entries.length]);
  let oldest = order[0];
  let oldestAt = lastExposureAt(order[0], exposedEvents);
  for (let index = 0; index < order.length; index += 1) {
    const exposedAt = lastExposureAt(order[index], exposedEvents);
    const isFresh = exposedAt < 0 || now - exposedAt >= EXPOSURE_LOOKBACK_MS;
    if (isFresh) return order[index];
    if (exposedAt < oldestAt) {
      oldest = order[index];
      oldestAt = exposedAt;
    }
  }
  return oldest;
}

/** 生成某个影片本次可用的片段池：优先用分析产出的池，旧缓存回退到高能片段，最后才是单片段。 */
function resolveFeedPool({ video, segment, store }) {
  if (Array.isArray(segment?.pool) && segment.pool.length) return segment.pool;
  const highlightPool = buildHighlightPool(store?.videoHighlights?.[video.id], Number(segment?.duration) || 0);
  if (highlightPool.length) return highlightPool;
  if (!segment) return [];
  return [{
    startTime: segment.startTime,
    endTime: segment.endTime,
    score: Number(segment.score) || 0,
    source: segment.source ?? "fallback",
    reasons: Array.isArray(segment.reasons) ? segment.reasons : [],
  }];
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

function createFallbackSegment(video, duration) {
  const segmentDuration = clamp(duration * 0.08, MIN_SEGMENT_SECONDS, Math.min(MAX_SEGMENT_SECONDS, duration));
  const usableDuration = Math.max(0, duration - segmentDuration);
  const position = 0.2 + (stableNumber(video.id) % 5700) / 10000;
  const startTime = clamp(usableDuration * position, 0, usableDuration);
  return {
    startTime,
    endTime: Math.min(duration, startTime + segmentDuration),
    score: 0.25,
    source: "fallback",
    reasons: ["正在分析这部影片，先播放一个代表性片段"],
  };
}

function normalizeManualSegment(highlight, duration) {
  const rawStart = clamp(Number(highlight.startTime) || 0, 0, duration);
  const rawEnd = clamp(Number(highlight.endTime) || rawStart, rawStart, duration);
  const rawDuration = rawEnd - rawStart;
  if (rawDuration >= MIN_SEGMENT_SECONDS && rawDuration <= MAX_SEGMENT_SECONDS) {
    return { startTime: rawStart, endTime: rawEnd };
  }
  const center = (rawStart + rawEnd) / 2;
  const targetDuration = clamp(rawDuration || DEFAULT_SEGMENT_SECONDS, MIN_SEGMENT_SECONDS, Math.min(MAX_SEGMENT_SECONDS, duration));
  const startTime = clamp(center - targetDuration / 2, 0, Math.max(0, duration - targetDuration));
  return { startTime, endTime: Math.min(duration, startTime + targetDuration) };
}

function feedbackScore(feedback) {
  return Math.min(1.2, (feedback?.completed ?? 0) * 0.25)
    + Math.min(0.8, (feedback?.replayed ?? 0) * 0.2)
    - Math.min(1.5, (feedback?.skipped ?? 0) * 0.18);
}

function hasValidSegment(segmentsByVideoId, video) {
  const cached = segmentsByVideoId?.[video.id];
  if (!cached) return false;
  return cached.fingerprint === videoFingerprint(video) && !cached.analysisPending && !cached.analysisFailedAt;
}

function rankVideos(videos, store, feedbackByVideoId, segmentsByVideoId) {
  const favorites = new Set(store?.favorites ?? []);
  return videos
    .filter((video) => !feedbackByVideoId[video.id]?.dismissed)
    .map((video) => {
      const progress = store?.items?.[video.id];
      const rating = Number(store?.videoRatings?.[video.id]) || 0;
      // 进度感知：完全没看过的新鲜内容提权，看一半的不打断追剧节奏，看完的短期降权。
      let progressScore = 0;
      if (progress?.completed) progressScore = -0.4;
      else if (!progress || !Number.isFinite(progress.currentTime) || (progress.currentTime ?? 0) <= 0) progressScore = 0.35;
      // 片段分析感知：已产出推荐片段的影片优先展示，未分析的兜底靠后，避免刷片流长时间停留在"从片头播放"。
      const analyzedScore = hasValidSegment(segmentsByVideoId, video) ? 0.3 : -0.35;
      const score = (favorites.has(video.id) ? 1.4 : 0)
        + rating * 0.12
        + progressScore
        + feedbackScore(feedbackByVideoId[video.id])
        + analyzedScore;
      return { video, score };
    })
    .sort((left, right) => right.score - left.score)
    .map((item) => item.video);
}

/**
 * 刷片筛选口径。服务端在分页前过滤，客户端切换筛选时从第 0 条重新取，
 * 否则只在当前 8 条里过滤会出现"筛选后一页只剩一两条"。
 */
export function matchesRecommendationFeedFilter(video, store, favoriteIds, filter) {
  if (filter === "favorites") return favoriteIds.has(video.id);
  if (filter === "untouched") {
    const progress = store?.items?.[video.id];
    const currentTime = Number(progress?.currentTime);
    return !progress?.completed && !(Number.isFinite(currentTime) && currentTime > 0);
  }
  if (filter === "partial") {
    const progress = store?.items?.[video.id];
    const currentTime = Number(progress?.currentTime);
    return !progress?.completed && Number.isFinite(currentTime) && currentTime > 0;
  }
  return true;
}

/**
 * 多路召回：从不同信号通道分别召回候选，再按权重交错融合（抖音式"多队列调度"）。
 * 各通道内部排序、互相允许重叠（融合时按 videoId 去重，先取到的通道生效）。
 */
const CHANNEL_WEIGHTS = { relevant: 4, hot: 2.5, fresh: 1.5, rewatch: 1 };

/** 高热度路：全库观看统计（累计播放秒数 / 播放次数 / 曝光次数）归一化排序。 */
function recallHot(videos, store) {
  const stats = store?.videoStats ?? {};
  return videos
    .map((video) => {
      const stat = stats[video.id];
      const playedSeconds = Number(stat?.totalPlayedSeconds) || 0;
      const playCount = Number(stat?.playCount) || 0;
      const emissionCount = Number(stat?.emissionCount) || 0;
      const score = clamp(playedSeconds / 7200, 0, 1) * 0.5
        + clamp(playCount / 10, 0, 1) * 0.3
        + clamp(emissionCount / 20, 0, 1) * 0.2;
      return { video, score };
    })
    .sort((left, right) => right.score - left.score)
    .map((item) => item.video);
}

/** 新片路：最近入库且完全没看过的影片，越新权重越高。 */
function recallFresh(videos, store, now) {
  const FRESH_DAYS = 30;
  return videos
    .map((video) => {
      const progress = store?.items?.[video.id];
      const untouched = !progress || !Number.isFinite(progress.currentTime) || (progress.currentTime ?? 0) <= 0;
      if (!untouched) return null;
      const ageDays = Math.max(0, (now - (Number(video.lastModified) || 0)) / 86400000);
      const score = ageDays < FRESH_DAYS ? 1 - ageDays / FRESH_DAYS : 0;
      return score > 0 ? { video, score } : null;
    })
    .filter(Boolean)
    .sort((left, right) => right.score - left.score)
    .map((item) => item.video);
}

/** 重温路：已看完且收藏或高评分的影片，冷却 7 天后重新进入候选。 */
function recallRewatch(videos, store, now) {
  const favorites = new Set(store?.favorites ?? []);
  const REWATCH_GAP_DAYS = 7;
  const REWATCH_WINDOW_DAYS = 90;
  return videos
    .map((video) => {
      const progress = store?.items?.[video.id];
      if (!progress?.completed) return null;
      const finishedAt = Number(progress.updatedAt) || 0;
      const gapDays = (now - finishedAt) / 86400000;
      if (gapDays < REWATCH_GAP_DAYS || gapDays > REWATCH_WINDOW_DAYS) return null;
      const rating = Number(store?.videoRatings?.[video.id]) || 0;
      // 重温路只收用户明确喜欢过（收藏或高评分）的影片。
      if (!favorites.has(video.id) && rating < 4) return null;
      const score = (favorites.has(video.id) ? 0.8 : 0)
        + Math.min(1, rating / 5) * 0.4
        + clamp(gapDays / REWATCH_WINDOW_DAYS, 0, 1) * 0.2;
      return { video, score };
    })
    .filter(Boolean)
    .sort((left, right) => right.score - left.score)
    .map((item) => item.video);
}

/** 随机探索路：以会话 seed 做 Fisher-Yates 洗牌，保证"刷到什么都有可能"。 */
function recallExplore(videos, seed) {
  const result = [...videos];
  if (!seed || result.length < 2) return result;
  let state = stableNumber(seed) || 1;
  const random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
  for (let index = result.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(random() * (index + 1));
    [result[index], result[swapIndex]] = [result[swapIndex], result[index]];
  }
  return result;
}

/** 加权公平轮询：按通道权重比例交错各通道（每路内部保持排序），并去重。 */
function interleaveChannels(channels) {
  const active = Object.entries(channels)
    .map(([name, items]) => ({ name, weight: CHANNEL_WEIGHTS[name] ?? 1, items, index: 0 }))
    .filter((entry) => entry.items.length > 0);
  if (!active.length) return [];
  const totalWeight = active.reduce((sum, entry) => sum + entry.weight, 0);
  const result = [];
  const seen = new Set();
  const taken = new Map(active.map((entry) => [entry.name, 0]));
  let remaining = active.reduce((sum, entry) => sum + entry.items.length, 0);
  let guard = 0;
  while (remaining > 0 && guard < 500000) {
    guard += 1;
    let chosen = null;
    let bestDeficit = -Infinity;
    for (const entry of active) {
      if (entry.index >= entry.items.length) continue;
      const expected = (entry.weight / totalWeight) * (result.length + 1);
      const deficit = expected - taken.get(entry.name);
      if (deficit > bestDeficit) {
        bestDeficit = deficit;
        chosen = entry;
      }
    }
    if (!chosen) break;
    const item = chosen.items[chosen.index];
    chosen.index += 1;
    taken.set(chosen.name, taken.get(chosen.name) + 1);
    remaining -= 1;
    if (!seen.has(item.id)) {
      seen.add(item.id);
      result.push(item);
    }
  }
  return result;
}

/** 把探索路（seed 相关、不进快照）按固定间隔插入确定性通道的融合结果中。 */
function mergeExplore(base, explore, every = 10) {
  if (!explore.length) return [...base];
  const seen = new Set(base.map((video) => video.id));
  const uniqueExplore = explore.filter((video) => !seen.has(video.id));
  if (!uniqueExplore.length) return [...base];
  const result = [];
  let exploreIndex = 0;
  for (let index = 0; index < base.length; index += 1) {
    result.push(base[index]);
    if ((index + 1) % every === 0 && exploreIndex < uniqueExplore.length) {
      result.push(uniqueExplore[exploreIndex]);
      exploreIndex += 1;
    }
  }
  while (exploreIndex < uniqueExplore.length) {
    result.push(uniqueExplore[exploreIndex]);
    exploreIndex += 1;
  }
  return result;
}

/**
 * 片段级反馈热力：用户曾在某时间窗口内看完（complete）/重看（replay）/跳过（skip）过，
 * 对该窗口产生正/负向评分，按 30 天半衰期衰减。窗口内无事件时返回 null（不参与加权）。
 */
function segmentFeedbackScore(events, startTime, endTime, now = Date.now()) {
  if (!events?.length) return null;
  let total = 0;
  let hit = 0;
  for (const event of events) {
    const time = Number(event?.t);
    if (!Number.isFinite(time) || time < startTime || time >= endTime) continue;
    const eventAt = Number(event?.at);
    const ageDays = Number.isFinite(eventAt) ? Math.max(0, (now - eventAt) / 86400000) : 30;
    const decay = Math.pow(0.5, ageDays / 30);
    if (event.a === "complete") total += 0.6 * decay;
    else if (event.a === "replay") total += 0.5 * decay;
    else if (event.a === "skip") total -= 0.7 * decay;
    else continue;
    hit += 1;
  }
  if (!hit) return null;
  return clamp(total * 0.5 + 0.5, 0, 1);
}

/**
 * 从个人观看热力图（history.buckets，200 个时间桶）中提取"反复回看"的高光窗口。
 * 每个桶的强度 = 桶内累计观看秒数 / 桶时长（>1 表示完整看过不止一遍）。
 * 对每个强度 >= 1 的连续热区，用前缀和滑窗找其中最热的目标时长子窗口。
 */
function createBehaviorWindows(duration, history) {
  if (!history?.buckets?.length || !Number.isFinite(duration) || duration <= 0) return [];
  const bucketCount = history.buckets.length;
  const bucketDuration = duration / bucketCount;
  if (bucketDuration <= 0) return [];
  const strength = history.buckets.map((watchedSeconds) => clamp(Number(watchedSeconds) / bucketDuration, 0, 4));
  const windows = [];
  let runStart = -1;
  const flushRun = (runEnd) => {
    if (runStart < 0) return;
    const runBucketCount = runEnd - runStart + 1;
    const targetBuckets = Math.max(1, Math.round(DEFAULT_SEGMENT_SECONDS / bucketDuration));
    const usable = Math.min(targetBuckets, runBucketCount);
    const prefixSums = new Array(runBucketCount);
    let prefix = 0;
    for (let index = 0; index < runBucketCount; index += 1) {
      prefix += strength[runStart + index];
      prefixSums[index] = prefix;
    }
    let bestStart = runStart;
    let bestSum = -1;
    for (let index = 0; index + usable <= runBucketCount; index += 1) {
      const sum = prefixSums[index + usable - 1] - (index > 0 ? prefixSums[index - 1] : 0);
      if (sum > bestSum) {
        bestSum = sum;
        bestStart = runStart + index;
      }
    }
    windows.push({
      startTime: (bestStart / bucketCount) * duration,
      endTime: Math.min(duration, ((bestStart + usable) / bucketCount) * duration),
      score: clamp(bestSum / usable / 2, 0, 1),
    });
    runStart = -1;
  };
  strength.forEach((value, index) => {
    if (value >= 1) {
      if (runStart < 0) runStart = index;
    } else if (runStart >= 0) {
      flushRun(index - 1);
    }
  });
  if (runStart >= 0) flushRun(strength.length - 1);
  return windows;
}

function diversify(videos) {
  const result = [];
  const pending = [...videos];
  let cursor = 0;
  while (pending.length) {
    const previousSeries = result.length ? videoSeriesKey(result[result.length - 1]) : "";
    let index = -1;
    for (let offset = 0; offset < pending.length; offset += 1) {
      if (videoSeriesKey(pending[(cursor + offset) % pending.length]) !== previousSeries) {
        index = (cursor + offset) % pending.length;
        break;
      }
    }
    if (index < 0) index = 0;
    result.push(pending.splice(index, 1)[0]);
    cursor = index;
  }
  return result;
}

function varyRecommendationOrder(videos, seed) {
  if (!seed) return videos;
  let state = stableNumber(seed) || 1;
  const random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
  const result = [];
  for (let offset = 0; offset < videos.length; offset += 4) {
    const group = videos.slice(offset, offset + 4);
    for (let index = group.length - 1; index > 0; index -= 1) {
      const swapIndex = Math.floor(random() * (index + 1));
      [group[index], group[swapIndex]] = [group[swapIndex], group[index]];
    }
    result.push(...group);
  }
  return result;
}

/** 从片段缓存里读出它是由哪一版分析器产出的（指纹最后一段就是版本号）。 */
function fingerprintAnalyzerVersion(segment) {
  const fingerprint = typeof segment?.fingerprint === "string" ? segment.fingerprint : "";
  const version = Number(fingerprint.slice(fingerprint.lastIndexOf("|") + 1));
  return Number.isFinite(version) ? version : 0;
}

/** 浏览器授权目录如果没绑定本机绝对路径，服务端根本读不到文件，分析必然失败。 */
function unanalyzableVideoIds(scan) {
  const blockedRootIds = new Set((scan?.roots ?? [])
    .filter((item) => item.root?.source === "browser" && !item.root?.localPath)
    .map((item) => item.root.id));
  if (!blockedRootIds.size) return new Set();
  return new Set((scan?.videos ?? []).filter((video) => blockedRootIds.has(video.mediaRootId)).map((video) => video.id));
}

/**
 * 分析进度口径：只有**当前分析器版本**产出的结果才算"已完成"。
 * 旧版本结果虽然不在排队，但用户拿不到片段池，必须算作"待升级"——否则升级期间进度看起来虚高且不动。
 * `unanalyzable` 单独计数：这些影片不是"待升级"，而是缺条件，重试多少次都不会成功，必须让用户看到原因。
 *
 * 计数以**媒体库扫描结果**为分母（当前媒体库的全部影片），而不是以缓存行：
 * 从未分析过的影片压根没有缓存行，只遍历缓存会把它们漏掉，于是"待升级 0 部"却明显还有一堆没分析，
 * 界面上也就没法告诉用户"还可以升级 N 部"。扫不到媒体库时退回遍历缓存行。
 */
function summarizeAnalysis({ segments, scan, queued, analyzing, active, unanalyzable }) {
  let analyzed = 0;
  let outdated = 0;
  let failed = 0;
  let unavailable = 0;
  // 失败必须先判：失败路径写的是"待分析行 + 失败标记"，先判 analysisPending 会把失败行算成进行中，
  // 于是失败数永远不显示、卡片看起来一切正常。
  const countSegment = (videoId, segment) => {
    if (segment?.analysisFailedAt) return "failed";
    if (fingerprintAnalyzerVersion(segment) === ANALYZER_VERSION && !segment?.analysisPending) return "analyzed";
    return unanalyzable?.has(videoId) ? "unavailable" : "outdated";
  };
  if (scan) {
    for (const video of scan.videos) {
      const bucket = countSegment(video.id, segments?.[video.id]);
      if (bucket === "failed") failed += 1;
      else if (bucket === "analyzed") analyzed += 1;
      else if (bucket === "unavailable") unavailable += 1;
      else outdated += 1;
    }
  } else {
    for (const [videoId, segment] of Object.entries(segments ?? {})) {
      const bucket = countSegment(videoId, segment);
      if (bucket === "failed") failed += 1;
      else if (bucket === "analyzed") analyzed += 1;
      else if (bucket === "unavailable") unavailable += 1;
      else outdated += 1;
    }
  }
  return { analyzed, outdated, failed, unavailable, queued, analyzing, active };
}

export function createRecommendationFeedService({
  loadConfig,
  loadPlayerStore,
  loadRecommendationStore,
  resolveMediaPath,
  resolveVideoPath,
  runProcess,
  scanMediaRoots,
  /** 是否正在播放（客户端/投屏显式上报的播放心跳，见 handlePlaybackActivity）：全库升级据此让路。 */
  isPlaybackActive = () => false,
  /** 普通投屏实时增强独占 GPU：全库升级停在可中断边界，关闭增强后继续。 */
  isEnhancementActive = () => false,
  /** 是否已有其他 ffmpeg 任务（高能识别等）在跑：所有刷片分析都要让路。 */
  isOtherAnalysisRunning = () => false,
}) {
  let cachePromise;
  const queuedVideoIds = new Set();
  const analysisQueue = [];
  const activeAnalyses = new Map();
  let isAnalyzing = false;
  let sortedSnapshot = null;
  let storeSnapshot = null;
  let storeSnapshotAt = 0;
  // 全库升级列表：只由 startLibraryUpgrade 显式建立，队列一空就继续补（见 refillAnalysisQueue）。
  let upgradeSweep = null;
  let analysisPaused = false;
  let drainRetryTimer = null;
  let runController = null;
  let runPromise = null;
  // 取消时递增：被中断的在跑任务靠它判断"这次中断是暂停还是取消"，取消的不能自己塞回队列。
  let analysisRunId = 0;

  const loadStoreSnapshot = async () => {
    if (storeSnapshot && Date.now() - storeSnapshotAt < STORE_SNAPSHOT_TTL_MS) return storeSnapshot;
    const [startupStore, deferredStore] = await Promise.all([
      loadPlayerStore("startup"),
      loadPlayerStore("deferred"),
    ]);
    storeSnapshot = { ...(startupStore ?? {}), ...(deferredStore ?? {}) };
    storeSnapshotAt = Date.now();
    return storeSnapshot;
  };

  const loadCache = async () => {
    cachePromise ??= loadRecommendationStore().then((store) => {
      const value = store.loadRecommendationCache();
      return {
        version: CACHE_VERSION,
        segments: value?.segments && typeof value.segments === "object" ? value.segments : {},
        feedback: value?.feedback && typeof value.feedback === "object" ? value.feedback : {},
      };
    });
    return cachePromise;
  };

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
    // 只解码窗口的前 30 秒：fps/scale 过滤器在解码之后，窗口取得越长越贵，
    // 而 30 秒的画面变化/音量/静音统计足以代表这个窗口；被选中的片段本身仍按完整窗口播出。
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
      // 暂停/取消会中断 ffmpeg：这不是"解码失败"，必须让上层按中断处理，不能记成失败项。
      if (signal?.aborted) throw new Error(ANALYSIS_INTERRUPTED_MESSAGE);
      return { sceneScore: 0, audioScore: 0, speechRatio: 0, probeOk: false };
    }
  };

  const analyzeVideo = async ({ config, scan, store, video, mediaInfo, feedback, signal }) => {
    const filePath = resolveVideoPath(config, video.mediaRootId, video.relativePath);
    const duration = Number(mediaInfo?.duration);
    if (!Number.isFinite(duration) || duration <= 0) throw new Error("无法读取影片时长。");
    const highlights = store?.videoHighlights?.[video.id] ?? [];
    if (highlights.length) {
      // 人工/自动高能片段本身就是一份片段池，不再只用其中一段：主片段保持旧口径（按影片 id 稳定取一段），
      // 其余片段按顺序进池，供刷片流按会话轮换。
      const primaryIndex = stableNumber(video.id) % highlights.length;
      const reordered = [highlights[primaryIndex], ...highlights.filter((_unused, index) => index !== primaryIndex)];
      const pool = buildHighlightPool(reordered, duration);
      // 高能片段全部不可用时（例如旧数据里区间不合法）回落到信号分析，而不是抛出。
      if (pool.length) {
        const primary = pool[0];
        return {
          startTime: primary.startTime,
          endTime: primary.endTime,
          duration,
          score: primary.score,
          source: primary.source,
          reasons: primary.reasons,
          pool,
        };
      }
    }

    const cues = await findSubtitleCues(config, scan, video);
    const hasAudio = mediaInfo?.hasAudio;
    const history = store?.items?.[video.id]?.history;
    const behaviorWindows = createBehaviorWindows(duration, history)
      .sort((left, right) => right.score - left.score)
      .slice(0, MAX_BEHAVIOR_WINDOWS);
    const candidates = [
      ...behaviorWindows.map((window) => ({ ...window, behavior: true })),
      ...createAnalysisWindows(duration, video.id).map((window) => ({ ...window, behavior: false })),
    ];
    const scored = [];
    let failedProbes = 0;
    for (const candidate of candidates) {
      if (signal?.aborted) throw new Error(ANALYSIS_INTERRUPTED_MESSAGE);
      const subtitles = subtitleScore(cues, candidate.startTime, candidate.endTime);
      const signals = await analyzeSignals(filePath, candidate, hasAudio, signal);
      // 探针没拿到画面数据的窗口不进池：宁可少几段有依据的片段，
      // 也不要让"零分窗口"冒充"综合分析选出来的片段"（那样用户会看到"已完成"却全是随便截的段落）。
      // 回看窗口例外：它的价值来自用户自己的观看历史，不依赖这次探针。
      if (!signals.probeOk && !candidate.behavior) {
        failedProbes += 1;
        continue;
      }
      let score = signals.sceneScore * 0.34 + signals.audioScore * 0.24 + signals.speechRatio * 0.16 + subtitles.score * 0.26;
      // 用户反复回看的窗口获得行为信号加成。
      if (candidate.behavior) score = score * 0.6 + candidate.score * 0.4;
      // 片段级反馈热力：曾看完/重看的窗口提权，曾跳过的窗口降权。
      const segmentHeat = segmentFeedbackScore(feedback?.segmentEvents, candidate.startTime, candidate.endTime);
      if (segmentHeat !== null) score = score * 0.75 + segmentHeat * 0.25;
      scored.push({ ...candidate, score, subtitles, ...signals, segmentHeat });
    }
    if (!scored.length) {
      throw new Error(`画面与声音信号提取失败（${failedProbes}/${candidates.length} 个窗口），无法生成本片片段池。`);
    }
    // 片段池：互不重叠、彼此相隔至少片长 1/6 的多个候选，让同一部影片在不同会话/轮次能换出真正不同的片段。
    const pool = selectSegmentPool(scored, { duration }).map((candidate) => ({
      startTime: candidate.startTime,
      endTime: candidate.endTime,
      score: candidate.score,
      source: candidate.behavior ? "behavior" : "signals",
      reasons: describeWindow(candidate),
    }));
    if (!pool.length) {
      const fallback = createFallbackSegment(video, duration);
      return { ...fallback, duration, pool: [{ ...fallback }] };
    }
    // 顶层字段保持"分数最高的片段"语义，作为没有片段池时的主片段（旧数据、旧客户端）。
    const best = pool.reduce((left, right) => (right.score > left.score ? right : left), pool[0]);
    return {
      startTime: best.startTime,
      endTime: best.endTime,
      duration,
      score: best.score,
      source: best.source,
      reasons: best.reasons,
      pool,
    };
  };

  /**
   * 让路口径：
   * - 已有其他 ffmpeg 任务（高能识别等）在跑：**所有**刷片分析都让路，别跟用户显式发起的任务抢 CPU；
   * - 正在播放：只让**全库升级**（`background`）让路。当前页/手动重试是用户此刻在等的那几部，
   *   让路会变成"刷片页一直只有兜底片段"，代价比多跑两部探针更大。
   */
  const yieldReasonFor = (task) => {
    if (isEnhancementActive()) return "cast-enhancement";
    if (isOtherAnalysisRunning()) return "other-task";
    if (task?.background && isPlaybackActive()) return "playback";
    return "";
  };

  /** 取下一部"现在可以分析"的影片：让路的任务留在队列里，不挡住排在它后面的当前页任务。 */
  const takeRunnableTask = () => {
    const index = analysisQueue.findIndex((candidate) => !yieldReasonFor(candidate));
    return index < 0 ? null : analysisQueue.splice(index, 1)[0];
  };

  const clearDrainRetry = () => {
    if (drainRetryTimer === null) return;
    clearTimeout(drainRetryTimer);
    drainRetryTimer = null;
  };

  const scheduleDrainRetry = (delayMs = ANALYSIS_YIELD_RETRY_MS) => {
    if (drainRetryTimer !== null) return;
    drainRetryTimer = setTimeout(() => {
      drainRetryTimer = null;
      void drainQueue();
    }, delayMs);
    // 让路定时器不该把进程钉在事件循环里。
    drainRetryTimer.unref?.();
  };

  const runAnalysisPass = async () => {
    const runId = analysisRunId;
    const controller = new AbortController();
    runController = controller;
    isAnalyzing = true;
    try {
      await Promise.all(Array.from({ length: ANALYSIS_CONCURRENCY }, async () => {
        for (;;) {
          if (analysisPaused || controller.signal.aborted) return;
          const task = takeRunnableTask();
          if (!task) {
            if (analysisQueue.length) scheduleDrainRetry();
            return;
          }
          activeAnalyses.set(task.video.id, {
            title: path.basename(task.video.name, path.extname(task.video.name)),
            startedAt: Date.now(),
          });
          let interrupted = false;
          try {
            const cache = await loadCache();
            const fingerprint = videoFingerprint(task.video);
            const recommendationStore = await loadRecommendationStore();
            const cached = cache.segments[task.video.id];
            let mediaInfo = cached?.fingerprint === fingerprint && cached.analysisPending && cached.duration > 0
              ? { duration: cached.duration, hasAudio: cached.hasAudio }
              : null;
            if (!mediaInfo) {
              const filePath = resolveVideoPath(task.config, task.video.mediaRootId, task.video.relativePath);
              const probe = await probeMediaFile(runProcess, filePath, { signal: controller.signal });
              mediaInfo = {
                duration: Number(probe?.format?.duration),
                hasAudio: probe?.streams?.some((stream) => stream.codec_type === "audio") ?? false,
              };
              if (!Number.isFinite(mediaInfo.duration) || mediaInfo.duration <= 0) throw new Error("无法读取影片时长。");

              const manual = task.store.videoHighlights?.[task.video.id]?.[0];
              const fallback = manual
                ? { ...normalizeManualSegment(manual, mediaInfo.duration), duration: mediaInfo.duration, score: 1, source: "manual", reasons: [manual.tag ? `人工标记：${manual.tag}` : "人工标记的高能片段"] }
                : { ...createFallbackSegment(task.video, mediaInfo.duration), duration: mediaInfo.duration };
              cache.segments[task.video.id] = { ...fallback, hasAudio: mediaInfo.hasAudio, fingerprint, analysisPending: true, probedAt: Date.now() };
              recommendationStore.saveRecommendationSegment(task.video.id, cache.segments[task.video.id]);
            }

            const segment = await analyzeVideo({ ...task, mediaInfo, signal: controller.signal });
            // 中断发生在最后一个窗口之后时结果其实已经算完，但宁可重来一次也不要把"暂停"当成"分析完成"。
            if (controller.signal.aborted) throw new Error(ANALYSIS_INTERRUPTED_MESSAGE);
            cache.segments[task.video.id] = { ...segment, fingerprint, analyzedAt: Date.now() };
            recommendationStore.saveRecommendationSegment(task.video.id, cache.segments[task.video.id]);
          } catch (error) {
            if (controller.signal.aborted || analysisPaused) {
              // 暂停/取消造成的中断不算失败：缓存里留着 analysisPending，恢复后从队首继续；
              // 否则用户点一次暂停就会把整批影片记成"分析失败"并进入 1 小时退避。
              interrupted = true;
            } else {
              // Fast candidates remain usable when local tools or a media path are unavailable.
              // 记录失败标记并带退避重试，避免每次刷页都重新入队空转。
              try {
                const cache = await loadCache();
                const existing = cache.segments[task.video.id] ?? {};
                cache.segments[task.video.id] = {
                  ...existing,
                  fingerprint: videoFingerprint(task.video),
                  analysisFailedAt: Date.now(),
                  analysisError: String(error instanceof Error ? error.message : error).slice(0, 160),
                };
                const recommendationStore = await loadRecommendationStore();
                recommendationStore.saveRecommendationSegment(task.video.id, cache.segments[task.video.id]);
              } catch {
                // 失败标记写入失败不影响当前循环。
              }
            }
          } finally {
            activeAnalyses.delete(task.video.id);
            // 只有"同一轮"的中断是暂停，要放回队首；取消会换 runId，此时不能再让它冒出来。
            if (interrupted && runId === analysisRunId) analysisQueue.unshift(task);
            else queuedVideoIds.delete(task.video.id);
            // 升级进度按"真正处理完"计数：以前用 index（已派发数），批次入队时就 +6，
            // 于是进度会卡住再跳 6 格，看起来像卡死；中断（暂停/取消）不算处理完，恢复后要重跑。
            if (!interrupted) markSweepTaskFinished(task.video.id);
          }
        }
      }));
    } finally {
      isAnalyzing = false;
      runController = null;
      if (analysisPaused) return;
      if (analysisQueue.length && !analysisQueue.some((candidate) => !yieldReasonFor(candidate))) {
        scheduleDrainRetry();
        return;
      }
      if (analysisQueue.length) void drainQueue();
      else refillAnalysisQueue();
    }
  };

  const drainQueue = async () => {
    for (;;) {
      if (analysisPaused) return;
      if (runPromise) {
        // 已经有一轮在跑：等它收尾。收尾后队列里可能又有了活儿（刚 resume、刚入队），循环再接手，
        // 否则"暂停后恢复"这类刚好撞上收尾时刻的入队会永远没人处理。
        await runPromise.catch(() => undefined);
        continue;
      }
      if (!analysisQueue.length) return;
      if (!analysisQueue.some((candidate) => !yieldReasonFor(candidate))) {
        // 队列里全是该让路的任务（全库升级）：先停着，等播放/其他任务结束再看。
        scheduleDrainRetry();
        return;
      }
      clearDrainRetry();
      const pass = runAnalysisPass();
      runPromise = pass;
      try {
        await pass;
      } finally {
        if (runPromise === pass) runPromise = null;
      }
    }
  };

  /**
   * 等当前这一轮收尾：被中断的探针要在自己的 finally 里决定"放回队列还是丢弃"，
   * 等它走完再返回状态，暂停/取消的界面才不会显示成"还在分析"。
   */
  const settleRunningPass = async () => {
    const pending = runPromise;
    if (!pending) return;
    await pending.catch(() => undefined);
  };

  /** 该影片是否还需要（重新）分析：缓存缺失、分析器版本不符、或上一次分析还在排队中。 */
  const needsAnalysis = (video, cached, unanalyzable) => {
    // 服务端读不到的媒体根（浏览器授权目录未绑定本机路径）直接跳过：重试多少次都不会成功，
    // 只会每小时空转一轮并把失败数一直挂在任务卡片上。
    if (unanalyzable?.has(video.id)) return false;
    if (cached?.analysisFailedAt) {
      // 退避期内不重排，避免本地工具不可用时反复空转。
      return Date.now() - Number(cached.analysisFailedAt) >= ANALYSIS_RETRY_BACKOFF_MS;
    }
    return Boolean(cached?.analysisPending) || !cached || cached.fingerprint !== videoFingerprint(video);
  };

  const queueAnalysis = (tasks) => {
    for (const task of tasks) {
      if (queuedVideoIds.has(task.video.id)) {
        // 已经被全库升级排进队列的影片又被当前页/手动重试点名：提成前台，不再给播放让路，
        // 否则正在播放时"刷片页当前这一部"会一直只有兜底片段。
        if (!task.background) {
          const queued = analysisQueue.find((candidate) => candidate.video.id === task.video.id);
          if (queued) queued.background = false;
        }
        continue;
      }
      queuedVideoIds.add(task.video.id);
      analysisQueue.push(task);
    }
    void drainQueue();
  };

  /**
   * 建立/刷新全库升级列表：把媒体库里所有"还没拿到当前分析器结果"的影片排进待升级队列。
   * 只由 startLibraryUpgrade（用户在刷片页或后台任务卡片里显式点"升级全库片段"）调用：
   * 全库重算是几百部影片 × 十几个 ffmpeg 探针的长尾任务，不能绑在"打开刷片页"上自动跑。
   */
  const refreshUpgradeSweep = ({ config, scan, store, cache }) => {
    const unanalyzable = unanalyzableVideoIds(scan);
    const videos = scan.videos
      .filter((video) => !cache.feedback[video.id]?.dismissed)
      .filter((video) => needsAnalysis(video, cache.segments[video.id], unanalyzable));
    // index = 下一个待派发；doneIds = 已处理完的影片（成功或失败都算处理完，中断不算）。
    // 用 id 集合而不是计数器：升级列表里可能混着"当前页/重试"已经排过队的影片，
    // 那些任务不是 background，收尾时也要算进来，否则进度永远差几部、升级行一旦挂上就消不掉。
    upgradeSweep = {
      config,
      scan,
      store,
      cache,
      videos,
      index: 0,
      doneIds: new Set(),
      videoIds: new Set(videos.map((video) => video.id)),
      startedAt: Date.now(),
    };
    return videos.length;
  };

  /** 一部升级影片处理完（成功或失败都算）：全部处理完才收起升级状态。 */
  const markSweepTaskFinished = (videoId) => {
    const sweep = upgradeSweep;
    if (!sweep || !sweep.videoIds.has(videoId) || sweep.doneIds.has(videoId)) return;
    sweep.doneIds.add(videoId);
    // 不能只看 index：index 取完时最后一批可能还在跑，那时收起状态会让"全库升级 N/M"提前消失。
    if (sweep.index >= sweep.videos.length && sweep.doneIds.size >= sweep.videos.length) {
      upgradeSweep = null;
    }
  };

  /** 队列空了就从升级列表继续补一批（标记 background：这批要在播放时让路）；列表取完则不再补。 */
  const refillAnalysisQueue = () => {
    if (!upgradeSweep) return;
    const { config, scan, store, cache, videos } = upgradeSweep;
    const batch = [];
    while (upgradeSweep.index < videos.length && batch.length < UPGRADE_BATCH_SIZE) {
      const video = videos[upgradeSweep.index];
      upgradeSweep.index += 1;
      if (queuedVideoIds.has(video.id)) {
        // 已经因为别的入口在队列里：不重复排队，但也不能算"处理完"，交给那一条任务收尾。
        continue;
      }
      batch.push({ config, scan, store, video, feedback: cache.feedback[video.id], background: true });
    }
    if (batch.length) queueAnalysis(batch);
  };

  const buildStatus = async () => {
    const [cache, scan] = await Promise.all([loadCache(), scanMediaRoots()]);
    // 升级列表里还没排进内存队列的部分也算"待处理"，否则进度会停在队列清空的那一瞬间。
    const sweepBacklog = upgradeSweep ? upgradeSweep.videos.length - upgradeSweep.index : 0;
    const queued = queuedVideoIds.size + sweepBacklog;
    return {
      ...summarizeAnalysis({
        segments: cache.segments,
        scan,
        queued,
        analyzing: isAnalyzing,
        active: Array.from(activeAnalyses.values()),
        unanalyzable: unanalyzableVideoIds(scan),
      }),
      paused: analysisPaused,
      // 暂停/让路都必须让界面说得出原因，否则看起来就是"卡住了"。
      yieldReason: analysisPaused || !analysisQueue.length ? "" : yieldReasonFor(analysisQueue[0]),
      upgrade: upgradeSweep
        ? { total: upgradeSweep.videos.length, done: upgradeSweep.doneIds.size, startedAt: upgradeSweep.startedAt }
        : null,
    };
  };

  return {
    /**
     * 丢掉进程内的派生缓存（片段池 / 反馈 / 候选快照 / 播放数据快照）。
     *
     * 用户在「本地缓存」里清掉刷片片段池之后必须调用它：不清的话界面数字与推荐候选
     * 继续用内存里的旧数据，而且下一次分析会把这批旧数据又写回数据库
     * （审计文档 B-3「派生的缓存要有清理或自愈路径」）。
     */
    resetCache() {
      cachePromise = undefined;
      sortedSnapshot = null;
      storeSnapshot = null;
      storeSnapshotAt = 0;
    },

    async analyzeHighlights({ videoId, mode = "balanced", limit, signal, onProgress } = {}) {
      const normalizedVideoId = typeof videoId === "string" ? videoId.trim() : "";
      if (!normalizedVideoId) throw new Error("缺少影片 ID。");
      if (signal?.aborted) throw new Error("高能识别任务已取消。");
      onProgress?.({ percent: 1, message: "正在读取影片信息..." });
      const [config, scan, store] = await Promise.all([loadConfig(), scanMediaRoots(), loadStoreSnapshot()]);
      const video = scan.videos.find((item) => item.id === normalizedVideoId);
      if (!video) throw new Error("影片不存在或尚未完成媒体库扫描。");
      const root = scan.roots.find((item) => item.root.id === video.mediaRootId)?.root;
      if (root?.source === "browser" && !root.localPath) throw new Error("浏览器目录尚未授权服务端路径，无法分析高能片段。");
      const filePath = resolveVideoPath(config, video.mediaRootId, video.relativePath);
      const mediaInfo = await probeMediaFile(runProcess, filePath);
      if (signal?.aborted) throw new Error("高能识别任务已取消。");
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
        if (signal?.aborted) throw new Error("高能识别任务已取消。");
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
      // 深度分析一次就能算出多个高能片段，整批进片段池；否则刷片流只会用到 generated[0] 那一段。
      const highlightPool = buildHighlightPool([...protectedHighlights, ...generated], duration);
      const recommendationStore = await loadRecommendationStore();
      // 顶层片段与片段池首位保持一致，避免推荐流轮换口径和主片段口径各说各话。
      const primary = highlightPool[0] ?? null;
      recommendationStore.saveRecommendationSegment(video.id, {
        startTime: primary?.startTime ?? generated[0]?.startTime ?? existing[0]?.startTime ?? 0,
        endTime: primary?.endTime ?? generated[0]?.endTime ?? existing[0]?.endTime ?? Math.min(duration, DEFAULT_SEGMENT_SECONDS),
        duration,
        source: primary?.source ?? (generated.length ? "signals" : "fallback"),
        score: primary?.score ?? generated[0]?.confidence ?? 0,
        reasons: primary?.reasons ?? (generated.length ? ["全片画面、声音与字幕信号分析"] : ["未达到高能阈值"]),
        fingerprint: videoFingerprint(video),
        analyzedAt: Date.now(),
        ...(highlightPool.length ? { pool: highlightPool } : {}),
      });
      recommendationStore.replaceVideoHighlights("global", video.id, nextHighlights);
      storeSnapshot = null;
      onProgress?.({ percent: 99, message: `已识别 ${generated.length} 个高能片段，正在保存...` });
      return { videoId: video.id, duration, generated: generated.length, preserved: manual.length + adjustedAuto.length, highlights: nextHighlights };
    },
    async getFeed({ cursor = 0, limit = 8, seed = "", purpose = "feed", filter = "all" }) {
      const [config, scan, cache, store] = await Promise.all([
        loadConfig(), scanMediaRoots(), loadCache(), loadStoreSnapshot(),
      ]);
      const libraryVideos = scan.videos;
      const idleUnavailable = purpose === "idle" ? unanalyzableVideoIds(scan) : null;
      const feedFilter = purpose === "idle" || !["untouched", "partial", "favorites"].includes(filter) ? "all" : filter;
      const favoriteIds = new Set(store?.favorites ?? []);
      // 负反馈过滤：单片屏蔽（dismissed）与标签级屏蔽（recommendationDismissedTags，来自"不感兴趣：这类标签"）。
      const dismissedTags = new Set(
        Array.isArray(store?.settings?.recommendationDismissedTags) ? store.settings.recommendationDismissedTags : [],
      );
      const eligibleVideos = libraryVideos.filter((video) => {
        if (cache.feedback[video.id]?.dismissed) return false;
        const tags = store?.videoTags?.[video.id];
        return !(Array.isArray(tags) && tags.some((tag) => dismissedTags.has(tag)));
      });
      const dateKey = new Date().toISOString().slice(0, 10);
      const now = Date.now();
      if (!sortedSnapshot || sortedSnapshot.dateKey !== dateKey) {
        // 多路召回：相关/热度/新片/重温四路确定性通道按权重交错，探索路（seed 相关）不进快照。
        sortedSnapshot = {
          dateKey,
          videos: interleaveChannels({
            relevant: rankVideos(eligibleVideos, store, cache.feedback, cache.segments),
            hot: recallHot(eligibleVideos, store),
            fresh: recallFresh(eligibleVideos, store, now),
            rewatch: recallRewatch(eligibleVideos, store, now),
          }),
        };
      }
      // 探索路按会话 seed 洗牌后插入，洗牌在去重之前执行：vary 提供会话内随机性，diversify 最后保证相邻不同系列。
      const explore = recallExplore(eligibleVideos, seed);
      const ranked = diversify(varyRecommendationOrder(mergeExplore(sortedSnapshot.videos, explore), seed))
        .filter((video) => !idleUnavailable?.has(video.id))
        .filter((video) => matchesRecommendationFeedFilter(video, store, favoriteIds, feedFilter));
      const start = Math.max(0, Math.floor(Number(cursor) || 0));
      // 挂机只消费现有池，并覆盖额外的人工片段；刷片仍保持无限流语义。
      const idle = purpose === "idle";
      const idleRounds = idle ? ranked.reduce((max, video) => Math.max(max, Math.min(120, 5 + (store.videoHighlights?.[video.id]?.length || 0) + (store.videoEditSegments?.[video.id]?.length || 0))), 5) : 5;
      const totalCandidates = ranked.length * idleRounds;
      const pageSize = ranked.length ? Math.min(clamp(Math.floor(Number(limit) || 8), 1, 20), idle ? Math.max(0, totalCandidates - start) : 20) : 0;
      const page = Array.from({ length: pageSize }, (_, index) => ({
        video: ranked[(start + index) % ranked.length],
        sequence: start + index,
        occurrence: Math.floor((start + index) / ranked.length),
      }));
      const items = page.map(({ video, sequence, occurrence }) => {
        const cached = cache.segments[video.id];
        const progress = store?.items?.[video.id];
        const progressTime = Number(progress?.currentTime);
        const hasProgress = Number.isFinite(progressTime) && progressTime > 0;
        const progressDuration = Number(progress?.duration);
        const stat = store?.videoStats?.[video.id];
        let segment = cached?.fingerprint === videoFingerprint(video) ? cached : null;
        if (!segment) {
          // 还没有分析结果时的兜底：优先用播放进度里已知的时长生成片中段位置，
          // 避免"从片头播放"（片头通常没有有效内容）；时长未知时交给前端加载后修正。
          const knownDuration = Number(store?.items?.[video.id]?.duration);
          if (Number.isFinite(knownDuration) && knownDuration > 0) {
            segment = { ...createFallbackSegment(video, knownDuration), duration: knownDuration };
          } else {
            segment = { startTime: 0, endTime: DEFAULT_SEGMENT_SECONDS, duration: 0, score: 0, source: "fallback", reasons: ["正在分析这部影片，先播放一个代表性片段"] };
          }
        }
        // 从片段池里轮换一段：同一影片每多刷一轮换池中下一段，会话之间由 seed 决定起始位置，
        // 并避开最近播过的窗口——本会话刚播过的窗口时间戳最新，天然也在回避范围内，
        // 因此同一会话内不会重复同一段，跨会话也会持续往后轮转。
        const pool = resolveFeedPool({ video, segment, store });
        if (idle) {
          // 不改变刷片池；挂机同时接纳用户维护的高能和剪辑窗口。
          const manual = [...(store.videoHighlights?.[video.id] ?? []), ...(store.videoEditSegments?.[video.id] ?? [])];
          const extra = manual.filter((item) => Number.isFinite(item.startTime) && Number.isFinite(item.endTime) && item.startTime >= 0 && item.endTime > item.startTime)
            .map((item) => ({ startTime: item.startTime, endTime: item.endTime, source: item.source === "auto" ? "signals" : "manual", score: 1, reasons: ["已保存的高能 / 剪辑片段"] }));
          // resolveFeedPool 可能返回缓存数组，因此先复制，禁止写回片段池。
          const unique = new Map([...pool, ...extra].map((item) => [`${item.startTime}:${item.endTime}`, item]));
          segment = { ...segment, pool: [...unique.values()] };
        }
        const selectionPool = idle ? segment.pool : pool;
        const chosen = choosePoolEntry(selectionPool, {
          rotation: stableNumber(`${seed}|${video.id}`),
          occurrence,
          exposedEvents: idle ? [] : cache.feedback[video.id]?.segmentEvents ?? [],
          now,
        }) ?? segment;
        segment = { ...segment, ...chosen };
        // 把当前片段池一起下发给客户端：「换一段」不需要再发一次请求，
        // 也不会把“这段不好”误记成“这部不好”。池最多 5 段，载荷可控。
        const segmentOptions = selectionPool
          .filter((entry) => Number.isFinite(entry?.startTime) && Number.isFinite(entry?.endTime) && entry.endTime > entry.startTime)
          .slice(0, 6)
          .map((entry) => ({
            startTime: entry.startTime,
            endTime: entry.endTime,
            source: entry.source ?? segment.source,
            reasons: Array.isArray(entry.reasons) ? entry.reasons : [],
          }));
        return {
          id: `${video.id}@${sequence}`,
          videoId: video.id,
          title: path.basename(video.name, path.extname(video.name)),
          relativePath: video.relativePath,
          mediaRootId: video.mediaRootId,
          playbackUrl: video.playability?.compatibleUrl || video.url,
          thumbnailUrl: video.thumbnailUrl || video.thumbUrl || video.posterUrl,
          startTime: segment.startTime,
          endTime: segment.endTime,
          duration: segment.duration,
          source: segment.source,
          reasons: segment.reasons,
          segmentCount: selectionPool.length,
          segmentIndex: Math.max(0, selectionPool.indexOf(chosen)),
          segments: segmentOptions,
          tags: store.videoTags?.[video.id] ?? [],
          rating: store.videoRatings?.[video.id],
          isFavorite: favoriteIds.has(video.id),
          viewState: progress?.completed ? "completed" : hasProgress ? "partial" : "untouched",
          progressCurrentTime: hasProgress ? progressTime : undefined,
          progressDuration: Number.isFinite(progressDuration) && progressDuration > 0 ? progressDuration : undefined,
          stats: (stat && (Number(stat.playCount) > 0 || Number(stat.totalPlayedSeconds) > 0))
            ? { playCount: Number(stat.playCount) || 0, totalPlayedSeconds: Number(stat.totalPlayedSeconds) || 0 }
            : undefined,
          series: buildSeriesEntries(video, libraryVideos, 4),
        };
      });
      // 当前页优先立刻排队。全库升级不在这里启动：那是一次几百部影片的长尾重算，
      // 必须由用户显式发起（startLibraryUpgrade），否则"打开刷片页"就等于把整机 CPU 占满。
      const unanalyzable = unanalyzableVideoIds(scan);
      if (!idle) queueAnalysis(page
        .map((item) => item.video)
        .filter((video) => needsAnalysis(video, cache.segments[video.id], unanalyzable))
        .map((video) => ({ config, scan, store, video, feedback: cache.feedback[video.id] })));
      return {
        version: 1,
        items,
        nextCursor: page.length && (!idle || start + page.length < totalCandidates) ? String(start + page.length) : null,
        ...(idle ? { totalCandidates } : {}),
        // 与 /api/recommendations/status 同一口径：暂停/让路/升级进度都要在刷片页头部看得到。
        analysis: await buildStatus(),
      };
    },

    async recordFeedback(payload) {
      const videoId = typeof payload?.videoId === "string" ? payload.videoId.trim() : "";
      const action = typeof payload?.action === "string" ? payload.action : "";
      if (!videoId || !["skip", "complete", "replay", "dismiss", "swap"].includes(action)) {
        throw new Error("Invalid recommendation feedback.");
      }
      const scope = payload?.scope === "tags" ? "tags" : "video";
      const tags = Array.isArray(payload?.tags)
        ? Array.from(new Set(payload.tags.filter((tag) => typeof tag === "string" && Boolean(tag.trim())))).slice(0, 20)
        : [];
      const cache = await loadCache();
      const feedback = cache.feedback[videoId] ?? {};
      if (action === "dismiss") {
        feedback.dismissed = true;
        // 标签级屏蔽是全局信号：把本次标签并入 settings 的屏蔽名单，后续所有带这些标签的影片都不再进入推荐流。
        if (scope === "tags" && tags.length) {
          const store = await loadRecommendationStore();
          const current = Array.isArray(store?.settings?.recommendationDismissedTags)
            ? store.settings.recommendationDismissedTags
            : [];
          const merged = Array.from(new Set([...current, ...tags]));
          store.setSettingValue("global", "recommendationDismissedTags", merged);
          // 强制下次 getFeed 重新加载 store 快照，避免 TTL 内读到旧 settings。
          storeSnapshot = null;
        }
      }
      else if (action === "skip") feedback.skipped = (feedback.skipped ?? 0) + 1;
      else if (action === "complete") feedback.completed = (feedback.completed ?? 0) + 1;
      else if (action === "replay") feedback.replayed = (feedback.replayed ?? 0) + 1;
      // 记录片段级信号（刷片反馈发生在具体时间窗口上），供片段热力分析与"这一段是不是刚播过"的曝光回避使用。
      const startTime = Number(payload?.startTime);
      if (Number.isFinite(startTime) && startTime >= 0) {
        const segmentEvents = feedback.segmentEvents ?? [];
        segmentEvents.push({ t: Math.round(startTime), a: action, at: Date.now() });
        if (segmentEvents.length > 400) segmentEvents.splice(0, segmentEvents.length - 400);
        feedback.segmentEvents = segmentEvents;
      }
      feedback.updatedAt = Date.now();
      cache.feedback[videoId] = feedback;
      const store = await loadRecommendationStore();
      store.saveRecommendationFeedback(videoId, feedback);
      sortedSnapshot = null;
      return { ok: true, feedback };
    },

    /**
     * 当前的负反馈屏蔽项。
     *
     * "不感兴趣：这类标签"是写进 settings 的**全局**黑名单，误点一次会让一批影片从推荐流里
     * 静默消失，而此前既看不到屏蔽了什么、也没有任何恢复入口。这里把它暴露出来，配合
     * restoreBlocked 提供撤销。
     */
    async listBlocked() {
      const [cache, store] = await Promise.all([loadCache(), loadRecommendationStore()]);
      const dismissedTags = Array.isArray(store?.settings?.recommendationDismissedTags)
        ? store.settings.recommendationDismissedTags.filter((tag) => typeof tag === "string" && tag.trim())
        : [];
      const dismissedVideoIds = Object.entries(cache.feedback ?? {})
        .filter(([, feedback]) => feedback?.dismissed)
        .map(([videoId]) => videoId);
      return { tags: dismissedTags, videoIds: dismissedVideoIds };
    },

    /** 撤销屏蔽：按标签恢复（全局黑名单）或按影片恢复（单片屏蔽）。 */
    async restoreBlocked(payload) {
      const tags = Array.isArray(payload?.tags)
        ? Array.from(new Set(payload.tags.filter((tag) => typeof tag === "string" && tag.trim()))).slice(0, 50)
        : [];
      const videoId = typeof payload?.videoId === "string" ? payload.videoId.trim() : "";
      if (!tags.length && !videoId) throw new Error("缺少要恢复的标签或影片。");
      const [cache, store] = await Promise.all([loadCache(), loadRecommendationStore()]);
      let restoredTags = [];
      if (tags.length) {
        const current = Array.isArray(store?.settings?.recommendationDismissedTags)
          ? store.settings.recommendationDismissedTags
          : [];
        const remaining = current.filter((tag) => !tags.includes(tag));
        restoredTags = current.filter((tag) => tags.includes(tag));
        store.setSettingValue("global", "recommendationDismissedTags", remaining);
        storeSnapshot = null;
      }
      if (videoId && cache.feedback[videoId]?.dismissed) {
        const feedback = { ...cache.feedback[videoId] };
        delete feedback.dismissed;
        feedback.updatedAt = Date.now();
        cache.feedback[videoId] = feedback;
        store.saveRecommendationFeedback(videoId, feedback);
      }
      // 屏蔽集合变了，重新分页时要用新的候选集。
      sortedSnapshot = null;
      return { ok: true, restoredTags, restoredVideoId: videoId || null };
    },

    async getStatus() {
      return buildStatus();
    },

    /**
     * 显式启动全库片段升级（几百部影片的长尾重算，见 refreshUpgradeSweep）。
     * 进入刷片页只分析当前页，全库升级必须由用户主动发起，这样才能暂停、取消、并在播放时让路。
     */
    async startLibraryUpgrade() {
      const [config, scan, cache, store] = await Promise.all([
        loadConfig(), scanMediaRoots(), loadCache(), loadStoreSnapshot(),
      ]);
      analysisPaused = false;
      const total = refreshUpgradeSweep({ config, scan, store, cache });
      refillAnalysisQueue();
      return { ok: true, total, ...(await buildStatus()) };
    },

    /** 暂停：中断正在跑的探针，队列和升级列表原地保留，恢复后从队首继续。 */
    async pauseAnalyses() {
      if (!analysisPaused) {
        analysisPaused = true;
        clearDrainRetry();
        // 只"不再开新的"不够：用户点暂停时 CPU 还在被 ffmpeg 占着，必须把当前探针中断掉。
        runController?.abort();
      }
      await settleRunningPass();
      return buildStatus();
    },

    async resumeAnalyses() {
      analysisPaused = false;
      void drainQueue();
      return buildStatus();
    },

    /** 投屏增强抢占 GPU：中断当前探针并原样回队；增强结束后按原暂停状态继续。 */
    async handleEnhancementActivity(active) {
      if (active) {
        runController?.abort();
        await settleRunningPass();
      } else if (!analysisPaused) {
        void drainQueue();
      }
      return buildStatus();
    },

    /**
     * 客户端/投屏报告"开始播放 / 停止播放"。开始播放不用做什么（正在跑的那一部探针跑完就自然让路），
     * 但**停止播放必须立刻醒队**：让路重试的间隔是 20 秒，光靠它在用户按下暂停后还会干等一轮，
     * 后台任务卡片上那行"正在播放，全库升级自动让路；停止播放后继续"就会停在原地不动。
     */
    async handlePlaybackActivity(active) {
      if (!active && !analysisPaused) {
        clearDrainRetry();
        void drainQueue();
      }
      return buildStatus();
    },

    /**
     * 取消：丢掉内存队列与升级列表，并中断正在跑的探针。
     * 与"暂停"的区别是这些影片之后要靠重新发起升级才会被分析（失败项仍走重试入口）。
     */
    async cancelAnalyses() {
      analysisPaused = false;
      clearDrainRetry();
      // 换 runId：被中断的在跑任务不能把自己塞回队列，否则取消完又冒出来继续烧 CPU。
      analysisRunId += 1;
      runController?.abort();
      for (const task of analysisQueue.splice(0, analysisQueue.length)) queuedVideoIds.delete(task.video.id);
      upgradeSweep = null;
      await settleRunningPass();
      return buildStatus();
    },

    /**
     * 手动重试失败项：清掉失败标记并直接把它们排进队列。
     * 否则失败项只能等 1 小时退避期，而且整条分析状态在队列跑完后就从界面上消失了。
     */
    async retryFailedAnalyses() {
      const cache = await loadCache();
      const recommendationStore = await loadRecommendationStore();
      const retriedVideoIds = new Set();
      for (const [videoId, segment] of Object.entries(cache.segments)) {
        if (!segment?.analysisFailedAt) continue;
        // 只清失败标记，保留 analysisPending：needsAnalysis 靠它判断"这一行还没拿到结果"，
        // 一起清掉的话指纹已经匹配的失败项就再也不会被重新排队了。
        const next = { ...segment, analysisPending: true, retriedAt: Date.now() };
        delete next.analysisFailedAt;
        delete next.analysisError;
        cache.segments[videoId] = next;
        recommendationStore.saveRecommendationSegment(videoId, next);
        retriedVideoIds.add(videoId);
      }
      // 丢弃旧升级列表，让下一次显式升级用最新缓存重建（其中不该再有这些影片）。
      upgradeSweep = null;
      if (retriedVideoIds.size) {
        // 用户既然点了重试，就不要再让"已暂停"把这次重试挡住。
        analysisPaused = false;
        const [config, scan, store] = await Promise.all([loadConfig(), scanMediaRoots(), loadStoreSnapshot()]);
        const unanalyzable = unanalyzableVideoIds(scan);
        queueAnalysis(scan.videos
          .filter((video) => retriedVideoIds.has(video.id) && !unanalyzable.has(video.id))
          .map((video) => ({ config, scan, store, video, feedback: cache.feedback[video.id] })));
      }
      return { ok: true, cleared: retriedVideoIds.size };
    },
  };
}

export {
  createBehaviorWindows,
  diversify,
  interleaveChannels,
  mergeExplore,
  rankVideos,
  recallExplore,
  recallFresh,
  recallHot,
  recallRewatch,
  segmentFeedbackScore,
  videoFingerprint,
};
