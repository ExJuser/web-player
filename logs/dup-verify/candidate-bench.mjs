// 验证问题 2/7：候选规模、主线程阻塞时间、内存占用（复刻 createDuplicatePairCandidates）
const duplicateCandidateNeighborLimit = 36;

const collator = new Intl.Collator("zh-Hans-CN", { numeric: true, sensitivity: "base" });
function compareNaturalRelativePath(a, b) {
  return collator.compare(a ?? "", b ?? "");
}

function getRelativeDelta(a, b) {
  if (!Number.isFinite(a) || !Number.isFinite(b) || !a || !b) return null;
  return Math.abs(a - b) / Math.max(a, b);
}

const duplicateNoisePattern =
  /\b(?:copy|copied|backup|web|web-dl|webrip|bluray|bdrip|hdrip|x264|x265|h264|h265|hevc|avc|aac|flac|opus|1080p|720p|2160p|4k|8k)\b/gi;
function normalizeDuplicateName(value) {
  return value
    .replace(/\.[^.]+$/, "")
    .normalize("NFKC")
    .replace(/[\[\u3010][^\]\u3011]*[\]\u3011]/g, " ")
    .replace(/[\[\]\(\)\u3010\u3011\uff08\uff09]/g, " ")
    .replace(duplicateNoisePattern, " ")
    .replace(/\b(?:ep|episode|e)\s*0*(\d{1,4})\b/gi, " $1 ")
    .replace(/\b0+(\d+)/g, "$1")
    .replace(/[._-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLocaleLowerCase();
}
function createDuplicatePairKey(aId, bId) {
  return aId <= bId ? `${aId}\u0000${bId}` : `${bId}\u0000${aId}`;
}
function addDuplicateCandidate(candidates, a, b) {
  if (a.id === b.id) return;
  const key = createDuplicatePairKey(a.id, b.id);
  if (!candidates.has(key)) candidates.set(key, { key, a, b });
}
function addDuplicateBucketCandidates(candidates, bucket) {
  const sorted = [...bucket].sort((a, b) => compareNaturalRelativePath(a.relativePath, b.relativePath));
  for (let aIndex = 0; aIndex < sorted.length; aIndex += 1) {
    const maxIndex = Math.min(sorted.length, aIndex + 1 + duplicateCandidateNeighborLimit);
    for (let bIndex = aIndex + 1; bIndex < maxIndex; bIndex += 1) addDuplicateCandidate(candidates, sorted[aIndex], sorted[bIndex]);
  }
}
function addDuplicateWindowCandidates(candidates, videos, getValue, maxDelta) {
  const sorted = videos
    .map((video) => ({ video, value: getValue(video) }))
    .filter((item) => typeof item.value === "number" && Number.isFinite(item.value) && item.value > 0)
    .sort((a, b) => a.value - b.value || compareNaturalRelativePath(a.video.relativePath, b.video.relativePath));
  for (let aIndex = 0; aIndex < sorted.length; aIndex += 1) {
    let neighbors = 0;
    for (let bIndex = aIndex + 1; bIndex < sorted.length; bIndex += 1) {
      const delta = getRelativeDelta(sorted[aIndex].value, sorted[bIndex].value);
      if (delta === null || delta > maxDelta) break;
      addDuplicateCandidate(candidates, sorted[aIndex].video, sorted[bIndex].video);
      neighbors += 1;
      if (neighbors >= duplicateCandidateNeighborLimit) break;
    }
  }
}
function createDuplicatePairCandidates(videos) {
  const candidates = new Map();
  const normalizedNameBuckets = new Map();
  videos.forEach((video) => {
    const normalizedName = normalizeDuplicateName(video.name || video.relativePath);
    if (!normalizedName) return;
    const bucket = normalizedNameBuckets.get(normalizedName);
    if (bucket) bucket.push(video);
    else normalizedNameBuckets.set(normalizedName, [video]);
  });
  normalizedNameBuckets.forEach((bucket) => {
    if (bucket.length > 1) addDuplicateBucketCandidates(candidates, bucket);
  });
  addDuplicateWindowCandidates(candidates, videos, (video) => video.size, 0.02);
  addDuplicateWindowCandidates(candidates, videos, (video) => video.duration, 0.01);
  return Array.from(candidates.values()).sort(
    (a, b) => compareNaturalRelativePath(a.a.relativePath, b.a.relativePath) || compareNaturalRelativePath(a.b.relativePath, b.b.relativePath),
  );
}

function makeVideos(count, mode) {
  const videos = [];
  for (let index = 0; index < count; index += 1) {
    // 典型番剧库：大量同尺寸、时长接近的分集；模拟“同一大小窗口”内的拥挤场景
    const size = mode === "clustered" ? 1024 * 1024 * 700 + (index % 50) * 4096 : 1000 + index * 1000003;
    const duration = mode === "clustered" ? 1440 + (index % 40) : 600 + index * 7;
    const name = mode === "clustered" ? `作品${index % 400} 第${String((index % 12) + 1).padStart(2, "0")}集.mkv` : `影片-${index}.mkv`;
    videos.push({
      id: `v${index}`,
      name,
      relativePath: `root/${name}`,
      size,
      duration,
      lastModified: 1700000000000,
    });
  }
  return videos;
}

for (const [count, mode] of [[2000, "clustered"], [5000, "clustered"], [20000, "clustered"], [20000, "spread"]]) {
  const videos = makeVideos(count, mode);
  global.gc?.();
  const before = process.memoryUsage().heapUsed;
  const start = performance.now();
  const candidates = createDuplicatePairCandidates(videos);
  const elapsed = performance.now() - start;
  const after = process.memoryUsage().heapUsed;
  // 粗略估算：候选数组 + Map 条目
  const bytesPerEntry = 200;
  console.log(
    `${String(count).padStart(6)} 视频 [${mode}] -> 候选 ${String(candidates.length).padStart(8)} 对 | 同步耗时 ${elapsed.toFixed(0).padStart(6)} ms | 堆增长 ${((after - before) / 1024 / 1024).toFixed(1)} MiB | 估算候选对象内存 ${((candidates.length * bytesPerEntry) / 1024 / 1024).toFixed(1)} MiB`,
  );
  // 对比：仅归一化 N 个视频名的成本
  const normStart = performance.now();
  for (const video of videos) normalizeDuplicateName(video.name);
  console.log(`         仅归一化 ${count} 个名称: ${(performance.now() - normStart).toFixed(0)} ms`);
}
