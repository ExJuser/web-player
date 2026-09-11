/**
 * 刷片片段多样性度量：读取推荐分析缓存（SQLite 的 recommendation_segments），
 * 量化"片段重复率"，用来判断候选窗口/片段池改动是否真的把片段摊开了。
 *
 * 用法：node scripts/measure-feed-diversity.mjs [数据库路径]
 *
 * 三段输出：
 * 1. 当前缓存里每个影片实际会播出的片段（旧数据是每片唯一一段）。
 * 2. 已写入片段池的影片，统计池内可选片段的位置分布。
 * 3. 用当前分析器对缓存里已知的片长做一次无 ffmpeg 的模拟，估算改动后片段能摊多开。
 */
import { DatabaseSync } from "node:sqlite";

import { createAnalysisWindows, selectSegmentPool } from "../server/recommendationFeed.mjs";

const databasePath = process.argv[2] ?? ".local-web-player-data/web-player.sqlite";
const BUCKET_SIZE = 0.05;

/** 与推荐分析器同款的稳定哈希，用来给模拟打分制造"每部影片各不相同"的信号。 */
function stableHash(value) {
  let hash = 2166136261;
  for (const character of String(value)) {
    hash ^= character.charCodeAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

const db = new DatabaseSync(databasePath, { readOnly: true });
const rows = db.prepare("select video_id, segment_json from recommendation_segments").all();

const clips = [];
let unusable = 0;
for (const row of rows) {
  const value = JSON.parse(row.segment_json);
  const duration = Number(value.duration) || 0;
  if (!(duration > 0) || !Number.isFinite(Number(value.startTime))) {
    unusable += 1;
    continue;
  }
  clips.push({
    videoId: row.video_id,
    source: value.source ?? "unknown",
    duration,
    position: Number(value.startTime) / duration,
    length: Number(value.endTime) - Number(value.startTime),
    pool: Array.isArray(value.pool) && value.pool.length ? value.pool : null,
  });
}

/** 位置桶分布 + 位置熵 + 同桶碰撞率：熵越低、最大单桶越高，说明片段越集中在少数位置。 */
function describePositions(positions) {
  const histogram = new Map();
  for (const position of positions) {
    const bucket = Math.floor(position / BUCKET_SIZE);
    histogram.set(bucket, (histogram.get(bucket) ?? 0) + 1);
  }
  const entropy = -[...histogram.values()].reduce((total, count) => {
    const share = count / positions.length;
    return total + share * Math.log2(share);
  }, 0);
  let collisionPairs = 0;
  let totalPairs = 0;
  for (const left of histogram.keys()) {
    for (const right of histogram.keys()) {
      const pairs = histogram.get(left) * (histogram.get(right) - (left === right ? 1 : 0));
      totalPairs += pairs;
      if (left === right) collisionPairs += pairs;
    }
  }
  return {
    histogram,
    entropy,
    maxShare: Math.max(...histogram.values()) / positions.length,
    collisionRate: collisionPairs / Math.max(1, totalPairs),
  };
}

function printPositions(label, positions) {
  const { histogram, entropy, maxShare, collisionRate } = describePositions(positions);
  const bucketCount = Math.round(1 / BUCKET_SIZE);
  console.log(`\n${label}（${positions.length} 条，桶宽 ${BUCKET_SIZE * 100}%）`);
  for (const bucket of [...histogram.keys()].sort((a, b) => a - b)) {
    const count = histogram.get(bucket);
    console.log(`  ${(bucket * BUCKET_SIZE).toFixed(2)}-${((bucket + 1) * BUCKET_SIZE).toFixed(2)}  ${"█".repeat(Math.max(1, Math.round(count / positions.length * 60)))} ${count} (${((count / positions.length) * 100).toFixed(1)}%)`);
  }
  console.log(`  位置熵 ${entropy.toFixed(2)} bit（${bucketCount} 桶均匀分布上限 ${Math.log2(bucketCount).toFixed(2)} bit）`);
  console.log(`  覆盖桶数 ${histogram.size}/${bucketCount} · 最大单桶 ${(maxShare * 100).toFixed(1)}% · 同桶碰撞率 ${(collisionRate * 100).toFixed(1)}%`);
}

console.log(`数据库: ${databasePath}`);
console.log(`可分析片段: ${clips.length}（另有 ${unusable} 条因时长未知或分析失败不可用）`);
console.log(`片段时长中位数: ${clips.map((clip) => Math.round(clip.length)).sort((a, b) => a - b)[Math.floor(clips.length / 2)]} 秒`);
const withPool = clips.filter((clip) => clip.pool);
console.log(`已写入片段池的影片: ${withPool.length}/${clips.length}（分析器升级后由后台队列逐步补齐）`);
if (withPool.length) {
  console.log(`片段池均值: ${(withPool.reduce((total, clip) => total + clip.pool.length, 0) / withPool.length).toFixed(2)} 段/片`);
}

printPositions("【改动前口径】每部影片当前主片段的位置分布", clips.map((clip) => clip.position));

if (withPool.length) {
  printPositions("【改动后口径】片段池内所有可轮换片段的位置分布", withPool.flatMap((clip) => clip.pool.map((entry) => entry.startTime / clip.duration)));
}

// 模拟：用当前分析器对已知片长重新取候选并选池，分数用影片+槽位哈希模拟信号打分（无 ffmpeg）。
const simulated = [];
const simulatedPrimary = [];
for (const clip of clips) {
  const windows = createAnalysisWindows(clip.duration, clip.videoId);
  const scored = windows.map((window, index) => ({ ...window, score: (stableHash(`${clip.videoId}#${index}`) % 1000) / 1000 }));
  const pool = selectSegmentPool(scored, { duration: clip.duration });
  if (!pool.length) continue;
  simulatedPrimary.push(pool.reduce((left, right) => (right.score > left.score ? right : left), pool[0]).startTime / clip.duration);
  for (const entry of pool) simulated.push(entry.startTime / clip.duration);
}
if (simulated.length) {
  console.log(`\n模拟：按当前分析器重算候选（平均 ${(simulated.length / clips.length).toFixed(2)} 段/片）`);
  printPositions("  模拟主片段位置分布", simulatedPrimary);
  printPositions("  模拟片段池位置分布", simulated);
}
db.close();
