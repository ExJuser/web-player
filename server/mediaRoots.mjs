import { access, lstat, readFile, readdir, realpath, rm, rmdir, stat, writeFile } from "node:fs/promises";
import { availableParallelism } from "node:os";
import path from "node:path";
import { createMatchingNfoNameLookup, maxActorNfoBytes, parseVideoNfoBytes } from "../src/actorNfoCore.mjs";
// 媒体扩展名 / 小视频阈值 / 忽略名单是跨端口径，本体在 shared/mediaConstants.mjs。
import {
  IGNORED_VIDEO_BASENAMES,
  PHOTO_EXTENSIONS,
  SMALL_VIDEO_THRESHOLD_BYTES,
  SUBTITLE_EXTENSIONS,
  VIDEO_EXTENSIONS,
} from "../shared/mediaConstants.mjs";
// 书架模型（系列 / 章节 / 页）与压缩包页序判定是跨端口径，本体在 shared/photoBookModel.mjs。
import {
  PHOTO_ARCHIVE_EXTENSIONS,
  comparePhotoPageNames,
  describePhotoBook,
  isPhotoArchiveName,
  isPhotoPageEntryName,
  stripPhotoArchiveExtension,
} from "../shared/photoBookModel.mjs";
import { readZipCentralDirectory, readZipEntryBuffer } from "./zipArchive.mjs";
import { mediaContentTypeForPath } from "./mediaCompatibility.mjs";
import { hashValue } from "./hashUtils.mjs";
import { createGlobalVideoId as createGlobalVideoIdShared } from "../shared/mediaIdentity.mjs";
import { readJsonFile, writeJsonFile } from "./jsonFiles.mjs";
import { isMediaTaskArtifactDirectoryName, isMediaTaskArtifactName } from "../src/mediaTaskArtifactNames.mjs";
import { findVideoArtworkName, collectExtraFanartNames, isExtraFanartDirectoryName, shouldUseFolderArtwork } from "../src/videoArtworkCore.mjs";
import { encodeMediaUrl } from "../shared/mediaUrl.mjs";

// `.wmv/.avi/.flv` 的容器不在浏览器支持范围内，入库只是让它们「看得见」：
// 能不能直接播由 mediaCompatibility 按 ffprobe 结果判定（内部是 H.264 的可以无损转封装成 MP4）。
// 这三个集合是"跨端口径"：src/playerConstants.ts 里有同名常量，两侧必须一致。
// 导出只为让 `tests/store-version-contract.test.mjs` 能直接比对（本体已收敛到 shared/mediaConstants.mjs）。
export const videoExtensions = new Set(VIDEO_EXTENSIONS);
export const subtitleExtensions = new Set(SUBTITLE_EXTENSIONS);
export const photoExtensions = new Set(PHOTO_EXTENSIONS);
// 浏览器不解码 TIFF（只有 macOS 上的 Safari 靠系统 ImageIO 能显示），所以它既不能进
// photoExtensions（并进去就是一张裂图），也不能进 mediaExtensions：这类文件在索引里只是
// 看得见、不提供预览。扩展名清单见 shared/mediaConstants.mjs。
const mediaExtensions = new Set([...videoExtensions, ...subtitleExtensions, ...photoExtensions]);
const smallVideoFileThresholdBytes = SMALL_VIDEO_THRESHOLD_BYTES;
const fileOperationConcurrency = Math.min(8, Math.max(2, availableParallelism()));
let activeFileOperations = 0;
const pendingFileOperations = [];
const ignoredVideoBasenames = new Set(IGNORED_VIDEO_BASENAMES);
// 8：目录记录新增空文件夹条目；旧缓存没有这类条目，必须重建。
// 7：目录记录里存的是「当时算出来的 category/selectionRisk」，已随清理页下线删除；
// 不 bump 会继续复用带这些字段的旧记录。
// 6：目录级计数改为「只含本目录」。5 及以前的记录把子目录的 scannedFiles/filteredSmallVideos
// 也算进父目录（整棵子树），缓存复用时还会层层相加，首页「已过滤 N」因此虚高数倍。
// 计数语义变了，旧行不能继续复用，必须 bump。
// 5：videoExtensions 纳入 .wmv/.avi/.flv。目录级缓存记录的是「当时按旧白名单筛出来的文件」，
// 不 bump 会继续复用旧记录，新扩展名的文件永远扫不出来。
// 9：早期「马赛克修复 / 剪辑拼接」留下的临时产物（`.片名-edit-<pid>-<时间戳>.tmp.mp4`、
// `.片名-lada-<pid>-<随机串>/`）不再算影片、也不再递归进去。功能虽已移除，旧缓存可能已经把
// 中断任务的半成品当成正式影片记下来了，不 bump 会继续复用那些幽灵条目。
// 10：附属图识别新增文件夹级 `poster/fanart/thumb/folder.jpg` fallback；旧缓存里
// 只有 `<视频主干>-poster` 的命中结果，不 bump 会继续复用没有 posterUrl 的旧记录。
// 11：SUBTITLE_EXTENSIONS 纳入 .ass/.ssa；旧缓存按旧字幕白名单筛过，不 bump 会一直缺这两类字幕。
// 12：NFO 解析新增 `<rating>` / `<criticrating>`（影片评分改读 Amane 刮削的站点评分）；
//     旧缓存里的 nfoMetadata 没有这两个字段，不 bump 会一直显示"暂无评分"却查不出原因。
// 13：NFO 解析新增 `<studio>` / `<maker>` / `<director>`（厂牌与导演）；
//     旧缓存没有这两个字段，不 bump 会让片库的厂牌/导演筛选与详情抽屉一直是空的。
// 14：扫描开始读目录里的 `extrafanart/` 子目录，把剧照挂到 `video.fanarts`；
//     旧缓存没有这个字段，不 bump 会让详情抽屉一直显示"没有剧照"。
// 15：NFO 解析新增 `<set>/<series>`（企划系列）、`<label>`（子品牌）、`<plot>/<outline>`（简介）、`<votes>`（评分人数）；
//     旧缓存没有这些字段，不 bump 会让详情抽屉与系列/子品牌筛选一直是空的。
const mediaScanDirectoryCacheVersion = 15;

// 看图根从 config.photoAlbums.roots 读取（与影片 media.roots 独立），
// 不再在源码中硬编码本机绝对路径。
function photoAlbumsRootsForConfig(config) {
  const entries = Array.isArray(config?.photoAlbums?.roots) ? config.photoAlbums.roots : [];
  return entries
    .map((entry, index) => {
      const rawPath = typeof entry?.path === "string" ? entry.path.trim() : "";
      if (!rawPath) return null;
      const basename = path.basename(rawPath);
      return {
        id: typeof entry?.id === "string" && entry.id.trim() ? entry.id.trim() : `photo-albums-${index}`,
        label: typeof entry?.label === "string" && entry.label.trim() ? entry.label.trim() : basename || "看图",
        path: rawPath,
        basename,
        source: "local",
      };
    })
    .filter(Boolean);
}

function runWithFileOperationSlot(operation) {
  return new Promise((resolve, reject) => {
    const run = () => {
      activeFileOperations += 1;
      Promise.resolve()
        .then(operation)
        .then(resolve, reject)
        .finally(() => {
          activeFileOperations -= 1;
          pendingFileOperations.shift()?.();
        });
    };
    if (activeFileOperations < fileOperationConcurrency) run();
    else pendingFileOperations.push(run);
  });
}

function compareRelativePath(a, b) {
  return a.relativePath.localeCompare(b.relativePath, undefined, { numeric: true, sensitivity: "base" });
}

function isIgnoredVideoFile(fileName) {
  const baseName = path.basename(fileName, path.extname(fileName)).toLowerCase();
  return ignoredVideoBasenames.has(baseName);
}

