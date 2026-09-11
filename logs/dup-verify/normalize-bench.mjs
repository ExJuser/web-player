// 验证问题 8：每个候选对重复执行 NFKC / 正则 / 分词的成本量级
const duplicateNoisePattern =
  /\b(?:copy|copied|backup|web|web-dl|webrip|bluray|bdrip|hdrip|x264|x265|h264|h265|hevc|avc|aac|flac|opus|1080p|720p|2160p|4k|8k)\b/gi;
const animeEpisodePattern =
  /\b(?:s\d{1,2}\s*e|ep(?:isode)?|e)\s*0*(\d{1,4})(?:\b|v\d\b)|第\s*0*(\d{1,4})\s*[集话話]|(?:^|[\s._-])0*(\d{1,4})(?:\s*(?:v\d|end|fin))?(?=\s*(?:\[[^\]]+\]|【[^】]+】)?(?:\.[^.]+)?$)/i;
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
function getAnimeDuplicateInfo(video) {
  const fileName = (video.name || video.relativePath || "").split(/[\\/]/).at(-1) ?? "";
  const source = `${video.relativePath || ""}/${fileName}`.normalize("NFKC");
  const episodeMatch = fileName.match(animeEpisodePattern) ?? source.match(animeEpisodePattern);
  const episode = episodeMatch ? Number.parseInt(episodeMatch[1] ?? episodeMatch[2] ?? episodeMatch[3] ?? "", 10) : null;
  const seriesName = normalizeDuplicateName(fileName || video.relativePath)
    .replace(/\b(?:s\d{1,2}\s*e|ep(?:isode)?|e)\s*\d{1,4}\b/gi, " ")
    .replace(/第\s*\d{1,4}\s*[集话話]/g, " ")
    .replace(/(?:^| )\d{1,4}(?: |$)/g, " ")
    .replace(/\b(?:copy|copied)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
  return { episode: Number.isFinite(episode) ? episode : null, seriesName };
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

for (const mode of ["anime", "special"]) {
  const start = performance.now();
  let normalizeCalls = 0;
  for (const [a, b] of pairs) {
    // scanDuplicateMetadataCandidates: isAnimeDifferentEpisodePair + scoreDuplicatePair(内部再判一次追番 + 名称分词)
    const aInfo = getAnimeDuplicateInfo(a); normalizeCalls += 1;
    const bInfo = getAnimeDuplicateInfo(b); normalizeCalls += 1;
    getDuplicateNameTokens(a.name); normalizeCalls += 1;
    getDuplicateNameTokens(b.name); normalizeCalls += 1;
    if (mode === "anime") {
      getAnimeDuplicateInfo(a); normalizeCalls += 1;
    }
    void aInfo; void bInfo;
  }
  const elapsed = performance.now() - start;
  console.log(`${videoCount} 视频 / ${pairCount} 候选对 [${mode}] -> 元数据评分阶段同步耗时 ${elapsed.toFixed(0)} ms（约 ${(normalizeCalls / 1000).toFixed(0)}k 次名称归一化调用）`);
}

const normStart = performance.now();
for (const video of videos) normalizeDuplicateName(video.name);
console.log(`对照：按视频缓存（只归一化 ${videoCount} 次）耗时 ${(performance.now() - normStart).toFixed(1)} ms`);
