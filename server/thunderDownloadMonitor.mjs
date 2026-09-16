import { DatabaseSync } from "node:sqlite";
import { access, stat } from "node:fs/promises";
import path from "node:path";

import { isVideoFileEligibleForLibrary, normalizeMediaRoots } from "./mediaRoots.mjs";
import { matchDownloadAgainstLibrary } from "./downloadLibraryMatch.mjs";

const DEFAULT_TASK_DB_PATHS = [
  String.raw`D:\Thunder Network\Thunder\Profiles\TaskDb.dat`,
  String.raw`C:\Thunder Network\Thunder\Profiles\TaskDb.dat`,
];
const THUNDER_COMPLETED_STATUS = 8;
const THUNDER_ACTIVE_STATUS = 5;
const THUNDER_PAUSED_STATUSES = new Set([3, 6]);
const THUNDER_FAILED_STATUSES = new Set([7, 9, 10]);
const THUNDER_TEMP_SUFFIX = /\.bt\.xltd$/iu;
const MIN_SPEED_SAMPLE_INTERVAL_MS = 800;
const STABLE_FILE_SAMPLE_INTERVAL_MS = 3_000;
const MISSING_COMPLETED_FILE_TIMEOUT_MS = 30_000;
const SMALL_NUMBER_EPSILON = 0.000001;

function finiteNonNegative(value) {
  const numeric = Number(value);
  return Number.isFinite(numeric) && numeric >= 0 ? numeric : 0;
}

function normalizeBytes(value) {
  const numeric = Number(value);
  return Number.isFinite(numeric) && numeric > 0 ? numeric : 0;
}

export function cleanThunderString(value) {
  return typeof value === "string" ? value.replace(/\0/gu, "").trim() : "";
}

function looksLikeAbsolutePath(value) {
  return path.isAbsolute(value) || /^[A-Za-z]:[\\/]/u.test(value) || /^[/\\]/u.test(value);
}

export function normalizeThunderRelativePath(...parts) {
  const normalizedParts = parts
    .map(cleanThunderString)
    .filter(Boolean)
    .map((part) => part.replace(/\\/gu, "/"));
  if (!normalizedParts.length) return "";
  if (normalizedParts.some((part) => looksLikeAbsolutePath(part))) return "";
  const segments = normalizedParts.flatMap((part) => part.split("/").filter(Boolean));
  if (!segments.length || segments.some((segment) => segment === "." || segment === "..")) return "";
  return segments.join("/");
}

function normalizedPath(value) {
  const resolved = path.resolve(value);
  const root = path.parse(resolved).root;
  const withoutTrailingSeparator = resolved.length > root.length ? resolved.replace(/[\\/]+$/u, "") : root;
  return process.platform === "win32" ? withoutTrailingSeparator.toLowerCase() : withoutTrailingSeparator;
}

function isPathWithinRoot(candidatePath, rootPath) {
  const candidate = normalizedPath(candidatePath);
  const root = normalizedPath(rootPath);
  if (candidate === root) return true;
  const separator = root.endsWith(path.sep) ? "" : path.sep;
  return candidate.startsWith(`${root}${separator}`);
}

function serverPathForRoot(root) {
  if (root?.source === "browser") return cleanThunderString(root.localPath);
  return cleanThunderString(root?.path);
}

function readableRoots(roots) {
  return (Array.isArray(roots) ? roots : [])
    .map((root) => {
      const rootPath = serverPathForRoot(root);
      if (!root?.id || !rootPath || !path.isAbsolute(rootPath)) return null;
      return { ...root, rootPath: path.resolve(rootPath) };
    })
    .filter(Boolean)
    .sort((left, right) => right.rootPath.length - left.rootPath.length);
}

export function findOwningMediaRoot(filePath, roots) {
  const resolvedFilePath = path.resolve(filePath);
  const matchingRoot = readableRoots(roots).find((root) => isPathWithinRoot(resolvedFilePath, root.rootPath));
  if (!matchingRoot) return null;
  const relativePath = path.relative(matchingRoot.rootPath, resolvedFilePath).replace(/\\/gu, "/");
  if (!relativePath || relativePath.split("/").some((segment) => segment === "..")) return null;
  return { root: matchingRoot, relativePath };
}