function shouldFilterVideoFile(fileName, size) {
  // 历史遗留的编辑产物（早期版本中断时留下）会在源片目录留下半成品，扩展名与正式影片一样：
  // 按名字挡掉，否则一次服务重启就能让媒体库多出一部截断的"影片"。
  return size < smallVideoFileThresholdBytes || isIgnoredVideoFile(fileName) || isMediaTaskArtifactName(fileName);
}

export function isVideoFileEligibleForLibrary(fileName, size = null) {
  const extension = path.extname(typeof fileName === "string" ? fileName : "").toLowerCase();
  if (!videoExtensions.has(extension)) return false;
  return size === null || !shouldFilterVideoFile(fileName, size);
}

async function statSupportedFiles(entries, directory, isSupported) {
  const supportedEntries = entries.filter((entry) => entry.isFile() && isSupported(entry.name));
  const results = await Promise.all(supportedEntries.map(async (entry) => {
    try {
      return { value: await runWithFileOperationSlot(() => stat(path.join(directory, entry.name))) };
    } catch (error) {
      return { error };
    }
  }));
  return new Map(supportedEntries.map((entry, index) => [entry.name, results[index]]));
}

/**
 * 目录指纹取全部普通文件（旧实现只 stat 白名单视频/字幕/nfo/在用封面图）。
 * 不这样做的后果：用户手动删掉一个 .xltd/.rar/.ass 不会改变指纹 → 目录缓存被复用 →
 * 已删除的字幕/影片一直留在索引里当幽灵项。
 *
 * 单个 stat 失败不再让整棵扫描抛错：失败项没有可信的 size/mtime，不能伪造为已存在条目，
 * 交给调用方记进 scanIssues，页面可见、可重试。
 * 符号链接只 lstat 记类型，既不跟随遍历也不进指纹内容。
 */
async function statAllFiles(entries, directory) {
  const candidates = entries.filter((entry) => entry.isFile() || entry.isSymbolicLink());
  const results = await Promise.all(candidates.map(async (entry) => {
    if (entry.isSymbolicLink()) return { symbolicLink: true };
    try {
      return { value: await runWithFileOperationSlot(() => stat(path.join(directory, entry.name))) };
    } catch (error) {
      return { error };
    }
  }));
  return new Map(candidates.map((entry, index) => [entry.name, results[index]]));
}

function createDirectoryFingerprint(fileStatsByName) {
  return hashValue(Array.from(fileStatsByName.entries())
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([name, result]) => {
      if (result?.symbolicLink) return `${name}|link`;
      if (result?.error) return `${name}|error`;
      return `${name}|${result?.value?.size ?? 0}|${Math.round(result?.value?.mtimeMs ?? 0)}`;
    })
    .join("\n"));
}

function normalizeAbsolutePath(value) {
  const rawPath = typeof value === "string" ? value.trim() : "";
  return rawPath && path.isAbsolute(rawPath) ? path.resolve(rawPath) : "";
}

export function normalizeMediaRoots(config) {
  const roots = Array.isArray(config?.media?.roots) ? config.media.roots : [];
  return roots
    .map((root) => {
      const id = typeof root?.id === "string" ? root.id.trim() : "";
      const rawPath = typeof root?.path === "string" ? root.path.trim() : "";
      const rootPath = path.isAbsolute(rawPath) ? path.resolve(rawPath) : rawPath;
      if (!id || !rootPath || !/^[A-Za-z0-9._~-]{1,80}$/.test(id)) return null;
      const basename = path.isAbsolute(rootPath) ? path.basename(rootPath) : rootPath;
      const localPath = normalizeAbsolutePath(root?.localPath);
      return {
        id,
        label: typeof root?.label === "string" && root.label.trim() ? root.label.trim() : basename,
        path: rootPath,
        basename,
        source: root?.source === "browser" ? "browser" : "local",
        ...(localPath ? { localPath } : {}),
      };
    })
    .filter(Boolean);
}

function mediaRootsForPathResolution(config) {
  return [...photoAlbumsRootsForConfig(config), ...normalizeMediaRoots(config)];
}

