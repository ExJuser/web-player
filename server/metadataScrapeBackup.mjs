import { copyFile, mkdir, readdir, rm, stat } from "node:fs/promises";
import path from "node:path";

import { hashValue } from "./hashUtils.mjs";
import { PHOTO_EXTENSIONS } from "../shared/mediaConstants.mjs";

/**
 * 重新刮削前备份同目录的 NFO / 海报 / 剧照。
 *
 * 只保留最近一次：备份目录按 `rootId + relativePath` 哈希，重建前先删旧目录。
 * 备份失败不应阻断刮削（用户已经确认过覆盖），但调用方要记录原因。
 */

function sidecarNames(videoName) {
  const dotIndex = videoName.lastIndexOf(".");
  const baseName = dotIndex >= 0 ? videoName.slice(0, dotIndex) : videoName;
  const names = new Set([`${baseName}.nfo`.toLowerCase()]);
  for (const extension of PHOTO_EXTENSIONS) {
    for (const suffix of ["poster", "fanart", "thumb"]) {
      names.add(`${baseName}-${suffix}${extension}`.toLowerCase());
    }
    names.add(`poster${extension}`.toLowerCase());
    names.add(`fanart${extension}`.toLowerCase());
    names.add(`thumb${extension}`.toLowerCase());
    names.add(`folder${extension}`.toLowerCase());
  }
  return names;
}

export function createMetadataBackupDir({ backupRoot, rootId, relativePath }) {
  const key = hashValue(`${rootId}|${relativePath.replace(/\\/gu, "/").toLowerCase()}`);
  return path.join(backupRoot, key);
}

export async function backupVideoSidecars({
  rootPath,
  relativePath,
  rootId,
  backupRoot,
  fs = { copyFile, mkdir, readdir, rm, stat },
} = {}) {
  const normalizedRoot = path.resolve(String(rootPath ?? ""));
  const normalizedRelative = String(relativePath ?? "").replace(/\\/gu, "/");
  if (!normalizedRoot || !normalizedRelative || normalizedRelative.split("/").includes("..")) {
    throw new Error("无效的影片路径。");
  }
  const videoPath = path.resolve(normalizedRoot, normalizedRelative);
  if (videoPath !== normalizedRoot && !videoPath.startsWith(`${normalizedRoot}${path.sep}`)) {
    throw new Error("影片路径不在媒体库内。");
  }

  const directory = path.dirname(videoPath);
  const entries = await fs.readdir(directory, { withFileTypes: true });
  const wanted = sidecarNames(path.basename(videoPath));
  const files = entries
    .filter((entry) => entry.isFile() && wanted.has(entry.name.toLowerCase()))
    .map((entry) => entry.name);
  if (!files.length) return { backupDir: "", files: [] };

  const backupDir = createMetadataBackupDir({ backupRoot, rootId, relativePath: normalizedRelative });
  await fs.rm(backupDir, { recursive: true, force: true });
  await fs.mkdir(backupDir, { recursive: true });
  const copied = [];
  for (const fileName of files) {
    const source = path.join(directory, fileName);
    const target = path.join(backupDir, fileName);
    const sourceStat = await fs.stat(source);
    if (!sourceStat.isFile() || sourceStat.size <= 0) continue;
    await fs.copyFile(source, target);
    copied.push(fileName);
  }
  return { backupDir: copied.length ? backupDir : "", files: copied };
}