function stripThunderTempSuffix(value) {
  return value.replace(THUNDER_TEMP_SUFFIX, "");
}

function createCandidatePath(savePath, filePath, fileName) {
  const relativePath = normalizeThunderRelativePath(filePath, fileName);
  if (!relativePath || !path.isAbsolute(savePath)) return null;
  const cleanRelativePath = stripThunderTempSuffix(relativePath);
  if (!cleanRelativePath) return null;
  return path.resolve(savePath, ...cleanRelativePath.split("/"));
}

export function mapThunderTaskState({ status, receivedBytes = 0, totalBytes = 0, failureCode = 0, paused = false } = {}) {
  const normalizedStatus = Number(status);
  if (failureCode || THUNDER_FAILED_STATUSES.has(normalizedStatus)) return "failed";
  if (paused || THUNDER_PAUSED_STATUSES.has(normalizedStatus)) return "paused";
  if (normalizedStatus === THUNDER_ACTIVE_STATUS || receivedBytes > 0) return "downloading";
  if (normalizedStatus === THUNDER_COMPLETED_STATUS) return "finishing";
  if (totalBytes <= 0 || receivedBytes <= 0) return "queued";
  return "downloading";
}

function createSpeedSampler() {
  const samples = new Map();
  return {
    sample(id, receivedBytes, sampledAt, state, totalBytes = 0) {
      const currentBytes = finiteNonNegative(receivedBytes);
      const previous = samples.get(id);
      if (
        !previous
        || sampledAt - previous.sampledAt < MIN_SPEED_SAMPLE_INTERVAL_MS
        || currentBytes < previous.receivedBytes
        || state === "paused"
        || state === "queued"
      ) {
        samples.set(id, { receivedBytes: currentBytes, sampledAt, smoothedSpeed: previous?.smoothedSpeed ?? null });
        return { speedBytesPerSecond: null, etaSeconds: null };
      }
      const elapsedSeconds = (sampledAt - previous.sampledAt) / 1000;
      const rawSpeed = Math.max(0, currentBytes - previous.receivedBytes) / elapsedSeconds;
      if (rawSpeed <= 0) {
        samples.set(id, { receivedBytes: currentBytes, sampledAt, smoothedSpeed: previous.smoothedSpeed ?? null });
        return { speedBytesPerSecond: null, etaSeconds: null };
      }
      const smoothedSpeed = previous.smoothedSpeed == null
        ? rawSpeed
        : 0.65 * previous.smoothedSpeed + 0.35 * rawSpeed;
      samples.set(id, { receivedBytes: currentBytes, sampledAt, smoothedSpeed });
      const normalizedTotalBytes = finiteNonNegative(totalBytes);
      const etaSeconds = normalizedTotalBytes > currentBytes ? (normalizedTotalBytes - currentBytes) / smoothedSpeed : null;
      return { speedBytesPerSecond: smoothedSpeed, etaSeconds: etaSeconds == null ? null : Math.max(0, etaSeconds) };
    },
    clearMissing(ids) {
      const availableIds = new Set(ids);
      samples.forEach((_, id) => {
        if (!availableIds.has(id)) samples.delete(id);
      });
    },
  };
}

function createStableFileTracker() {
  const candidates = new Map();
  return {
    get(id) {
      return candidates.get(id);
    },
    set(id, value) {
      candidates.set(id, value);
    },
    delete(id) {
      candidates.delete(id);
    },
    values() {
      return candidates.values();
    },
  };
}

/**
 * 「库里是不是已经有这部片」按下载条目只判一次。
 *
 * 用户的需求是「下载时不会主动去检查是否已经入库」，所以判定的时机就是任务出现的那一刻；
 * 之后每 2 秒重算一遍既没有新信息，代价却不小（全库索引 + 逐条体积比对）。
 * 结果按条目 id 记住，任务从迅雷列表里消失后再清掉——同一个任务被重新添加时会重新判定。
 */
