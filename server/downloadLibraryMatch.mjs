import { normalizeAvidKey } from "../src/videoAvidCore.mjs";

/**
 * 「新下载任务是不是已经在媒体库里了」的判定。
 *
 * 场景：在迅雷里开始下载一部影片时，用户不会先去应用里查一遍。等服务端监测到任务出现，
 * 就用与播放列表完全相同的番号口径在现有扫描缓存里找同名影片，把"库里已经有了"连同
 * 两边文件信息一起交给界面，而不是等下载完才在媒体库里看到两份。
 *
 * 这里只做纯计算：调用方把「库内影片索引」和「下载条目」喂进来，方便直接测。
 * 不读文件、不跑 ffprobe、不写任何状态。
 */

/**
 * 同名判定：优先用番号，取不到番号时退回"去扩展名的完整文件名"。
 *
 * 只用文件名会让同一部片的不同版本（`ABP-123.mp4` 与 `ABP-123-4K.mp4`）互相漏掉，
 * 只用番号又会让没有番号的普通影片永远匹配不上，所以两条路都留着，但番号优先。
 *
 * 退回文件名那一路必须做分隔符归一：番号提取只认 `-`/`_` 分隔的写法，
 * `ABP 123.mp4`、`ABP.123.1080p.mp4` 取不到番号（不能为了它们放宽番号规则，
 * 那会把 `Movie.2019` 这类普通命名认成番号）。但"库里那份叫 `ABP-123.mp4`、
 * 迅雷这个任务叫 `ABP 123.mp4`"是同一个作品的常见情况，所以比较键统一把
 * 空格/点/下划线/连字符都折成 `-`，让两条路落在同一个键上。
 */
export function createLibraryMatchKey(name) {
  const avidKey = normalizeAvidKey(name);
  if (avidKey) return { key: avidKey, basis: "avid" };
  const raw = String(name ?? "").split(/[\\/]/).pop() ?? "";
  const dotIndex = raw.lastIndexOf(".");
  const base = (dotIndex >= 0 ? raw.slice(0, dotIndex) : raw).normalize("NFKC").toUpperCase();
  const key = base.replace(/[^A-Z0-9]+/gu, "-").replace(/^-+|-+$/gu, "");
  return key ? { key, basis: "name" } : null;
}

/** 体积口径的差异阈值：小于 1 MiB **或** 1% 视为同一份文件，避免把封装差异说成"不一样"。 */
const SIZE_EQUAL_ABSOLUTE_BYTES = 1024 * 1024;
const SIZE_EQUAL_RATIO = 0.01;

export function compareDownloadSize(downloadBytes, libraryBytes) {
  const download = Number(downloadBytes);
  const library = Number(libraryBytes);
  if (!Number.isFinite(download) || download <= 0 || !Number.isFinite(library) || library <= 0) return null;
  if (download === library) return "same";
  // 两条阈值取"更宽"的那条：差几百 KB 的两个发布算同一份，而 100 MiB 与 400 MiB
  // 这种成倍差距不能被 1 MiB 的绝对阈值吃掉。
  const tolerance = Math.max(SIZE_EQUAL_ABSOLUTE_BYTES, Math.max(download, library) * SIZE_EQUAL_RATIO);
  return Math.abs(download - library) <= tolerance ? "same" : "different";
}

/**
 * 把扫描缓存里的影片编成"番号/文件名 → 影片"的索引。
 *
 * 同一部影片在库里有多份（不同码率、不同版本）时全部保留：界面要说清"库里有几个同名"，
 * 只报第一条会让用户以为只有一份。
 */
