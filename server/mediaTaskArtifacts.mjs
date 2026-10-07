/**
 * 影片处理任务（马赛克修复 / 剪辑拼接）写在**源片目录**里的临时产物：命名规则的纯逻辑
 * 在 `src/mediaTaskArtifactNames.mjs`（客户端清理分类也要用同一份口径），
 * 这里只补上"路径"和"清扫"这半边——名字里带 pid，服务重启后要靠它判断
 * 「这条残留是死进程留下的」还是「另一个实例（dev server / preview / 正在跑的同名任务）
 * 还在写」——判断错了就会删掉别人正在用的文件。
 *
 * 之前 montage/lada 各自拼字符串，扫描侧又不认识这些名字，于是中断一次就会在媒体库目录里
 * 留下 `.片名-edit-<pid>-<时间戳>.tmp.mp4` 和 `.片名-lada-<随机串>/`：
 * 前者超过 50MB 会被当成正式影片入库，后者会被递归扫进去，`output.mp4` 直接变成幽灵影片。
 */
import { readdir, rm, stat } from "node:fs/promises";
import path from "node:path";

import {
  isMediaTaskArtifactDirectoryName,
  isMediaTaskArtifactName,
  ladaTemporaryDirectoryNamePrefix,
  montageTemporaryBaseName,
  parseMediaTaskArtifactName,
} from "../src/mediaTaskArtifactNames.mjs";

export { isMediaTaskArtifactDirectoryName, isMediaTaskArtifactName, parseMediaTaskArtifactName };

function videoStem(sourcePath) {
  return path.parse(typeof sourcePath === "string" ? sourcePath : "").name;
}

/** 剪辑临时文件的主体名（不含扩展名）：`.片名-edit-<pid>-<时间戳>.tmp`。 */
export function createMontageTemporaryBaseName(sourcePath, { pid = process.pid, timestamp = Date.now() } = {}) {
  return montageTemporaryBaseName(videoStem(sourcePath), { pid, timestamp });
}

/** 剪辑临时文件全路径；无损转封装还会在它后面再挂一个 `.ffconcat` 脚本。 */
export function createMontageTemporaryPath(sourcePath, { extension = "", pid = process.pid, timestamp = Date.now() } = {}) {
  return path.join(path.dirname(sourcePath), `${createMontageTemporaryBaseName(sourcePath, { pid, timestamp })}${extension}`);
}

/** 马赛克修复的临时工作目录前缀（交给 `mkdtemp` 再补随机后缀）。 */
export function createLadaTemporaryDirectoryPrefix(sourcePath, { pid = process.pid } = {}) {
  return path.join(path.dirname(sourcePath), ladaTemporaryDirectoryNamePrefix(videoStem(sourcePath), { pid }));
}

/**
 * 删除任务自己的工作目录。
 *
 * Windows 上子进程刚被 `taskkill` 掉时，它写过的文件还可能被占用几百毫秒，直接 `rm` 会报
 * `EBUSY: resource busy or locked`，一次失败就把上 GB 的半成品永远留在媒体库目录里
 * （实测：取消一次修复就留下 1.1GB 的 `work/output.tmp.mp4`）。
 * 所以这里必须重试，并把"还是删不掉"作为返回值交给调用方写进任务状态，而不是吞掉。
 */
export async function removeMediaTaskDirectory(directory, { rmImpl = rm, maxRetries = 10, retryDelay = 300 } = {}) {
  const target = typeof directory === "string" ? directory.trim() : "";
  if (!target) return { removed: false, message: "" };
  try {
    await rmImpl(target, { recursive: true, force: true, maxRetries, retryDelay });
    return { removed: true, message: "" };
  } catch (error) {
    return {
      removed: false,
      message: error instanceof Error ? error.message : "清理任务临时目录失败。",
    };
  }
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
