import { baseNameWithoutExtension } from "./videoAvidCore.mjs";

export type MediaPathVideo = {
  relativePath: string;
  mediaRootId?: string;
};

// 口径搬到前后端共用的 videoAvidCore.mjs（服务端判番号也要按扩展名去尾巴），
// 这里继续导出同一个函数，避免出现第二份实现。
export { baseNameWithoutExtension };

export function directoryPartsOf(path: string) {
  return path.replace(/\\/g, "/").split("/").filter(Boolean).slice(0, -1);
}

export type MediaRootPathFields = {
  /** browser 源是浏览器给的目录名，local 源才是服务端扫描用的绝对路径。 */
  path?: string;
  localPath?: string;
  source?: "browser" | "local";
};

/**
 * 媒体库根目录在**本机磁盘**上的绝对路径：browser 源在 `localPath` 上，local 源的 `path`
 * 本身就是要给 ffmpeg / 文件管理器用的绝对路径。拿不到时统一返回 `null`。
 *
 * 「打开所在文件夹」的可用性、播放列表里的完整路径都按这一份口径判断：
 * 各写一份就会出现"local 源明明有路径却按 browser 的字段找 `localPath`，按钮永远是灰的"。
 */
export function localRootPathForMediaRoot(root: MediaRootPathFields | null | undefined): string | null {
  if (!root) return null;
  const value = root.source === "browser" ? root.localPath : root.path;
  const trimmed = typeof value === "string" ? value.trim() : "";
  return trimmed || null;
}

export function joinLocalFilePath(rootPath: string | undefined | null, relativePath: string): string | null {
  if (!rootPath) return null;
  const root = rootPath.replace(/[\\/]+$/u, "");
  const relative = relativePath.replace(/^[\\/]+/u, "");
  if (!relative) return root;
  const separator = root.includes("\\") ? "\\" : "/";
  return `${root}${separator}${relative}`;
}

export function fallbackMediaRootLabelForVideo(video: MediaPathVideo) {
  return video.mediaRootId ?? directoryPartsOf(video.relativePath)[0] ?? "临时媒体";
}

export type MediaRootDisplayInput = MediaRootPathFields & {
  id: string;
  label: string;
};

export type MediaRootDisplayInfo = {
  label: string;
  /** 仅同名媒体库生成的短区分标签（优先盘符，同盘冲突时展开目录或完整路径，最后序号兜底）。 */
  disambiguator: string | null;
  /** 单行展示文案：不重名时为 `label`，重名时为 `label · disambiguator`。 */
  displayLabel: string;
  /** 悬停提示用的完整路径或目录名。 */
  tooltip: string | null;
};

function trimTrailingSeparators(value: string): string {
  // 保留根目录本身（如 "E:\\" 或 "/"），只去掉普通路径末尾多余分隔符。
  if (/^[a-zA-Z]:[\\/]+$/u.test(value)) return `${value[0].toUpperCase()}:\\`;
  if (/^\/+$/u.test(value)) return "/";
  return value.replace(/[\\/]+$/u, "");
}

function extractDriveOrMountRoot(localPath: string): string | null {
  const driveMatch = /^([a-zA-Z]):(?:[\\/]|$)/u.exec(localPath);
  if (driveMatch) return `${driveMatch[1].toUpperCase()}:`;

  const uncMatch = /^\\\\([^\\/]+)\\([^\\/]+)/u.exec(localPath);
  if (uncMatch) return `\\\\${uncMatch[1]}\\${uncMatch[2]}`;

  if (localPath.startsWith("/")) {
    const parts = localPath.split("/").filter(Boolean);
    if (!parts.length) return "/";
    if (parts.length >= 2 && /^(?:Volumes|mnt|media|run)$/iu.test(parts[0])) {
      return `/${parts[0]}/${parts[1]}`;
    }
    return `/${parts[0]}`;
  }
  return null;
}

function extractCompactPathHint(localPath: string): string | null {
  const cleaned = trimTrailingSeparators(localPath);
  const driveMatch = /^([a-zA-Z]):[\\/](.+)$/u.exec(cleaned);
  if (driveMatch) {
    const drive = `${driveMatch[1].toUpperCase()}:`;
    const segments = driveMatch[2].split(/[\\/]+/u).filter(Boolean);
    if (!segments.length) return drive;
    if (segments.length === 1) return `${drive}\\${segments[0]}`;
    return `${drive}\\…\\${segments[segments.length - 1]}`;
  }

  const root = extractDriveOrMountRoot(cleaned);
  if (root && cleaned !== root) {
    const rest = cleaned.slice(root.length).replace(/^[\\/]+/u, "");
    const segments = rest.split(/[\\/]+/u).filter(Boolean);
    if (segments.length === 1) {
      const sep = cleaned.includes("\\") ? "\\" : "/";
      return `${root}${sep}${segments[0]}`;
    }
    if (segments.length > 1) {
      const sep = cleaned.includes("\\") ? "\\" : "/";
      return `${root}${sep}…${sep}${segments[segments.length - 1]}`;
    }
  }
  return cleaned || null;
}