export function buildLibraryVideoIndex(videos, { libraryLabels = new Map() } = {}) {
  const byKey = new Map();
  for (const video of Array.isArray(videos) ? videos : []) {
    const name = typeof video?.name === "string" && video.name
      ? video.name
      : typeof video?.relativePath === "string"
        ? video.relativePath.split("/").pop() ?? ""
        : "";
    if (!name) continue;
    const resolved = createLibraryMatchKey(name);
    if (!resolved) continue;
    const mediaRootId = typeof video.mediaRootId === "string" ? video.mediaRootId : "";
    const entry = {
      key: resolved.key,
      basis: resolved.basis,
      videoId: typeof video.id === "string" ? video.id : "",
      name,
      relativePath: typeof video.relativePath === "string" ? video.relativePath : "",
      mediaRootId,
      libraryLabel: libraryLabels.get(mediaRootId) ?? mediaRootId,
      sizeBytes: Number.isFinite(Number(video.size)) && Number(video.size) > 0 ? Number(video.size) : null,
      durationSeconds: Number.isFinite(Number(video.duration)) && Number(video.duration) > 0 ? Number(video.duration) : null,
      lastModified: Number.isFinite(Number(video.lastModified)) && Number(video.lastModified) > 0
        ? Number(video.lastModified)
        : null,
    };
    const bucket = byKey.get(resolved.key);
    if (bucket) bucket.push(entry);
    else byKey.set(resolved.key, [entry]);
  }
  return byKey;
}

/** 最多报几条同名影片：再多也不影响结论，只会把卡片撑长。 */
const MAX_REPORTED_LIBRARY_VIDEOS = 3;

/**
 * 判定一个下载条目在库里是否已有同名影片。
 *
 * `downloadBytes` 用下载任务给出的最终体积（迅雷在开始下载时就已经从种子拿到文件大小），
 * 库内影片体积来自扫描缓存。两者都不是"正在下载的字节数"——拿已下载字节去比会让
 * 刚建立的任务永远显示"比库里小很多"。
 *
 * 体积结论以**与这次下载最接近的那一份**为准，不是库内最大的那份：库里同时有 100 MiB 与
 * 400 MiB 两个版本、这次要下的正好是 100 MiB 时，正确答案是"跟库里那份一样"，
 * 拿最大那份比会得出"差 4 倍"的误导结论。
 */
export function matchDownloadAgainstLibrary({ displayName, downloadBytes = null }, libraryIndex) {
  if (!libraryIndex || libraryIndex.size === 0) return null;
  const resolved = createLibraryMatchKey(displayName);
  if (!resolved) return null;
  const matches = libraryIndex.get(resolved.key);
  if (!matches || !matches.length) return null;

  const normalizedDownloadBytes = Number.isFinite(Number(downloadBytes)) && Number(downloadBytes) > 0
    ? Number(downloadBytes)
    : null;
  // 展示顺序按体积倒序（大版本在前），与"最接近的那一份"分开计算。
  const sorted = matches.slice().sort((left, right) => (right.sizeBytes ?? 0) - (left.sizeBytes ?? 0));
  const comparable = sorted.filter((entry) => entry.sizeBytes !== null);
  const pickClosest = () => {
    let best = null;
    for (const entry of comparable) {
      if (!best) {
        best = entry;
        continue;
      }
      const distance = Math.abs(entry.sizeBytes - normalizedDownloadBytes);
      const bestDistance = Math.abs(best.sizeBytes - normalizedDownloadBytes);
      if (distance < bestDistance || (distance === bestDistance && entry.sizeBytes > best.sizeBytes)) best = entry;
    }
    return best;
  };
  const primary = normalizedDownloadBytes === null ? null : pickClosest();
  // 库内同名影片全都没有可信体积时 primary 为 null，`compareDownloadSize` 也返回 null，
  // 正好落到界面的"体积待确认"，不能顺手断言"一样"或"不一样"。
  const sizeComparison = primary ? compareDownloadSize(normalizedDownloadBytes, primary.sizeBytes) : null;

  return {
    basis: resolved.basis,
    key: resolved.key,
    downloadBytes: normalizedDownloadBytes,
    sizeComparison,
    videos: sorted.slice(0, MAX_REPORTED_LIBRARY_VIDEOS).map((entry) => ({ ...entry })),
    totalCount: matches.length,
  };
}

/** 便于服务端点名的组合入口：一次建索引，再按下载条目查。 */
export function createDownloadLibraryMatcher(videos, options) {
  const index = buildLibraryVideoIndex(videos, options);
  return (item) => matchDownloadAgainstLibrary(item, index);
}
