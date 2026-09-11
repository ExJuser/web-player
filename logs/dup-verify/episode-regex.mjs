// 验证问题 13/1/5 涉及的名称归一化与追番集数解析边界（复刻 playerMediaUtils.ts 中的正则）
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

const cases = [
  "【喵萌奶茶屋】[葬送的芙莉莲][01][1080p][简日双语].mkv",
  "葬送的芙莉莲 [01][1080p].mkv",
  "葬送的芙莉莲 [02][1080p].mkv",
  "Frieren - 01 [1080p].mkv",
  "Frieren.S01E01.1080p.mkv",
  "Frieren.S02E01.1080p.mkv",
  "某番 第01集.mkv",
  "某番 第02集.mkv",
  "Show Name - 01v2.mkv",
  "Show Name - 01 (1080p) [x264].mkv",
];

for (const name of cases) {
  const info = getAnimeDuplicateInfo({ name, relativePath: name });
  console.log(`${name}\n  episode=${info.episode} seriesName="${info.seriesName}"`);
}

function sameSeries(a, b) {
  const ia = getAnimeDuplicateInfo(a);
  const ib = getAnimeDuplicateInfo(b);
  return Boolean(ia.seriesName && ib.seriesName && ia.seriesName === ib.seriesName && ia.episode !== null && ib.episode !== null && ia.episode !== ib.episode);
}
const pairs = [
  ["葬送的芙莉莲 [01][1080p].mkv", "葬送的芙莉莲 [02][1080p].mkv"],
  ["【喵萌奶茶屋】[葬送的芙莉莲][01][1080p][简日双语].mkv", "葬送的芙莉莲 [02][1080p].mkv"],
  ["Frieren.S01E01.1080p.mkv", "Frieren.S02E01.1080p.mkv"],
  ["Show Name - 01 (1080p) [x264].mkv", "Show Name - 01 (1080p) [x264] - 副本.mkv"],
];
console.log("\n被判定为“追番不同集”(会强制忽略，包括指纹一致时):");
for (const [a, b] of pairs) console.log(`  ${sameSeries({ name: a, relativePath: a }, { name: b, relativePath: b })}  ${a}  <->  ${b}`);

console.log("\n名称归一化示例（问题 1：改名后名称分数为 0）:");
for (const name of ["Movie.2020.1080p.mkv", "完全不同的名字.mkv"]) console.log(`  "${name}" -> "${normalizeDuplicateName(name)}"`);