function createDuplicateCheckCache() {
  const results = new Map();
  return {
    get(id) {
      return results.get(id);
    },
    set(id, value) {
      results.set(id, value);
    },
    /** 丢掉已经不在迅雷任务列表里的条目，避免长跑之后无限增长。 */
    prune(activePrefixes) {
      results.forEach((_, id) => {
        if (!activePrefixes.some((prefix) => id.startsWith(prefix))) results.delete(id);
      });
    },
  };
}

function createSchemaError() {
  const error = new Error("Thunder task database schema is unsupported.");
  error.code = "THUNDER_UNSUPPORTED_SCHEMA";
  return error;
}

function validateSchema(database) {
  const tables = new Set(
    database.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all()
      .map((row) => cleanThunderString(row.name).toLowerCase()),
  );
  if (!tables.has("taskbase") || !tables.has("btfile")) throw createSchemaError();
}

async function defaultTaskDbPathResolver() {
  for (const candidate of DEFAULT_TASK_DB_PATHS) {
    try {
      await access(candidate);
      return candidate;
    } catch {
      // Probe only known Thunder locations; an unavailable location is not an error.
    }
  }
  return null;
}

function classifyReadError(error) {
  if (error?.code === "THUNDER_UNSUPPORTED_SCHEMA" || /no such (?:table|column)/iu.test(error?.message ?? "")) {
    return "unsupportedSchema";
  }
  return "notReadable";
}

function safeTaskId(value) {
  const numeric = Number(value);
  return Number.isSafeInteger(numeric) && numeric >= 0 ? numeric : null;
}

function safeFileIndex(value) {
  const numeric = Number(value);
  return Number.isSafeInteger(numeric) && numeric >= 0 ? numeric : 0;
}

function createResponse(available, items, updatedAt, error) {
  return {
    provider: "thunder",
    available,
    items,
    updatedAt,
    ...(error ? { error } : {}),
  };
}

