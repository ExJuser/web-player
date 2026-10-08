// 验证问题 8：每个候选对重复执行 NFKC / 正则 / 分词的成本量级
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
function getDuplicateNameTokens(value) {
  return normalizeDuplicateName(value).split(" ").map((t) => t.trim()).filter(Boolean);
}

const videoCount = 5000;
const pairCount = 330000; // 与 5000 视频实测候选数一致
const videos = Array.from({ length: videoCount }, (_, index) => ({
  id: `v${index}`,
  name: `作品${index % 400} 第${String((index % 12) + 1).padStart(2, "0")}集 1080p.mkv`,
  relativePath: `root/${index}.mkv`,
  size: 700 * 1024 * 1024 + (index % 50) * 4096,
  duration: 1440 + (index % 40),
}));
const pairs = Array.from({ length: pairCount }, (_, index) => [videos[index % videoCount], videos[(index * 7 + 3) % videoCount]]);

{
  const start = performance.now();
  let normalizeCalls = 0;
  for (const [a, b] of pairs) {
    // scoreDuplicatePair：每个候选对做两次名称分词
    getDuplicateNameTokens(a.name); normalizeCalls += 1;
    getDuplicateNameTokens(b.name); normalizeCalls += 1;
  }
  const elapsed = performance.now() - start;
  console.log(`${videoCount} 视频 / ${pairCount} 候选对 -> 元数据评分阶段同步耗时 ${elapsed.toFixed(0)} ms（约 ${(normalizeCalls / 1000).toFixed(0)}k 次名称归一化调用）`);
}

const normStart = performance.now();
for (const video of videos) normalizeDuplicateName(video.name);
console.log(`对照：按视频缓存（只归一化 ${videoCount} 次）耗时 ${(performance.now() - normStart).toFixed(1)} ms`);