function createMediaRootId(rootPath, existingRoots) {
  const slug =
    String((path.isAbsolute(rootPath) ? path.basename(rootPath) : rootPath) || "media")
      .trim()
      .normalize("NFKD")
      .replace(/[^\w.-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 42)
      .toLowerCase() || "media";
  const suffix = hashValue(rootPath).slice(0, 10);
  let id = `${slug}-${suffix}`;
  let index = 2;
  const existingIds = new Set(existingRoots.map((root) => root.id));
  while (existingIds.has(id)) {
    id = `${slug}-${suffix}-${index}`;
    index += 1;
  }
  return id;
}

export async function upsertMediaRoot(configPath, payload) {
  const label = typeof payload?.label === "string" ? payload.label.trim() : "";
  const rawPath = typeof payload?.path === "string" ? payload.path.trim() : "";
  const source = payload?.source === "browser" ? "browser" : "local";
  if (!label) throw new Error("Media library name is required.");
  if (!rawPath) throw new Error("Media library path is required.");

  const rootPath = source === "browser" ? rawPath : path.resolve(rawPath);
  // 本机路径的媒体库必须在注册时就证明"这是一个存在的目录"：
  // 不校验的话，任意绝对路径都能被注册成媒体库，随后就能通过 /api/media/<rootId>/<path> 读文件。
  // 浏览器库不走这条（它的 path 只是目录名，真实路径在 localPath，由 updateMediaRootInfo 校验）。
  if (source === "local") {
    if (!path.isAbsolute(rawPath)) throw new Error("媒体库路径必须是绝对路径。");
    let entryStat;
    try {
      entryStat = await stat(rootPath);
    } catch {
      throw new Error("媒体库路径必须是已存在的目录。");
    }
    if (!entryStat.isDirectory()) throw new Error("媒体库路径必须是已存在的目录。");
  }
  // browser 根的 `path` 就是浏览器目录名（File System Access API 不给盘符），
  // 所以不同盘符下的同名目录会撞在一起：F:\学习资料 与 G:\学习资料 都是 "学习资料"。
  // 客户端只有在用户明确选了“添加为新媒体库”时才带这个开关（它先做过句柄 isSameEntry
  // 证据和用户裁决）；不带开关时保持老口径——同一目录重复提交不该产生第二个库，
  // 否则媒体库会因为一次误点凭空多出一条。
  const allowDuplicatePath = source === "browser" && payload?.allowDuplicatePath === true;
  const config = await readJsonFile(configPath, { server: { port: 3001 }, media: { roots: [] } });
  const media = config.media && typeof config.media === "object" ? config.media : {};
  const roots = Array.isArray(media.roots) ? media.roots : [];
  const normalizedRoots = normalizeMediaRoots(config);
  const existing = allowDuplicatePath ? undefined : normalizedRoots.find((root) => root.path === rootPath);
  const nextRoot = {
    id: existing?.id ?? createMediaRootId(rootPath, normalizedRoots),
    label,
    path: rootPath,
    source,
    ...(existing?.localPath ? { localPath: existing.localPath } : {}),
  };
  const nextRoots = existing
    ? roots.map((root) => {
        if (typeof root?.path !== "string") return root;
        const candidatePath = root?.source === "browser" ? root.path.trim() : path.resolve(root.path);
        return candidatePath === rootPath ? nextRoot : root;
      })
    : [...roots, nextRoot];
  const nextConfig = {
    ...config,
    media: {
      ...media,
      roots: nextRoots,
    },
  };
  await writeJsonFile(configPath, nextConfig);
  return nextRoot;
}

export async function updateMediaRootLocalPath(configPath, payload) {
  const id = typeof payload?.id === "string" ? payload.id.trim() : "";
  const rawLocalPath = typeof payload?.localPath === "string" ? payload.localPath.trim() : "";
  if (!id) throw new Error("Media library id is required.");
  const config = await readJsonFile(configPath, { server: { port: 3001 }, media: { roots: [] } });
  const normalizedRoots = normalizeMediaRoots(config);
  const existing = normalizedRoots.find((root) => root.id === id);
  if (!existing) throw new Error("Unknown media root.");

  try {
    const result = await updateMediaRootInfo(configPath, {
      id,
      label: existing.label,
      serverPath: rawLocalPath,
    });
    return {
      config: result.config,
      mediaRoot: result.mediaRoot,
    };
  } catch (error) {
    if (error instanceof Error && error.message === "本机真实路径必须是绝对路径。") {
      throw new Error("Local media path must be an absolute path.");
    }
    if (error instanceof Error && error.message === "本机真实路径必须是已存在的目录。") {
      throw new Error("Local media path must be an existing directory.");
    }
    throw error;
  }
}

function normalizePathForComparison(value) {
  const resolved = path.resolve(value);
  const root = path.parse(resolved).root;
  const normalized = resolved.length > root.length ? resolved.replace(/[\\/]+$/u, "") : root;
  return process.platform === "win32" ? normalized.toLowerCase() : normalized;
}

function mediaRootPathsEqual(left, right) {
  if (left === right) return true;
  if (!left || !right) return false;
  if (!path.isAbsolute(left) || !path.isAbsolute(right)) return false;
  return normalizePathForComparison(left) === normalizePathForComparison(right);
}

/**
 * 从配置里移除一个影片媒体库。
 *
 * 之前只有"编辑信息"，选错目录或目录被删/改名之后那一行会永久显示
 * "需配置本机路径 / 扫描失败：…"，顶部"N / M 可用"被永久拉低，用户只能手改 config/app.json。
 * 这里只改配置，不动磁盘上的任何文件；播放进度、标签等影片数据也保留
 * （影片 id 里带 mediaRootId，根回来时仍能对得上）。
 */
export async function removeMediaRoot(configPath, payload) {
  const id = typeof payload?.id === "string" ? payload.id.trim() : "";
  if (!id) throw new Error("Media library id is required.");

  const config = await readJsonFile(configPath, { server: { port: 3001 }, media: { roots: [] } });
  const media = config.media && typeof config.media === "object" ? config.media : {};
  const roots = Array.isArray(media.roots) ? media.roots : [];
  const existing = normalizeMediaRoots(config).find((root) => root.id === id);
  if (!existing) throw new Error("Unknown media root.");

  // 按 id 过滤原始条目：normalizeMediaRoots 会丢掉非法条目，下标不一定对得上。
  const nextRoots = roots.filter((root) => (typeof root?.id === "string" ? root.id.trim() : "") !== id);
  const nextConfig = {
    ...config,
    media: {
      ...media,
      roots: nextRoots,
    },
  };
  await writeJsonFile(configPath, nextConfig);
  return { config: nextConfig, mediaRoot: existing };
}

export async function updateMediaRootInfo(configPath, payload) {  const id = typeof payload?.id === "string" ? payload.id.trim() : "";
  const label = typeof payload?.label === "string" ? payload.label.trim() : "";
  const serverPathValue = typeof payload?.serverPath === "string" ? payload.serverPath.trim() : "";
  if (!id) throw new Error("Media library id is required.");
  if (!label) throw new Error("媒体库名称不能为空。");
  if (Array.from(label).length > 80) throw new Error("媒体库名称不能超过 80 个字符。");

  const config = await readJsonFile(configPath, { server: { port: 3001 }, media: { roots: [] } });
  const media = config.media && typeof config.media === "object" ? config.media : {};
  const roots = Array.isArray(media.roots) ? media.roots : [];
  const normalizedRoots = normalizeMediaRoots(config);
  const existing = normalizedRoots.find((root) => root.id === id);
  if (!existing) throw new Error("Unknown media root.");

  let normalizedServerPath = "";
  if (existing.source === "browser" && !serverPathValue) {
    normalizedServerPath = "";
  } else {
    if (!serverPathValue || !path.isAbsolute(serverPathValue)) {
      throw new Error("本机真实路径必须是绝对路径。");
    }
    normalizedServerPath = path.resolve(serverPathValue);
    let entryStat;
    try {
      entryStat = await stat(normalizedServerPath);
    } catch {
      throw new Error("本机真实路径必须是已存在的目录。");
    }
    if (!entryStat.isDirectory()) {
      throw new Error("本机真实路径必须是已存在的目录。");
    }
  }

  if (normalizedServerPath) {
    const conflictingRoot = normalizedRoots.find((root) =>
      root.id !== existing.id && mediaRootPathsEqual(serverPathForRoot(root), normalizedServerPath));
    if (conflictingRoot) {
      throw new Error(`媒体库路径已被“${conflictingRoot.label}”使用。`);
    }
  }

  const rawRoot = roots.find((root) => typeof root?.id === "string" && root.id.trim() === id);
  if (!rawRoot) throw new Error("Unknown media root.");
  const nextRawRoot = {
    ...rawRoot,
    id: existing.id,
    label,
    source: existing.source,
    path: existing.source === "local" ? normalizedServerPath : rawRoot.path,
  };
  if (existing.source === "browser") {
    if (normalizedServerPath) nextRawRoot.localPath = normalizedServerPath;
    else delete nextRawRoot.localPath;
  }

  const nextConfig = {
    ...config,
    media: {
      ...media,
      roots: roots.map((root) => (root === rawRoot ? nextRawRoot : root)),
    },
  };
  await writeJsonFile(configPath, nextConfig);
  const mediaRoot = normalizeMediaRoots(nextConfig).find((root) => root.id === existing.id);
  return {
    config: nextConfig,
    mediaRoot,
    changes: {
      labelChanged: existing.label !== label,
      serverPathChanged: !mediaRootPathsEqual(serverPathForRoot(existing), normalizedServerPath),
      rescanRequired: !mediaRootPathsEqual(serverPathForRoot(existing), normalizedServerPath),
    },
  };
}

function serverPathForRoot(root) {
  if (root.source === "browser") return root.localPath || "";
  return root.path;
}

/** 同一口径给插件层用（播放器「打开所在文件夹」要拿根目录的本机路径）。 */
export function mediaRootServerPath(root) {
  return serverPathForRoot(root);
}

function createGlobalMediaId(rootId, relativePath, size, lastModified) {
  // 格式本体在 shared/mediaIdentity.mjs：客户端生成同一个 id，多一段少一段就是"进度/标签全丢"。
  return createGlobalVideoIdShared(rootId, relativePath, size, lastModified);
}

function createStableFolderId(rootId, relativePath) {
  return `${rootId}|${relativePath || "."}`;
}

function createRootStatus(root, status, overrides = {}) {
  return {
    id: root.id,
    label: root.label,
    source: root.source,
    status,
    videoCount: 0,
    scannedFiles: 0,
    updatedAt: Date.now(),
    scanIssueCount: 0,
    ...overrides,
  };
}

export function createGlobalVideoId(rootId, relativePath, size, lastModified) {
  return createGlobalMediaId(rootId, relativePath, size, lastModified);
}

function createLegacyVideoId(relativePath, size, lastModified) {
  return `${relativePath}|${size}|${lastModified}`;
}

export async function scanMediaRoot(root, options = {}) {
  throwIfScanAborted(options.signal);
  const rootPath = serverPathForRoot(root);
  if (!rootPath || !path.isAbsolute(rootPath)) {
    const result = {
      root,
      status: createRootStatus(root, "needsAccess", {
        error: "需要配置本机绝对路径或重新授权浏览器目录。",
      }),
      videos: [],
      subtitles: [],
      filteredSmallVideos: 0,
      scanIssues: [],
    };
    await options.onRootComplete?.(result, []);
    return result;
  }

  const resolvedRoot = path.resolve(rootPath);
  const videos = [];
  const subtitles = [];
  let scannedFiles = 0;
  let filteredSmallVideos = 0;
  let reusedDirectories = 0;
  let changedDirectories = 0;
  const directoryRecords = [];
  const scanIssues = [];

  function recordIssue(issue) {
    scanIssues.push({
      relativePath: issue.relativePath,
      phase: issue.phase,
      code: issue.code,
      message: issue.message,
      relativeDirectory: issue.relativeDirectory,
    });
  }

  async function walk(directory, segments) {
    // 目录级检查点：大库（几十万文件）靠它才可能被取消，不然用户要等到整轮跑完。
    throwIfScanAborted(options.signal);
    const relativeDirectory = segments.join("/");
    let entries;
    try {
      entries = await readdir(directory, { withFileTypes: true });
    } catch (error) {
      // 目录读不了：单独记一条目录级问题，不让整棵扫描抛错（否则一个坏目录会让整个库变成 error）。
      recordIssue({
        relativePath: relativeDirectory,
        relativeDirectory,
        phase: "readdir",
        code: error?.code || "EUNKNOWN",
        message: error instanceof Error ? error.message : "读取目录失败。",
      });
      return;
    }
    const fileEntryNames = [];
    for (const entry of entries) {
      if (entry.isFile()) fileEntryNames.push(entry.name);
    }
    // 剧照是目录级资产：这个目录里的 extrafanart/ 只有在本目录的影片都同属一部（或同番号多碟）时才算数，
    // 所以先把目录名找出来，真正归属判定留到逐部影片时用 shouldUseFolderArtwork。
    const extraFanartEntry = entries.find(
      (entry) => entry.isDirectory() && isExtraFanartDirectoryName(entry.name),
    );
    let extraFanartNamesPromise = null;
    const loadExtraFanartNames = () => {
      if (!extraFanartEntry) return Promise.resolve([]);
      if (!extraFanartNamesPromise) {
        extraFanartNamesPromise = runWithFileOperationSlot(() =>
          readdir(path.join(directory, extraFanartEntry.name), { withFileTypes: true }))
          .then((items) => collectExtraFanartNames(
            items.filter((item) => item.isFile()).map((item) => item.name),
          ))
          .catch(() => []);
      }
      return extraFanartNamesPromise;
    };
    const fingerprintStatsByName = await statAllFiles(entries, directory);
    const fingerprint = createDirectoryFingerprint(fingerprintStatsByName);
    const cachedDirectory = options.getDirectoryRecord?.(root.id, relativeDirectory);
    if (
      cachedDirectory?.cacheVersion === mediaScanDirectoryCacheVersion
      && cachedDirectory.fingerprint === fingerprint
    ) {
      const cachedVideos = Array.isArray(cachedDirectory.videos) ? cachedDirectory.videos : [];
      const cachedSubtitles = Array.isArray(cachedDirectory.subtitles) ? cachedDirectory.subtitles : [];
      videos.push(...cachedVideos);
      subtitles.push(...cachedSubtitles);
      // 合法为 0 时也要保留（不能用 || 兜底，否则把空目录算成有视频）
      const cachedScannedFiles = typeof cachedDirectory.scannedFiles === "number" ? cachedDirectory.scannedFiles : NaN;
      scannedFiles += Number.isFinite(cachedScannedFiles) ? cachedScannedFiles : cachedVideos.length + cachedSubtitles.length;
      filteredSmallVideos += Number(cachedDirectory.filteredSmallVideos) || 0;
      reusedDirectories += 1;
      // 清单与问题必须跟着缓存记录一起重新提交本轮 runId，
      // 否则 commitMediaScanRoot 会把没重建的清单行当成旧行删掉（幽灵项/丢项）。
      const record = {
        ...cachedDirectory,
        rootId: root.id,
        relativeDirectory,
        fingerprint,
        scanIssues: Array.isArray(cachedDirectory.scanIssues) ? cachedDirectory.scanIssues : [],
      };
      record.scanIssues.forEach(recordIssue);
      directoryRecords.push(record);
      options.onDirectoryScanned?.({ rootId: root.id, relativeDirectory, reused: true, record });
      for (const entry of entries) {
        // 早期任务留下的临时工作目录里全是中间产物（拼接片段、半成品 output.mp4）：
        // 递归进去只会给媒体库添幽灵影片。
        if (entry.isDirectory() && !isMediaTaskArtifactDirectoryName(entry.name)) {
          await walk(path.join(directory, entry.name), [...segments, entry.name]);
        }
      }
      return;
    }

    changedDirectories += 1;
    const directoryVideos = [];
    const directorySubtitles = [];
    const directoryScanIssues = [];
    let directoryScannedFiles = 0;
    let directoryFilteredSmallVideos = 0;
    const findMatchingNfoName = createMatchingNfoNameLookup(fileEntryNames);
    const fileStatsByName = fingerprintStatsByName;
    const collectIssue = (issue) => {
      directoryScanIssues.push(issue);
      recordIssue(issue);
    };
    // 先处理本目录文件、再递归子目录：计数必须是「本目录」口径。
    // 原实现在循环内递归，子目录累加的计数被算进父目录 delta，每条目录记录存的是整棵子树。
    for (const entry of entries) {
      const nextSegments = [...segments, entry.name];
      const entryPath = path.join(directory, entry.name);
      const relativePath = nextSegments.join("/");
      if (entry.isSymbolicLink()) {
        // 不跟随链接遍历，也不作为可删除项：只记一条问题让人知道这里有个链接。
        collectIssue({
          relativePath,
          relativeDirectory,
          phase: "lstat",
          code: "SYMLINK",
          message: "符号链接或 junction，已跳过（不会删除链接本身）。",
        });
        continue;
      }
      if (!entry.isFile()) continue;

      const fileStatResult = fileStatsByName.get(entry.name);
      if (fileStatResult?.error || !fileStatResult?.value) {
        collectIssue({
          relativePath,
          relativeDirectory,
          phase: "stat",
          code: fileStatResult?.error?.code || "EUNKNOWN",
          message: fileStatResult?.error instanceof Error ? fileStatResult.error.message : "无法读取文件状态。",
        });
        continue;
      }
      const fileStat = fileStatResult.value;

      const extension = path.extname(entry.name).toLowerCase();
      // 历史遗留的编辑任务产物（`.片名-edit-<pid>-<ts>.tmp.mp4`）扩展名与正式影片一样，
      // 但绝不能当影片入库：一次服务重启就能给媒体库添一部截断的"影片"。
      const isMediaTaskArtifact = isMediaTaskArtifactName(entry.name);
      const isLibraryCandidate = !isMediaTaskArtifact && (videoExtensions.has(extension) || subtitleExtensions.has(extension));
      // 库看不见的东西（封面/nfo/srt、压缩包、菜单视频…）不入库，也不记任何清单：留一行也不留。
      if (!isLibraryCandidate) continue;

      scannedFiles += 1;
      directoryScannedFiles += 1;
      const lastModified = Math.round(fileStat.mtimeMs);
      if (videoExtensions.has(extension)) {
        if (shouldFilterVideoFile(entry.name, fileStat.size)) {
          filteredSmallVideos += 1;
          directoryFilteredSmallVideos += 1;
          continue;
        }
        const video = {
          id: createGlobalMediaId(root.id, relativePath, fileStat.size, lastModified),
          legacyId: createLegacyVideoId(relativePath, fileStat.size, lastModified),
          name: entry.name,
          relativePath,
          url: encodeMediaUrl(root.id, relativePath),
          size: fileStat.size,
          lastModified,
          mediaRootId: root.id,
          playbackSource: "server",
        };
        const posterName = findVideoArtworkName(entry.name, fileEntryNames, "poster");
        const fanartName = findVideoArtworkName(entry.name, fileEntryNames, "fanart");
        const thumbName = findVideoArtworkName(entry.name, fileEntryNames, "thumb");
        if (posterName) {
          video.posterUrl = encodeMediaUrl(root.id, [...segments, posterName].join("/"));
        }
        if (fanartName) {
          video.fanartUrl = encodeMediaUrl(root.id, [...segments, fanartName].join("/"));
        }
        if (thumbName) {
          video.thumbUrl = encodeMediaUrl(root.id, [...segments, thumbName].join("/"));
        }
        if (extraFanartEntry && shouldUseFolderArtwork(entry.name, fileEntryNames)) {
          const fanartNames = await loadExtraFanartNames();
          if (fanartNames.length) {
            video.fanarts = fanartNames.map((name) => [...segments, extraFanartEntry.name, name].join("/"));
          }
        }
        const nfoName = findMatchingNfoName(entry.name);
        if (nfoName) {
          try {
            const nfoPath = path.join(directory, nfoName);
            const nfoStat = fingerprintStatsByName.get(nfoName)?.value
              ?? await runWithFileOperationSlot(() => stat(nfoPath));
            const parsedNfo = nfoStat.size > maxActorNfoBytes
              ? parseVideoNfoBytes(new Uint8Array(maxActorNfoBytes + 1), nfoName)
              : parseVideoNfoBytes(await runWithFileOperationSlot(() => readFile(nfoPath)), nfoName);
            video.actorHints = parsedNfo.actorHints;
            video.nfoMetadata = parsedNfo.metadata;
          } catch {
            const parsedNfo = parseVideoNfoBytes(new Uint8Array(), nfoName);
            video.actorHints = parsedNfo.actorHints;
            video.nfoMetadata = parsedNfo.metadata;
          }
        }
        if (typeof options.createVideoPlayability === "function") {
          video.playability = await options.createVideoPlayability(root, video, entryPath);
        }
        videos.push(video);
        directoryVideos.push(video);
      } else if (subtitleExtensions.has(extension)) {
        const subtitle = {
          id: createGlobalMediaId(root.id, relativePath, fileStat.size, lastModified),
          legacyId: createLegacyVideoId(relativePath, fileStat.size, lastModified),
          name: entry.name,
          relativePath,
          url: encodeMediaUrl(root.id, relativePath),
          size: fileStat.size,
          lastModified,
          mediaRootId: root.id,
        };
        subtitles.push(subtitle);
        directorySubtitles.push(subtitle);
      }
    }
    const record = {
      cacheVersion: mediaScanDirectoryCacheVersion,
      rootId: root.id,
      relativeDirectory,
      fingerprint,
      videos: directoryVideos,
      subtitles: directorySubtitles,
      scannedFiles: directoryScannedFiles,
      filteredSmallVideos: directoryFilteredSmallVideos,
      scanIssues: directoryScanIssues,
    };
    directoryRecords.push(record);
    options.onDirectoryScanned?.({
      rootId: root.id,
      relativeDirectory,
      reused: false,
      record,
      previous: cachedDirectory ?? null,
    });
    for (const entry of entries) {
      // 同上：编辑任务的临时工作目录不参与递归。
      if (entry.isDirectory() && !isMediaTaskArtifactDirectoryName(entry.name)) {
        await walk(path.join(directory, entry.name), [...segments, entry.name]);
      }
    }
  }

  try {
    await walk(resolvedRoot, []);
    videos.sort(compareRelativePath);
    subtitles.sort(compareRelativePath);
    const result = {
      root,
      status: createRootStatus(root, "ready", {
        videoCount: videos.length,
        scannedFiles,
        reusedDirectories,
        changedDirectories,
        scanIssueCount: scanIssues.length,
      }),
      videos,
      subtitles,
      filteredSmallVideos,
      scanIssues,
    };
    await options.onRootComplete?.(result, directoryRecords);
    return result;
  } catch (error) {
    const result = {
      root,
      status: createRootStatus(root, "error", {
        scannedFiles,
        reusedDirectories,
        changedDirectories,
        scanIssueCount: scanIssues.length,
        error: error instanceof Error ? error.message : "扫描媒体根失败。",
      }),
      videos,
      subtitles,
      filteredSmallVideos,
      scanIssues,
    };
    await options.onRootComplete?.(result, directoryRecords);
    return result;
  }
}

/**
 * 扫描的取消检查点：`AbortSignal` 被触发时抛 AbortError。
 *
 * 大媒体库一轮要跑几十分钟，取消必须能在"根与根之间"和"目录与目录之间"生效；
 * 抛出的错误由调用方区分成"已取消"（不是失败）——审计文档 D-3 / 2.4。
 */
export function throwIfScanAborted(signal) {
  if (!signal?.aborted) return;
  const error = new Error("媒体库扫描已取消。");
  error.name = "AbortError";
  error.code = "ABORT_ERR";
  throw error;
}

export async function scanConfiguredMediaRoots(config, options = {}) {
  throwIfScanAborted(options.signal);
  const roots = normalizeMediaRoots(config);
  const rootsResult = await Promise.all(roots.map(async (root) => {
    throwIfScanAborted(options.signal);
    const result = await scanMediaRoot(root, options);
    // 取消发生在"根与根之间"时，已扫完的根也不再参与汇总：调用方拿到的是异常，不是半套结果。
    throwIfScanAborted(options.signal);
    return result;
  }));
  throwIfScanAborted(options.signal);
  const videos = [];
  const subtitles = [];
  let scannedFiles = 0;
  let filteredSmallVideos = 0;
  const scanIssues = [];
  for (const result of rootsResult) {
    videos.push(...result.videos);
    subtitles.push(...result.subtitles);
    scannedFiles += result.status.scannedFiles;
    filteredSmallVideos += result.filteredSmallVideos;
    scanIssues.push(...(result.scanIssues ?? []));
  }
  return {
    roots: rootsResult,
    videos,
    subtitles,
    scannedFiles,
    filteredSmallVideos,
    scanIssues,
    metadata: {
      id: "global",
      name: "全局媒体库",
      videoCount: videos.length,
      scannedFiles,
      filteredSmallVideos,
      updatedAt: Date.now(),
      mediaRoots: rootsResult.map((result) => result.status),
    },
  };
}

/**
 * 看图库扫描：把目录树整理成「系列 / 章节 / 页」。
 *
 * 立书规则（与 shared/photoBookModel.mjs 的 describePhotoBook 配套，改一处必须同步另一处）：
 * - 深度 0（库根）：只收直属图片成一本书，子目录各自另算；
 * - 深度 1（系列目录）：直属图片自成一章；子目录继续递归；
 * - 深度 2（章节目录）：整棵子树的图片都算这一章——再往下的目录不单独成书，
 *   否则 `系列/第01话/分镜A/` 会变成一本「只有 20 页」的假章节；
 * - 压缩包（.zip/.cbz）在任意深度都自成一章，页来自 ZIP 中央目录。
 *
 * 读不了的压缩包不进相册列表，只记一条 scanIssue：宁可界面上说「这个包读不了」，
 * 也不要塞一本 0 页的空图集让用户点进去看空白。
 */
async function scanPhotoAlbumsRoot(root) {
  const rootPath = serverPathForRoot(root);
  if (!rootPath || !path.isAbsolute(rootPath)) {
    return {
      root,
      status: createRootStatus(root, "needsAccess", {
        error: "需要配置本机绝对路径或重新授权浏览器目录。",
      }),
      albums: [],
    };
  }

  const resolvedRoot = path.resolve(rootPath);
  const albums = [];
  const scanIssues = [];
  let scannedFiles = 0;

  const isDirectoryBookCandidate = (entry) => entry.isDirectory()
    && !entry.name.startsWith(".")
    && !isMediaTaskArtifactDirectoryName(entry.name);

  async function collectDirectImages(entries, directory, segments) {
    const fileStatsByName = await statSupportedFiles(entries, directory, (fileName) => photoExtensions.has(path.extname(fileName).toLowerCase()));
    const images = [];
    let totalSize = 0;
    let updatedAt = 0;
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      if (!photoExtensions.has(path.extname(entry.name).toLowerCase())) continue;
      scannedFiles += 1;
      const fileStatResult = fileStatsByName.get(entry.name);
      if (fileStatResult?.error) throw fileStatResult.error;
      const fileStat = fileStatResult?.value;
      if (!fileStat) continue;
      const lastModified = Math.round(fileStat.mtimeMs);
      totalSize += fileStat.size;
      updatedAt = Math.max(updatedAt, lastModified);
      const relativePath = [...segments, entry.name].join("/");
      images.push({
        id: createGlobalMediaId(root.id, relativePath, fileStat.size, lastModified),
        name: entry.name,
        relativePath,
        url: encodeMediaUrl(root.id, relativePath),
        size: fileStat.size,
        lastModified,
        mediaRootId: root.id,
      });
    }
    images.sort(comparePhotoPageNames);
    return { images, totalSize, updatedAt };
  }

  /** 一次遍历同时收：直属图片、整棵子树的图片、压缩包文件；免得为两种书各扫一遍目录。 */
  async function walkTree(directory, segments) {
    const directoryStat = await stat(directory);
    const entries = await readdir(directory, { withFileTypes: true });
    const direct = await collectDirectImages(entries, directory, segments);
    const subtree = { images: [...direct.images], totalSize: direct.totalSize, updatedAt: direct.updatedAt };
    const archives = [];
    const children = [];

    for (const entry of entries) {
      if (entry.isFile() && isPhotoArchiveName(entry.name)) {
        const archivePath = path.join(directory, entry.name);
        try {
          const archiveStat = await runWithFileOperationSlot(() => stat(archivePath));
          archives.push({ relativePath: [...segments, entry.name].join("/"), absolutePath: archivePath, fileStat: archiveStat });
        } catch (error) {
          scanIssues.push({ path: [...segments, entry.name].join("/"), reason: "读不到这个压缩包：" + (error instanceof Error ? error.message : "未知错误") });
        }
        continue;
      }
      if (!isDirectoryBookCandidate(entry)) continue;
      children.push(await walkTree(path.join(directory, entry.name), [...segments, entry.name]));
    }

    for (const child of children) {
      subtree.images.push(...child.subtree.images);
      subtree.totalSize += child.subtree.totalSize;
      subtree.updatedAt = Math.max(subtree.updatedAt, child.subtree.updatedAt);
      archives.push(...child.archives);
    }
    return { segments, directoryStat, direct, subtree, archives, children };
  }

  function pushAlbum({ relativePath, title, images, totalSize, updatedAt, folderModifiedAt, kind, seriesId, seriesTitle, chapterTitle, archivePath = null }) {
    if (!images.length) return;
    albums.push({
      id: createStableFolderId(root.id, relativePath),
      title,
      relativePath,
      mediaRootId: root.id,
      mediaRootLabel: root.label,
      coverImageUrl: images[0].url,
      imageCount: images.length,
      totalSize,
      updatedAt,
      folderModifiedAt,
      kind,
      seriesId,
      seriesTitle,
      chapterTitle,
      archivePath,
      images: images.map((image, index) => ({ ...image, index })),
    });
  }

  function buildFolderAlbums(node) {
    const depth = node.segments.length;
    // 深度 2 起把整棵子树的图片合成一章；更深的目录不再单独成书（见函数头注释）。
    if (depth <= 2) {
      const pages = depth >= 2 ? node.subtree : node.direct;
      if (pages.images.length) {
        const relativePath = node.segments.join("/");
        const location = describePhotoBook({ rootId: root.id, rootLabel: root.label, relativePath });
        pushAlbum({
          relativePath,
          title: location.chapterTitle,
          images: pages.images,
          totalSize: pages.totalSize,
          updatedAt: pages.updatedAt,
          folderModifiedAt: Math.round(node.directoryStat.mtimeMs),
          kind: "folder",
          seriesId: location.seriesId,
          seriesTitle: location.seriesTitle,
          chapterTitle: location.chapterTitle,
        });
      }
    }
    for (const child of node.children) buildFolderAlbums(child);
  }

  async function pushArchiveAlbum({ relativePath, absolutePath, fileStat }) {
    const location = describePhotoBook({ rootId: root.id, rootLabel: root.label, relativePath });
    try {
      const { entries } = await readZipCentralDirectory(absolutePath);
      const pages = entries
        .filter((entry) => isPhotoPageEntryName(entry.normalizedName))
        .sort((a, b) => comparePhotoPageNames(a.normalizedName, b.normalizedName));
      if (!pages.length) {
        scanIssues.push({ path: relativePath, reason: "压缩包里没有能显示的图片页（只支持 jpg/png/webp/gif/avif/bmp）。" });
        return;
      }
      const lastModified = Math.round(fileStat.mtimeMs);
      let totalSize = 0;
      const images = pages.map((entry) => {
        totalSize += entry.uncompressedSize;
        return {
          id: createGlobalMediaId(root.id, `${relativePath}#${entry.normalizedName}`, entry.uncompressedSize, lastModified),
          name: entry.normalizedName.split("/").at(-1),
          relativePath: `${relativePath}#${entry.normalizedName}`,
          url: encodePhotoArchiveEntryUrl(root.id, relativePath, entry.normalizedName),
          size: entry.uncompressedSize,
          lastModified,
          mediaRootId: root.id,
          archivePath: relativePath,
          archiveEntryName: entry.normalizedName,
        };
      });
      scannedFiles += 1;
      pushAlbum({
        relativePath,
        title: location.chapterTitle || stripPhotoArchiveExtension(relativePath),
        images,
        totalSize,
        updatedAt: lastModified,
        folderModifiedAt: lastModified,
        kind: "archive",
        seriesId: location.seriesId,
        seriesTitle: location.seriesTitle,
        chapterTitle: location.chapterTitle,
        archivePath: relativePath,
      });
    } catch (error) {
      scanIssues.push({ path: relativePath, reason: photoArchiveIssueReason(error) });
    }
  }

  try {
    const tree = await walkTree(resolvedRoot, []);
    buildFolderAlbums(tree);
    for (const archive of tree.archives) await pushArchiveAlbum(archive);
    albums.sort((a, b) => b.updatedAt - a.updatedAt || a.seriesTitle?.localeCompare(b.seriesTitle ?? "", undefined, { numeric: true, sensitivity: "base" }) || compareRelativePath(a, b));
    return {
      root,
      status: createRootStatus(root, "ready", {
        videoCount: albums.length,
        scannedFiles,
        scanIssueCount: scanIssues.length,
        ...(scanIssues.length ? { scanIssues } : {}),
      }),
      albums,
    };
  } catch (error) {
    return {
      root,
      status: createRootStatus(root, "error", {
        scannedFiles,
        scanIssueCount: scanIssues.length,
        ...(scanIssues.length ? { scanIssues } : {}),
        error: error instanceof Error ? error.message : "扫描看图文件夹失败。",
      }),
      albums,
    };
  }
}

