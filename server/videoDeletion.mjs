import path from "node:path";
import { readdir, realpath, rm, rmdir } from "node:fs/promises";

import { collectVideoSidecarDirectoryNames, collectVideoSidecarFileNames } from "../src/videoSidecarCore.mjs";
import {
  assertResolvedPathInsideRealRoot,
  ensureFileExists,
  mediaRootServerPath,
  normalizeMediaRoots,
  resolveVideoPath,
} from "./mediaRoots.mjs";

/**
 * 删除磁盘影片时一并清理它的附属文件与空目录。
 *
 * 以前只 `rm` 视频本身：NFO、`-poster.jpg`、字幕全留着，一部一部删完以后媒体根里全是
 * "只剩元数据"的空壳目录。这里按 `src/videoSidecarCore.mjs` 的口径（与浏览器删除共用）
 * 删同目录里属于这部影片的附属文件，再在该目录已经空掉时删目录。
 * `extrafanart/` 剧照目录也在这个口径里：只删目录本身会留下满目录的剧照、让影片目录永远删不掉。
 *
 * 顺序与失败语义：
 * - 先删视频：视频删不掉（被占用）就整个操作报错，不动任何附属文件；
 * - 附属文件逐个尽力删，失败只记进 `failedSidecars`，不把"视频已删掉"变成一次失败提示；
 * - 目录只在**完全空**时删除（`rmdir` 不接受非空），且永远不删媒体根本身。
 */
const defaultFileSystem = { readdir, realpath, rm, rmdir };
const DEFAULT_VIDEO_RM_RETRY_DELAYS_MS = [80, 160, 240, 320, 400];
const RETRYABLE_BUSY_CODES = new Set(["EBUSY", "EPERM", "EACCES"]);

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Windows 上刚中断的 HTTP Range 流、ffmpeg 实时转码或缩略图进程退出后，内核释放文件句柄
 * 常有几十到几百毫秒延迟；遇到瞬时 EBUSY/EPERM 短暂退避重试，避免正在播或刚播完的影片删不掉。
 */
async function removeVideoFileWithRetry(videoPath, fileSystem, retryDelaysMs = DEFAULT_VIDEO_RM_RETRY_DELAYS_MS) {
  let attempt = 0;
  while (true) {
    try {
      await fileSystem.rm(videoPath, { force: false });
      return;
    } catch (error) {
      const code = error?.code;
      if (!RETRYABLE_BUSY_CODES.has(code) || attempt >= retryDelaysMs.length) {
        throw error;
      }
      const delay = retryDelaysMs[attempt];
      attempt += 1;
      if (delay > 0) await sleep(delay);
    }
  }
}

async function resolveRealPathOrSelf(targetPath, fileSystem) {
  try {
    return await fileSystem.realpath(targetPath);
  } catch {
    return path.resolve(targetPath);
  }
}

export async function deleteVideoWithSidecars({
  rootPath,
  videoPath,
  fileSystem = defaultFileSystem,
  retryDelaysMs = DEFAULT_VIDEO_RM_RETRY_DELAYS_MS,
}) {
  const directory = path.dirname(videoPath);
  const videoName = path.basename(videoPath);

  const entries = await fileSystem.readdir(directory, { withFileTypes: true });
  const fileNames = entries.filter((entry) => entry.isFile()).map((entry) => entry.name);
  const directoryNames = entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  const sidecarNames = collectVideoSidecarFileNames(videoName, fileNames);
  const sidecarDirectoryNames = collectVideoSidecarDirectoryNames(videoName, directoryNames, fileNames);

  await removeVideoFileWithRetry(videoPath, fileSystem, retryDelaysMs);

  const deletedSidecars = [];
  const failedSidecars = [];
  for (const name of sidecarNames) {
    try {
      await fileSystem.rm(path.join(directory, name), { force: true });
      deletedSidecars.push(name);
    } catch (error) {
      failedSidecars.push({ name, reason: error instanceof Error ? error.message : "删除失败" });
    }
  }

  // 剧照目录（`extrafanart/`）整个删掉：只清目录本身的话，里面的剧照会把影片目录顶成非空，
  // 于是"删完一部影片还剩个只有剧照的空壳目录"。归属口径在 videoSidecarCore，同样只尽力删。
  const deletedSidecarDirectories = [];
  for (const name of sidecarDirectoryNames) {
    try {
      await fileSystem.rm(path.join(directory, name), { recursive: true, force: true });
      deletedSidecarDirectories.push(name);
    } catch (error) {
      failedSidecars.push({ name: `${name}/`, reason: error instanceof Error ? error.message : "删除失败" });
    }
  }

  const baseResult = { deleted: true, deletedSidecars, deletedSidecarDirectories, failedSidecars };
  const realDirectory = await resolveRealPathOrSelf(directory, fileSystem);
  const realRoot = await resolveRealPathOrSelf(rootPath, fileSystem);
  if (realDirectory === realRoot) {
    return { ...baseResult, directoryRemoved: false, directoryRetainedReason: "root-directory" };
  }

  try {
    await fileSystem.rmdir(directory);
    return { ...baseResult, directoryRemoved: true };
  } catch (error) {
    if (error?.code === "ENOENT") {
      return { ...baseResult, directoryRemoved: true };
    }
    if (error?.code === "ENOTEMPTY" || error?.code === "EEXIST") {
      return { ...baseResult, directoryRemoved: false, directoryRetainedReason: "not-empty" };
    }
    // Windows 上目录被资源管理器占着时是 EPERM/EBUSY：目录留着，不让"视频已删掉"变成失败。
    return {
      ...baseResult,
      directoryRemoved: false,
      directoryRetainedReason: error?.code === "EPERM" || error?.code === "EBUSY" ? "in-use" : "rmdir-failed",
    };
  }
}

export async function deleteConfiguredVideo(config, rootId, relativePath, { beforeDeleteVideo } = {}) {
  const root = normalizeMediaRoots(config).find((item) => item.id === rootId);
  if (!root) throw new Error("Unknown media root.");

  const videoPath = resolveVideoPath(config, rootId, relativePath);
  try {
    await ensureFileExists(videoPath);
  } catch (error) {
    if (error?.code === "ENOENT") return { deleted: false, missing: true };
    throw error;
  }

  // 先确认真实路径仍在媒体根内（媒体根里的 junction/软链可以指到根外），再删。
  const realVideoPath = await assertResolvedPathInsideRealRoot(config, rootId, videoPath);
  await beforeDeleteVideo?.({ videoPath, realVideoPath });
  return deleteVideoWithSidecars({ rootPath: mediaRootServerPath(root), videoPath: realVideoPath });
}