export function createThunderDownloadMonitor({
  databaseFactory = (databasePath) => new DatabaseSync(databasePath, { readOnly: true }),
  taskDbPathResolver = defaultTaskDbPathResolver,
  statFile = stat,
  now = () => Date.now(),
  logger = console,
  onCompleted = async () => {},
  /**
   * 每次采样时提供当前的库内影片索引（`server/downloadLibraryMatch.mjs` 的
   * `buildLibraryVideoIndex` 结果）。返回 null/空索引表示"查不了"，此时不提示也不缓存，
   * 等媒体库扫描缓存可读之后下一次采样再判——不能把"读不到库"当成"库里没有"。
   */
  getLibraryVideoIndex = () => null,
} = {}) {
  const speedSampler = createSpeedSampler();
  const stableFileTracker = createStableFileTracker();
  const confirmedIds = new Set();
  const duplicateChecks = createDuplicateCheckCache();

  async function confirmCompletedCandidate(candidate, sampledAt) {
    const tracker = stableFileTracker.get(candidate.id) ?? {
      ...candidate,
      firstCompletedAt: sampledAt,
      lastObservedPath: candidate.finalPath,
      stableSince: sampledAt,
      lastSize: null,
      lastMtimeMs: null,
      stableSamples: 0,
    };
    const finalPath = candidate.finalPath;
    let finalStat = null;
    let statError = null;
    try {
      finalStat = await statFile(finalPath);
    } catch (error) {
      statError = error;
    }
    const eligible = finalStat ? isVideoFileEligibleForLibrary(candidate.relativePath, finalStat.size) : false;
    if (!finalStat || !eligible) {
      // 文件还没就绪，或者落盘文件不符合入库规则。这里绝不能满 30 秒就把它标成"已确认"：
      // 那样任务行会无声消失、媒体库也不会刷新，文件稍后真的出现也再不会被接进来
      // （用户看到的就是"下载完成了，任务列表没影，媒体库里也没有"）。
      // 所以超时后只把状态升级为"未能确认"，保留 tracker 继续等，并把原因交给界面显示。
      const waitedMs = sampledAt - tracker.firstCompletedAt;
      const notice = waitedMs >= MISSING_COMPLETED_FILE_TIMEOUT_MS
        ? {
          code: !finalStat
            ? (statError && statError.code !== "ENOENT" ? "unreadable" : "missing")
            : "ineligible",
          path: finalPath,
          sizeBytes: finalStat ? finalStat.size : null,
        }
        : null;
      stableFileTracker.set(candidate.id, {
        ...tracker,
        lastObservedPath: finalPath,
        stableSince: sampledAt,
        lastSize: null,
        lastMtimeMs: null,
        stableSamples: 0,
        notice,
      });
      return { status: notice ? "unconfirmed" : "pending", notice };
    }
    const unchanged = tracker.lastObservedPath === finalPath
      && tracker.lastSize === finalStat.size
      && tracker.lastMtimeMs === finalStat.mtimeMs;
    const stableSince = unchanged ? tracker.stableSince : sampledAt;
    const nextTracker = {
      ...tracker,
      lastObservedPath: finalPath,
      stableSince,
      lastSize: finalStat.size,
      lastMtimeMs: finalStat.mtimeMs,
      stableSamples: unchanged && sampledAt - stableSince >= STABLE_FILE_SAMPLE_INTERVAL_MS ? 2 : 1,
    };
    stableFileTracker.set(candidate.id, nextTracker);
    if (nextTracker.stableSamples < 2) return { status: "pending", notice: null };
    stableFileTracker.delete(candidate.id);
    await onCompleted(candidate.rootId);
    confirmedIds.add(candidate.id);
    return { status: "confirmed", notice: null };
  }

  async function listMediaDownloads({ roots = [], sampledAt = now() } = {}) {
    const normalizedRoots = normalizeMediaRoots({ media: { roots } });
    const readable = readableRoots(normalizedRoots);
    if (!readable.length) return createResponse(false, [], sampledAt);

    let databasePath;
    try {
      databasePath = await taskDbPathResolver();
    } catch (error) {
      logger.warn?.("Thunder task monitor path lookup failed.", error?.code ?? "unknown");
      return createResponse(false, [], sampledAt, "notReadable");
    }
    if (!databasePath) return createResponse(false, [], sampledAt, "notInstalled");

    let database;
    try {
      database = databaseFactory(databasePath);
      validateSchema(database);
      const taskRows = database.prepare(
        "SELECT TaskId, Type, Status, SavePath, TotalReceiveValidSize, ResourceSize, CompletionTime, Name FROM TaskBase",
      ).all();
      const taskIds = taskRows.map((row) => safeTaskId(row.TaskId)).filter((taskId) => taskId !== null);
      const btRows = taskIds.length
        ? database.prepare(
          `SELECT BtTaskId, FileIndex, Status, Download, FilePath, FileName, FileSize, ReceivedSize
           FROM BtFile WHERE BtTaskId IN (${taskIds.map(() => "?").join(",")})`,
        ).all(...taskIds)
        : [];
      const btFilesByTaskId = new Map();
      btRows.forEach((row) => {
        const taskId = safeTaskId(row.BtTaskId);
        if (taskId === null) return;
        const files = btFilesByTaskId.get(taskId) ?? [];
        files.push(row);
        btFilesByTaskId.set(taskId, files);
      });

      const items = [];
      const activeIds = [];
      const completedCandidates = [];
      // 库内影片索引在一次采样里只建一次（全库几万部时逐条目重建会明显拖慢轮询）。
      // 读不到索引时保持 null：这一轮不判定也不缓存，等缓存可读之后再说。
      let libraryVideoIndex = null;
      let libraryVideoIndexLoaded = false;
      const loadLibraryVideoIndex = () => {
        if (libraryVideoIndexLoaded) return libraryVideoIndex;
        libraryVideoIndexLoaded = true;
        try {
          const index = getLibraryVideoIndex();
          libraryVideoIndex = index && index.size > 0 ? index : null;
        } catch (error) {
          logger.warn?.("Thunder download library lookup failed.", error?.code ?? "unknown");
          libraryVideoIndex = null;
        }
        return libraryVideoIndex;
      };
      const resolveLibraryMatch = (id, displayName, downloadBytes) => {
        const cached = duplicateChecks.get(id);
        if (cached !== undefined) return cached;
        const index = loadLibraryVideoIndex();
        if (!index) return null;
        const match = matchDownloadAgainstLibrary({ displayName, downloadBytes }, index);
        duplicateChecks.set(id, match);
        return match;
      };
      for (const taskRow of taskRows) {
        const taskId = safeTaskId(taskRow.TaskId);
        const savePath = cleanThunderString(taskRow.SavePath);
        if (taskId === null || !savePath || !path.isAbsolute(savePath)) continue;
        const btFiles = btFilesByTaskId.get(taskId) ?? [];
        const candidates = btFiles.length
          ? btFiles
            .filter((row) => Number(row.Download) === 1)
            .map((row) => ({
              fileIndex: safeFileIndex(row.FileIndex),
              filePath: row.FilePath,
              fileName: row.FileName,
              totalBytes: normalizeBytes(row.FileSize),
              receivedBytes: Math.min(normalizeBytes(row.ReceivedSize), normalizeBytes(row.FileSize) || normalizeBytes(row.ReceivedSize)),
              status: row.Status,
            }))
          : [{
            fileIndex: 0,
            filePath: "",
            fileName: taskRow.Name,
            totalBytes: normalizeBytes(taskRow.ResourceSize),
            receivedBytes: Math.min(normalizeBytes(taskRow.TotalReceiveValidSize), normalizeBytes(taskRow.ResourceSize) || normalizeBytes(taskRow.TotalReceiveValidSize)),
            status: taskRow.Status,
          }];

        const selectedVideoCandidates = candidates.filter((candidate) => {
          const relativeName = normalizeThunderRelativePath(candidate.filePath, candidate.fileName);
          return relativeName && isVideoFileEligibleForLibrary(stripThunderTempSuffix(relativeName), candidate.totalBytes || null);
        });
        const allSelectedVideoFilesComplete = selectedVideoCandidates.length > 0
          && selectedVideoCandidates.every((candidate) => candidate.totalBytes > 0 && candidate.receivedBytes >= candidate.totalBytes - SMALL_NUMBER_EPSILON);
        const taskComplete = finiteNonNegative(taskRow.CompletionTime) > 0
          || Number(taskRow.Status) === THUNDER_COMPLETED_STATUS
          || allSelectedVideoFilesComplete;
        for (const candidate of selectedVideoCandidates) {
          const id = `thunder:${taskId}:${candidate.fileIndex}`;
          if (confirmedIds.has(id)) continue;
          let finalPath = createCandidatePath(savePath, candidate.filePath, candidate.fileName);
          if (!finalPath) continue;
          // BT 的 FilePath 可能不包含迅雷按任务名创建的顶层目录。
          const taskRelativePath = btFiles.length
            ? normalizeThunderRelativePath(taskRow.Name, candidate.filePath)
            : "";
          const taskDirectoryPath = taskRelativePath
            ? createCandidatePath(savePath, taskRelativePath, candidate.fileName)
            : null;
          if (taskDirectoryPath && taskDirectoryPath !== finalPath) {
            try {
              await statFile(finalPath);
            } catch (error) {
              if (error?.code === "ENOENT") {
                try {
                  await statFile(taskDirectoryPath);
                  finalPath = taskDirectoryPath;
                } catch {
                  // 两种路径均未就绪时继续等待，不遍历媒体库猜测文件位置。
                }
              }
            }
          }
          const ownership = findOwningMediaRoot(finalPath, readable);
          if (!ownership) continue;
          const totalBytes = candidate.totalBytes;
          const receivedBytes = Math.min(candidate.receivedBytes, totalBytes || candidate.receivedBytes);
          const state = mapThunderTaskState({
            status: candidate.status ?? taskRow.Status,
            receivedBytes,
            totalBytes,
          });
          const isComplete = taskComplete || (totalBytes > 0 && receivedBytes >= totalBytes - SMALL_NUMBER_EPSILON);
          const displayName = path.posix.basename(ownership.relativePath);
          // 「库里已经有同名影片」的判定在任务出现后的第一次采样就完成，之后沿用同一结果。
          // 用任务的**最终体积**（totalBytes）而不是已下载字节：刚建立的任务已下载为 0，
          // 拿它比会永远显示"比库里那份小得多"。
          const libraryMatch = resolveLibraryMatch(id, displayName, totalBytes);
          const commonCandidate = {
            id,
            rootId: ownership.root.id,
            finalPath,
            relativePath: ownership.relativePath,
          };
          if (isComplete) {
            completedCandidates.push(commonCandidate);
            const confirmation = await confirmCompletedCandidate(commonCandidate, sampledAt);
            if (confirmation.status === "confirmed") continue;
            items.push({
              id,
              provider: "thunder",
              mediaRootId: ownership.root.id,
              relativePath: ownership.relativePath,
              displayName,
              // 超时仍未确认的条目不再丢弃，而是明确标成"未能确认文件"并继续等待：
              // 行留在列表里、原因可读，文件稍后到位仍会被接进来。
              state: confirmation.status === "unconfirmed" ? "unconfirmed" : "finishing",
              receivedBytes,
              totalBytes,
              progress: totalBytes > 0 ? 1 : null,
              speedBytesPerSecond: null,
              etaSeconds: null,
              ...(confirmation.notice ? { notice: confirmation.notice } : {}),
              ...(libraryMatch ? { libraryMatch } : {}),
              updatedAt: sampledAt,
            });
            activeIds.push(id);
            continue;
          }
          const speed = speedSampler.sample(id, receivedBytes, sampledAt, state, totalBytes);
          // 失败行要说清"文件到底在不在盘上"：这是能确认的事实，也是用户唯一能据以行动的线索。
          // 不去猜迅雷内部的 failureCode 含义（各版本列都可能不存在），只带上原始状态码供参考。
          let existingFileSizeBytes = null;
          if (state === "failed") {
            try {
              const failedStat = await statFile(finalPath);
              existingFileSizeBytes = normalizeBytes(failedStat?.size);
            } catch {
              existingFileSizeBytes = null;
            }
          }
          items.push({
            id,
            provider: "thunder",
            mediaRootId: ownership.root.id,
            relativePath: ownership.relativePath,
            displayName,
            state,
            receivedBytes,
            totalBytes,
            progress: totalBytes > 0 ? Math.min(1, receivedBytes / totalBytes) : null,
            speedBytesPerSecond: speed.speedBytesPerSecond,
            etaSeconds: state === "downloading" ? speed.etaSeconds : null,
            ...(state === "failed" ? {
              failureStatus: Number(candidate.status ?? taskRow.Status) || 0,
              existingFileSizeBytes,
            } : {}),
            ...(libraryMatch ? { libraryMatch } : {}),
            updatedAt: sampledAt,
          });
          activeIds.push(id);
        }
      }
      speedSampler.clearMissing(activeIds);
      const completedIds = new Set(completedCandidates.map((candidate) => candidate.id));
      for (const candidate of stableFileTracker.values()) {
        if (completedIds.has(candidate.id)) continue;
        await confirmCompletedCandidate(candidate, sampledAt);
      }
      const observedIds = new Set(
        taskRows.map((row) => safeTaskId(row.TaskId)).filter((taskId) => taskId !== null).map((taskId) => `thunder:${taskId}:`),
      );
      confirmedIds.forEach((id) => {
        if (!Array.from(observedIds).some((prefix) => id.startsWith(prefix))) confirmedIds.delete(id);
      });
      duplicateChecks.prune([...observedIds]);
      return createResponse(true, items.sort((left, right) => left.displayName.localeCompare(right.displayName)), sampledAt);
    } catch (error) {
      const errorType = classifyReadError(error);
      logger.warn?.("Thunder task monitor read failed.", error?.code ?? errorType, error?.message ?? "Unknown error");
      return createResponse(false, [], sampledAt, errorType);
    } finally {
      try {
        database?.close?.();
      } catch {
        // Closing a short-lived read-only connection is best effort.
      }
    }
  }

  /**
   * 未完成下载任务的「最终文件路径」集合，以及监控本身是否可信。
   *
   * 库外文件清理需要它做两件事：把 `<库>/<目录>/<文件>.bt.xltd` 这类下载器临时文件
   * 和进行中的任务对上号，并在读不到任务库时 **fail closed**（不把"没查到任务"
   * 当成"任务已结束"）。这里只复用同一张任务库的读取口径，不做完成确认、不写任何状态。
   */
  async function listActiveTaskPaths({ roots = [], sampledAt = now() } = {}) {
    const normalizedRoots = normalizeMediaRoots({ media: { roots } });
    const readable = readableRoots(normalizedRoots);
    if (!readable.length) return { readable: false, provider: "thunder", reason: "noRoots", paths: [], sampledAt };

    let databasePath;
    try {
      databasePath = await taskDbPathResolver();
    } catch (error) {
      logger.warn?.("Thunder task monitor path lookup failed.", error?.code ?? "unknown");
      return { readable: false, provider: "thunder", reason: "notReadable", paths: [], sampledAt };
    }
    if (!databasePath) return { readable: false, provider: "thunder", reason: "notInstalled", paths: [], sampledAt };

    let database;
    try {
      database = databaseFactory(databasePath);
      validateSchema(database);
      const taskRows = database
        .prepare("SELECT TaskId, Type, Status, SavePath, TotalReceiveValidSize, ResourceSize, CompletionTime, Name FROM TaskBase")
        .all();
      const taskIds = taskRows.map((row) => safeTaskId(row.TaskId)).filter((taskId) => taskId !== null);
      const btRows = taskIds.length
        ? database.prepare(
          `SELECT BtTaskId, FileIndex, Status, Download, FilePath, FileName, FileSize, ReceivedSize
           FROM BtFile WHERE BtTaskId IN (${taskIds.map(() => "?").join(",")})`,
        ).all(...taskIds)
        : [];
      const btFilesByTaskId = new Map();
      btRows.forEach((row) => {
        const taskId = safeTaskId(row.BtTaskId);
        if (taskId === null) return;
        const files = btFilesByTaskId.get(taskId) ?? [];
        files.push(row);
        btFilesByTaskId.set(taskId, files);
      });

      const paths = new Set();
      for (const taskRow of taskRows) {
        const taskId = safeTaskId(taskRow.TaskId);
        const savePath = cleanThunderString(taskRow.SavePath);
        if (taskId === null || !savePath || !path.isAbsolute(savePath)) continue;
        const taskComplete = finiteNonNegative(taskRow.CompletionTime) > 0
          || Number(taskRow.Status) === THUNDER_COMPLETED_STATUS;
        if (taskComplete) continue;
        const btFiles = btFilesByTaskId.get(taskId) ?? [];
        const candidates = btFiles.length
          ? btFiles.filter((row) => Number(row.Download) === 1)
          : [{ FilePath: "", FileName: taskRow.Name }];
        for (const candidate of candidates) {
          const relativePath = normalizeThunderRelativePath(candidate.FilePath, candidate.FileName);
          if (!relativePath) continue;
          const finalPath = createCandidatePath(savePath, candidate.FilePath, candidate.FileName);
          if (!finalPath) continue;
          const ownership = findOwningMediaRoot(finalPath, readable);
          if (!ownership) continue;
          // 盘上的临时文件带 `.bt.xltd` 尾巴，这里存的是去掉尾巴的最终路径，调用方按前缀匹配。
          paths.add(finalPath.toLowerCase());
        }
      }
      return { readable: true, provider: "thunder", reason: null, paths: [...paths], sampledAt };
    } catch (error) {
      const errorType = classifyReadError(error);
      logger.warn?.("Thunder task monitor read failed.", error?.code ?? errorType, error?.message ?? "Unknown error");
      return { readable: false, provider: "thunder", reason: errorType, paths: [], sampledAt };
    } finally {
      try {
        database?.close?.();
      } catch {
        // Closing a short-lived read-only connection is best effort.
      }
    }
  }

  return { listMediaDownloads, listActiveTaskPaths };
}

export { defaultTaskDbPathResolver };