/** 压缩包读不了的几种原因翻译成人话；码表本体在 shared/zipArchiveCore.mjs。 */
function photoArchiveIssueReason(error) {
  switch (error?.code) {
    case "encryptedEntry": return "压缩包已加密或设了密码，读不了里面的图。";
    case "unsupportedZip64": return "压缩包用了 ZIP64 结构，当前版本读不了。";
    case "unsupportedMethod": return "压缩包用了不支持的压缩算法，另存为标准 ZIP 再试。";
    case "entryTooLarge":
    case "tooManyEntries": return "压缩包太大或条目太多，超出了看图模式的读取上限。";
    case "missingEntry": return "压缩包内容与目录不一致，文件可能已被改动。";
    default: return "无法识别为有效的 ZIP/CBZ（文件可能损坏，或只是改了后缀名）。";
  }
}

/** 压缩包内单页的读取地址：条目名走查询参数，避免 `/`、`#` 这类字符把路径切坏。 */
function encodePhotoArchiveEntryUrl(rootId, archivePath, entryName) {
  const params = new URLSearchParams({ root: rootId, archive: archivePath, entry: entryName });
  return `/api/photo-albums/archive-entry?${params.toString()}`;
}

export async function scanConfiguredPhotoAlbums(config) {
  const roots = photoAlbumsRootsForConfig(config);
  if (!roots.length) {
    return {
      roots: [],
      albums: [],
      scannedFiles: 0,
      metadata: {
        id: "photo-albums",
        name: "看图",
        albumCount: 0,
        scannedFiles: 0,
        updatedAt: Date.now(),
        mediaRoots: [],
      },
    };
  }
  const rootsResult = await Promise.all(roots.map((root) => scanPhotoAlbumsRoot(root)));
  const albums = [];
  let scannedFiles = 0;
  let scanIssueCount = 0;
  let seriesCount = 0;
  let archiveCount = 0;
  const seriesIds = new Set();
  for (const result of rootsResult) {
    albums.push(...result.albums);
    scannedFiles += result.status.scannedFiles;
    scanIssueCount += result.status.scanIssueCount ?? 0;
    for (const album of result.albums) {
      if (album.kind === "archive") archiveCount += 1;
      if (album.seriesId && !seriesIds.has(album.seriesId)) {
        seriesIds.add(album.seriesId);
        seriesCount += 1;
      }
    }
  }
  return {
    roots: rootsResult,
    albums,
    scannedFiles,
    metadata: {
      id: "photo-albums",
      name: "看图",
      albumCount: albums.length,
      scannedFiles,
      scanIssueCount,
      seriesCount,
      archiveCount,
      updatedAt: Date.now(),
      mediaRoots: rootsResult.map((result) => result.status),
    },
  };
}

