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

async function resolveRealPathOrSelf(targetPath, fileSystem) {
  try {
    return await fileSystem.realpath(targetPath);
  } catch {
    return path.resolve(targetPath);
  }
}

export async function deleteVideoWithSidecars({ rootPath, videoPath, fileSystem = defaultFileSystem }) {
  const directory = path.dirname(videoPath);
  const videoName = path.basename(videoPath);

  const entries = await fileSystem.readdir(directory, { withFileTypes: true });
  const fileNames = entries.filter((entry) => entry.isFile()).map((entry) => entry.name);
  const directoryNames = entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  const sidecarNames = collectVideoSidecarFileNames(videoName, fileNames);
  const sidecarDirectoryNames = collectVideoSidecarDirectoryNames(videoName, directoryNames, fileNames);

  await fileSystem.rm(videoPath, { force: false });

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

export async function deleteConfiguredVideo(config, rootId, relativePath) {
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
  return deleteVideoWithSidecars({ rootPath: mediaRootServerPath(root), videoPath: realVideoPath });
}
