/**
 * 早期版本「马赛克修复 / 剪辑拼接」写在**源片目录**里的临时产物：命名规则在
 * `src/mediaTaskArtifactNames.mjs`（客户端清理分类也要用同一份口径），这里只保留识别与清扫。
 *
 * 生成功能已经移除，但历史残留可能还在：带 pid 的名字让服务重启后能判断
 * 「这条残留是死进程留下的」还是「另一个实例还在写」——判断错了就会删掉别人正在用的文件。
 *
 * 不认这些名字的后果：`.片名-edit-<pid>-<时间戳>.tmp.mp4` 超过 50MB 会被当成正式影片入库，
 * `.片名-lada-<随机串>/` 会被递归扫进去，`output.mp4` 直接变成幽灵影片。
 */
import { readdir, rm, stat } from "node:fs/promises";
import path from "node:path";

import {
  isMediaTaskArtifactDirectoryName,
  isMediaTaskArtifactName,
  parseMediaTaskArtifactName,
} from "../src/mediaTaskArtifactNames.mjs";

export { isMediaTaskArtifactDirectoryName, isMediaTaskArtifactName, parseMediaTaskArtifactName };

function videoStem(sourcePath) {
  return path.parse(typeof sourcePath === "string" ? sourcePath : "").name;
}

export function isProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM 说明进程存在但没有权限发信号，仍然算"活着"。
    return error?.code === "EPERM";
  }
}

/**
 * 清扫某个源片目录里、属于这条任务的残留产物。
 *
 * 只处理片名完全一致的产物；pid 还活着的直接跳过（另一个实例在写）。
 * 删除失败（残留进程仍占着文件）不抛错，交给调用方写进任务状态里让用户看见。
 */
export async function sweepMediaTaskArtifacts(sourcePath, {
  readdirImpl = readdir,
  rmImpl = rm,
  statImpl = stat,
  isProcessAliveImpl = isProcessAlive,
  now = () => Date.now(),
  // 没有 pid 的旧产物无法判断归属，只有明显"放旧了"才敢删。
  staleUnattributedAgeMs = 60_000,
} = {}) {
  const removed = [];
  const failed = [];
  const kept = [];
  const source = typeof sourcePath === "string" ? sourcePath.trim() : "";
  const stem = videoStem(source);
  if (!source || !stem) return { removed, failed, kept };

  const directory = path.dirname(source);
  let entries;
  try {
    entries = await readdirImpl(directory, { withFileTypes: true });
  } catch {
    // 目录读不到（媒体库离线/已被移除）：留给下一次启动，不算失败。
    return { removed, failed, kept };
  }

  for (const entry of entries) {
    const artifact = parseMediaTaskArtifactName(entry.name);
    if (!artifact || artifact.stem !== stem) continue;
    if (artifact.type === "montage" && !entry.isFile()) continue;
    if (artifact.type === "lada" && !entry.isDirectory()) continue;

    const fullPath = path.join(directory, entry.name);
    if (artifact.pid && isProcessAliveImpl(artifact.pid)) {
      kept.push(fullPath);
      continue;
    }
    if (!artifact.pid) {
      const info = await statImpl(fullPath).catch(() => null);
      const ageMs = info ? now() - Number(info.mtimeMs) : Number.POSITIVE_INFINITY;
      if (ageMs < staleUnattributedAgeMs) {
        kept.push(fullPath);
        continue;
      }
    }

    try {
      await rmImpl(fullPath, artifact.type === "lada"
        ? { recursive: true, force: true, maxRetries: 3 }
        : { force: true });
      removed.push(fullPath);
    } catch (error) {
      failed.push({ path: fullPath, message: error instanceof Error ? error.message : "清理残留临时产物失败。" });
    }
  }

  return { removed, failed, kept };
}

/** 清扫结果转成能写进任务状态的一句话；没有残留返回空串。 */
export function describeMediaTaskArtifactSweep({ removed = [], failed = [], kept = [] } = {}) {
  const parts = [];
  if (removed.length) parts.push(`已清理 ${removed.length} 个残留临时产物`);
  if (failed.length) {
    // 带上文件名：清理失败（残留进程还占着文件）时用户得知道去哪个目录找它。
    parts.push(`${failed.length} 个残留临时产物清理失败（${path.basename(failed[0]?.path ?? "")}：${failed[0]?.message ?? "原因未知"}）`);
  }
  if (kept.length) parts.push(`${kept.length} 个残留临时产物仍在被其他进程使用`);
  return parts.join("；");
}