export function resolveMediaPath(config, rootId, relativePath, allowedExtensions = mediaExtensions) {
  const root = mediaRootsForPathResolution(config).find((item) => item.id === rootId);
  if (!root) throw new Error("Unknown media root.");
  const rootPath = serverPathForRoot(root);
  if (!rootPath || !path.isAbsolute(rootPath)) {
    throw new Error("Browser media libraries need a configured local absolute path before server file access.");
  }
  if (typeof relativePath !== "string" || !relativePath.trim()) throw new Error("Invalid relative path.");
  const normalizedRelativePath = relativePath.replace(/\\/g, "/");
  if (path.isAbsolute(normalizedRelativePath) || normalizedRelativePath.split("/").includes("..")) {
    throw new Error("Invalid relative path.");
  }
  if (!allowedExtensions.has(path.extname(normalizedRelativePath).toLowerCase())) {
    throw new Error("Unsupported media file.");
  }
  const resolvedRoot = path.resolve(rootPath);
  const resolved = path.resolve(resolvedRoot, normalizedRelativePath);
  const rootWithSeparator = resolvedRoot.endsWith(path.sep) ? resolvedRoot : `${resolvedRoot}${path.sep}`;
  if (resolved !== resolvedRoot && !resolved.startsWith(rootWithSeparator)) {
    throw new Error("Resolved video path is outside the configured media root.");
  }
  return resolved;
}