function normalizeDisplayKey(value: string | null | undefined): string {
  return (value ?? "").trim().toLocaleLowerCase();
}

function findCollidingIndices(candidates: ReadonlyArray<string | null>, indices: readonly number[]): number[] {
  const counts = new Map<string, number>();
  indices.forEach((index) => {
    const key = normalizeDisplayKey(candidates[index]);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  });
  return indices.filter((index) => {
    const key = normalizeDisplayKey(candidates[index]);
    return !key || (counts.get(key) ?? 0) > 1;
  });
}

/**
 * 为媒体库列表生成可区分同名库的展示信息：
 * - 名称唯一时保持原 `label`，不增加视觉噪音；
 * - 同名媒体库优先补盘符（如 `E:`），同盘冲突时再逐级展开目录名、完整路径，仍无法区分则用 `#1/#2` 兜底。
 */
export function buildMediaRootDisplayMap(
  roots: readonly MediaRootDisplayInput[],
): Map<string, MediaRootDisplayInfo> {
  const result = new Map<string, MediaRootDisplayInfo>();
  const groups = new Map<string, MediaRootDisplayInput[]>();

  roots.forEach((root) => {
    const key = normalizeDisplayKey(root.label);
    const list = groups.get(key);
    if (list) list.push(root);
    else groups.set(key, [root]);
  });

  groups.forEach((group) => {
    if (group.length <= 1) {
      const root = group[0];
      if (!root) return;
      const tooltip = localRootPathForMediaRoot(root) ?? (root.path?.trim() || null);
      result.set(root.id, {
        label: root.label,
        disambiguator: null,
        displayLabel: root.label,
        tooltip,
      });
      return;
    }

    const localPaths = group.map((root) => localRootPathForMediaRoot(root));
    const rawPaths = group.map((root) => root.path?.trim() || null);

    // 第 1 层：盘符/挂载点；无本机路径时若浏览器目录名不同于 label 则用目录名。
    const disambiguators: Array<string | null> = group.map((root, index) => {
      const localPath = localPaths[index];
      if (localPath) return extractDriveOrMountRoot(localPath);
      const rawPath = rawPaths[index];
      if (rawPath && normalizeDisplayKey(rawPath) !== normalizeDisplayKey(root.label)) {
        return rawPath;
      }
      return null;
    });

    const allIndices = group.map((_, index) => index);

    // 第 2 层：对仍冲突或缺失的项，展开到"盘符\末级目录"。
    const level2Targets = findCollidingIndices(disambiguators, allIndices);
    level2Targets.forEach((index) => {
      const localPath = localPaths[index];
      if (localPath) {
        disambiguators[index] = extractCompactPathHint(localPath);
      }
    });

    // 第 3 层：仍冲突则展开完整本机路径（或原 path）。
    const level3Targets = findCollidingIndices(disambiguators, allIndices);
    level3Targets.forEach((index) => {
      const localPath = localPaths[index];
      if (localPath) {
        disambiguators[index] = trimTrailingSeparators(localPath);
      } else if (rawPaths[index] && normalizeDisplayKey(rawPaths[index]) !== normalizeDisplayKey(group[index].label)) {
        disambiguators[index] = rawPaths[index];
      }
    });

    // 第 4 层：极端兜底，确保同名组内没有任何两个选项长得完全一样。
    const level4Targets = findCollidingIndices(disambiguators, allIndices);
    if (level4Targets.length) {
      const seenPerKey = new Map<string, number>();
      level4Targets.forEach((index) => {
        const current = disambiguators[index];
        const key = normalizeDisplayKey(current);
        const seq = (seenPerKey.get(key) ?? 0) + 1;
        seenPerKey.set(key, seq);
        disambiguators[index] = current ? `${current} #${seq}` : `#${seq}`;
      });
    }

    group.forEach((root, index) => {
      const disambiguator = disambiguators[index];
      const tooltip = localPaths[index] ?? rawPaths[index];
      result.set(root.id, {
        label: root.label,
        disambiguator,
        displayLabel: disambiguator ? `${root.label} · ${disambiguator}` : root.label,
        tooltip,
      });
    });
  });

  return result;
}