export function resolveVideoPath(config, rootId, relativePath) {
  try {
    return resolveMediaPath(config, rootId, relativePath, videoExtensions);
  } catch (error) {
    if (error instanceof Error && error.message === "Unsupported media file.") {
      throw new Error("Unsupported video file.");
    }
    throw error;
  }
}

/**
 * 在 `resolveMediaPath` 之上再确认"真实路径确实落在媒体根里"。
 *
 * `resolveMediaPath` 只能做字符串前缀判断，媒体根里的符号链接 / junction 可以指向根外，
 * 于是前缀检查通过、文件却来自根外（审计文档 A-2）。真正打开文件之前必须用 `realpath`
 * 把两侧都解析成真实路径再比一次。
 *
 * 文件本身不存在时（ENOENT）按原样返回：读不到就没有泄漏面，交给调用方沿用原来的
 * "文件不存在"处理，不改变既有状态码。
 */
export async function resolveMediaPathInsideRealRoot(config, rootId, relativePath, allowedExtensions = mediaExtensions) {
  return assertResolvedPathInsideRealRoot(config, rootId, resolveMediaPath(config, rootId, relativePath, allowedExtensions));
}

/** 前面已经解析出绝对路径时（例如要沿用 `resolvePhotoPath` 的错误文案）直接走这一步。 */
export async function assertResolvedPathInsideRealRoot(config, rootId, resolvedPath) {
  const root = mediaRootsForPathResolution(config).find((item) => item.id === rootId);
  if (!root) throw new Error("Unknown media root.");
  const rootPath = serverPathForRoot(root);
  if (!rootPath || !path.isAbsolute(rootPath)) {
    throw new Error("Browser media libraries need a configured local absolute path before server file access.");
  }

  let realRoot;
  try {
    realRoot = await realpath(path.resolve(rootPath));
  } catch (error) {
    if (error?.code === "ENOENT") return resolvedPath;
    throw error;
  }
  let realTarget;
  try {
    realTarget = await realpath(resolvedPath);
  } catch (error) {
    if (error?.code === "ENOENT") return resolvedPath;
    throw error;
  }

  const rootWithSeparator = realRoot.endsWith(path.sep) ? realRoot : `${realRoot}${path.sep}`;
  if (realTarget !== realRoot && !realTarget.startsWith(rootWithSeparator)) {
    throw new Error("Resolved media path is outside the configured media root.");
  }
  return realTarget;
}

const subtitleExtensionPriority = [".srt", ".vtt", ".ass", ".ssa"];
const subtitleFormatByExtension = { ".srt": "srt", ".vtt": "vtt", ".ass": "ass", ".ssa": "ssa" };

async function buildMatchingSubtitleRecord(directory, rootId, relativeDirectory, entry) {
  const subtitleRelativePath = relativeDirectory === "." ? entry.name : `${relativeDirectory}/${entry.name}`;
  const fileStat = await stat(path.join(directory, entry.name));
  const lastModified = Math.round(fileStat.mtimeMs);
  return {
    id: createGlobalMediaId(rootId, subtitleRelativePath, fileStat.size, lastModified),
    name: entry.name,
    relativePath: subtitleRelativePath,
    url: encodeMediaUrl(rootId, subtitleRelativePath),
    size: fileStat.size,
    lastModified,
    mediaRootId: rootId,
    source: "external",
    format: subtitleFormatByExtension[path.extname(entry.name).toLowerCase()] ?? "srt",
  };
}

export async function findMatchingSubtitles(config, rootId, relativePath) {
  const videoPath = resolveVideoPath(config, rootId, relativePath);
  await ensureFileExists(videoPath);
  const directory = path.dirname(videoPath);
  const videoBaseName = path.basename(videoPath, path.extname(videoPath)).toLowerCase();
  const translatedBaseName = `${videoBaseName}-translated`;
  const entries = await readdir(directory, { withFileTypes: true });
  const matched = entries
    .map((entry) => {
      if (!entry.isFile()) return null;
      const extension = path.extname(entry.name).toLowerCase();
      if (!subtitleExtensions.has(extension)) return null;
      const baseName = path.basename(entry.name, extension).toLowerCase();
      const matchPriority = baseName === translatedBaseName ? 0 : baseName === videoBaseName ? 1 : null;
      if (matchPriority === null) return null;
      const extIndex = subtitleExtensionPriority.indexOf(extension);
      return {
        entry,
        matchPriority,
        extensionPriority: extIndex >= 0 ? extIndex : subtitleExtensionPriority.length,
      };
    })
    .filter(Boolean)
    .sort(
      (left, right) =>
        left.matchPriority - right.matchPriority ||
        left.extensionPriority - right.extensionPriority ||
        left.entry.name.localeCompare(right.entry.name),
    );
  if (!matched.length) return [];

  const normalizedVideoPath = relativePath.replace(/\\/g, "/");
  const relativeDirectory = path.posix.dirname(normalizedVideoPath);
  return Promise.all(
    matched.map(({ entry }) => buildMatchingSubtitleRecord(directory, rootId, relativeDirectory, entry)),
  );
}

export async function findTranslatedSubtitle(config, rootId, relativePath) {
  const videoBaseName = path.basename(relativePath, path.extname(relativePath)).toLowerCase();
  const translatedBaseName = `${videoBaseName}-translated`;
  const subtitles = await findMatchingSubtitles(config, rootId, relativePath);
  return (
    subtitles.find((subtitle) => {
      const ext = path.extname(subtitle.name).toLowerCase();
      return path.basename(subtitle.name, ext).toLowerCase() === translatedBaseName;
    }) ?? null
  );
}

/**
 * 将在线下载的字幕保存为影片同目录 `<主干>.<ext>`（不加 `-translated`，不触发系统标签）。
 *
 * 目标文件已存在且未显式允许覆盖时，返回 `{ status: "exists", ... }` 交由前端确认，绝不静默覆盖。
 */
export async function saveVideoSubtitle(
  config,
  { rootId, relativePath, format = "srt", content = "", overwrite = false } = {},
) {
  const normalizedExt = `.${String(format ?? "srt").trim().toLowerCase().replace(/^\./u, "")}`;
  if (!subtitleExtensions.has(normalizedExt)) {
    throw new Error("Unsupported subtitle format.");
  }
  if (typeof content !== "string" || !content.trim()) {
    throw new Error("Subtitle content is empty.");
  }

  const realVideoPath = await resolveMediaPathInsideRealRoot(config, rootId, relativePath, videoExtensions);
  await ensureFileExists(realVideoPath);

  const directory = path.dirname(realVideoPath);
  const videoBaseName = path.basename(realVideoPath, path.extname(realVideoPath));
  const targetFileName = `${videoBaseName}${normalizedExt}`;
  const targetPath = path.join(directory, targetFileName);
  const normalizedVideoPath = String(relativePath ?? "").replace(/\\/gu, "/");
  const relativeDirectory = path.posix.dirname(normalizedVideoPath);
  const targetRelativePath =
    relativeDirectory === "." ? targetFileName : path.posix.join(relativeDirectory, targetFileName);

  let alreadyExists = false;
  try {
    await access(targetPath);
    alreadyExists = true;
  } catch {
    alreadyExists = false;
  }

  if (alreadyExists && !overwrite) {
    return {
      status: "exists",
      existingFileName: targetFileName,
      targetRelativePath,
    };
  }

  await writeFile(targetPath, content, "utf8");
  const subtitle = await buildMatchingSubtitleRecord(directory, rootId, relativeDirectory, { name: targetFileName });
  return {
    status: "saved",
    subtitle,
  };
}

export function resolvePhotoPath(config, rootId, relativePath) {
  try {
    return resolveMediaPath(config, rootId, relativePath, photoExtensions);
  } catch (error) {
    if (error instanceof Error && error.message === "Unsupported media file.") {
      throw new Error("Unsupported photo file.");
    }
    throw error;
  }
}

/**
 * 读压缩包（ZIP/CBZ）里的一页。
 *
 * 三层校验都不能省：库必须是看图库（不能借影片库的 root 读包）、包路径必须落在库根的真实路径里
 * （防符号链接跳出）、条目名必须由 ZIP 中央目录解析得出（条目名是压缩包作者写的，不能直接拼）。
 */
export async function readConfiguredPhotoArchiveEntry(config, { rootId, archivePath, entryName } = {}) {
  if (typeof rootId !== "string" || !rootId.trim()) throw new Error("缺少看图媒体库标识。");
  const isPhotoRoot = photoAlbumsRootsForConfig(config).some((root) => root.id === rootId);
  if (!isPhotoRoot) throw new Error("Unknown photo album root.");
  if (!isPhotoArchiveName(archivePath)) throw new Error("Unsupported photo archive file.");
  if (typeof entryName !== "string" || !entryName.trim()) throw new Error("缺少压缩包条目名。");

  const archiveFilePath = await resolveMediaPathInsideRealRoot(config, rootId, archivePath, new Set(PHOTO_ARCHIVE_EXTENSIONS));
  const archiveStat = await stat(archiveFilePath);
  const buffer = await readZipEntryBuffer(archiveFilePath, entryName);
  return {
    buffer,
    contentType: mediaContentTypeForPath(entryName),
    // 包里条目本身没有稳定时间戳，用「包的 mtime+size + 条目名」做 ETag：换包即换 ETag。
    etag: `"${archiveStat.mtimeMs.toString(36)}-${archiveStat.size.toString(36)}-${hashValue(entryName).slice(0, 12)}"`,
  };
}

export async function deleteConfiguredPhotoAlbum(config, rootId, relativePath) {
  const root = mediaRootsForPathResolution(config).find((item) => item.id === rootId);
  if (!root) throw new Error("Unknown media root.");
  const rootPath = serverPathForRoot(root);
  if (!rootPath || !path.isAbsolute(rootPath)) {
    throw new Error("Browser media libraries need a configured local absolute path before server file access.");
  }

  if (typeof relativePath !== "string") throw new Error("Invalid relative path.");
  const normalizedRelativePath = relativePath.replace(/\\/g, "/");
  const pathParts = normalizedRelativePath.split("/").filter(Boolean);
  if (path.isAbsolute(normalizedRelativePath) || pathParts.some((part) => part === "." || part === "..")) {
    throw new Error("Invalid relative path.");
  }

  const resolvedRoot = path.resolve(rootPath);
  const resolvedAlbumDirectory = path.resolve(resolvedRoot, ...pathParts);
  const rootWithSeparator = resolvedRoot.endsWith(path.sep) ? resolvedRoot : `${resolvedRoot}${path.sep}`;
  if (resolvedAlbumDirectory !== resolvedRoot && !resolvedAlbumDirectory.startsWith(rootWithSeparator)) {
    throw new Error("Resolved photo album path is outside the configured media root.");
  }

  const realRoot = await realpath(resolvedRoot);
  const albumDirectory = await realpath(resolvedAlbumDirectory);
  const realRootWithSeparator = realRoot.endsWith(path.sep) ? realRoot : `${realRoot}${path.sep}`;
  if (albumDirectory !== realRoot && !albumDirectory.startsWith(realRootWithSeparator)) {
    throw new Error("Resolved photo album path is outside the configured media root.");
  }

  const albumStat = await stat(albumDirectory);
  // 压缩包「一本」就是一个文件：删它等于删这一本，不牵扯同目录的兄弟章节。
  if (albumStat.isFile()) {
    if (!isPhotoArchiveName(albumDirectory)) throw new Error("Photo album path is not a directory.");
    await rm(albumDirectory, { force: false });
    return { deletedImages: 0, deletedArchive: true, directoryRemoved: false, directoryRetainedReason: "archive-file" };
  }
  if (!albumStat.isDirectory()) throw new Error("Photo album path is not a directory.");
  const entries = await readdir(albumDirectory, { withFileTypes: true });
  const photoEntries = entries.filter((entry) => entry.isFile() && photoExtensions.has(path.extname(entry.name).toLowerCase()));
  // 文件级有界并发删除，避免大图集逐文件串行 rm
  const deleteConcurrency = Math.min(8, Math.max(1, photoEntries.length));
  let nextDeleteIndex = 0;
  const deleteWorker = async () => {
    while (nextDeleteIndex < photoEntries.length) {
      const entry = photoEntries[nextDeleteIndex];
      nextDeleteIndex += 1;
      await rm(path.join(albumDirectory, entry.name), { force: false });
    }
  };
  await Promise.all(Array.from({ length: deleteConcurrency }, () => deleteWorker()));

  if (albumDirectory === realRoot) {
    return { deletedImages: photoEntries.length, directoryRemoved: false, directoryRetainedReason: "root-directory" };
  }

  try {
    await rmdir(albumDirectory);
    return { deletedImages: photoEntries.length, directoryRemoved: true };
  } catch (error) {
    if (error?.code === "ENOTEMPTY" || error?.code === "EEXIST") {
      return { deletedImages: photoEntries.length, directoryRemoved: false, directoryRetainedReason: "not-empty" };
    }
    if (error?.code === "ENOENT") {
      return { deletedImages: photoEntries.length, directoryRemoved: true };
    }
    throw error;
  }
}

export async function ensureFileExists(filePath) {
  await access(filePath);
}
