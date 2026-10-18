import { extractFilenameAvid, normalizeAvidKey } from "./videoAvidCore.mjs";

/**
 * 影片被外部工具（Amane / 资源管理器）改名或移动后，把旧扫描结果和新扫描结果对起来。
 *
 * 只看“旧路径消失 + 新路径出现”的差集；路径没变的影片不参与。
 * 主键是 `番号 + 文件大小`；同一番号同一大小有多个候选时再用时长收窄。
 * 仍然不唯一就返回 ambiguous，让调用方决定（默认不迁移，避免把标签/进度挂错片）。
 */

function normalizeRelativePath(value) {
  return String(value ?? "")
    .replace(/\\/gu, "/")
    .replace(/^\.\//u, "")
    .normalize("NFC")
    .toLowerCase();
}

export function createMovedVideoMatchKey(video) {
  const sourceName = typeof video?.name === "string" && video.name
    ? video.name
    : String(video?.relativePath ?? "").split("/").pop() ?? "";
  const avid = normalizeAvidKey(extractFilenameAvid(sourceName));
  const size = Number(video?.size);
  if (!avid || !Number.isFinite(size) || size <= 0) return null;
  return `${avid}|${size}`;
}

function createDurationKey(video) {
  const duration = Number(video?.duration);
  if (!Number.isFinite(duration) || duration <= 0) return "";
  return String(Math.round(duration));
}

function groupByKey(videos, keyFactory) {
  const groups = new Map();
  for (const video of videos) {
    const key = keyFactory(video);
    if (!key) continue;
    const group = groups.get(key);
    if (group) group.push(video);
    else groups.set(key, [video]);
  }
  return groups;
}

export function reconcileMovedVideos({ previousVideos, nextVideos }) {
  const previous = Array.isArray(previousVideos) ? previousVideos : [];
  const next = Array.isArray(nextVideos) ? nextVideos : [];
  const previousByPath = new Map(previous.map((video) => [normalizeRelativePath(video?.relativePath), video]));
  const nextByPath = new Map(next.map((video) => [normalizeRelativePath(video?.relativePath), video]));

  const removed = previous.filter((video) => !nextByPath.has(normalizeRelativePath(video?.relativePath)));
  const added = next.filter((video) => !previousByPath.has(normalizeRelativePath(video?.relativePath)));

  const pairs = [];
  const ambiguous = [];
  const pairedOld = new Set();
  const pairedNew = new Set();

  const takePair = (oldVideo, newVideo) => {
    if (pairedOld.has(oldVideo) || pairedNew.has(newVideo)) return;
    pairedOld.add(oldVideo);
    pairedNew.add(newVideo);
    pairs.push({ oldVideo, newVideo });
  };

  const oldGroups = groupByKey(removed, createMovedVideoMatchKey);
  const newGroups = groupByKey(added, createMovedVideoMatchKey);

  for (const [key, oldGroup] of oldGroups) {
    const newGroup = newGroups.get(key);
    if (!newGroup) continue;
    if (oldGroup.length === 1 && newGroup.length === 1) {
      takePair(oldGroup[0], newGroup[0]);
      continue;
    }

    // 同番号 + 同大小有多个候选：用时长再分一次。
    const oldByDuration = groupByKey(oldGroup.filter((video) => !pairedOld.has(video)), createDurationKey);
    const newByDuration = groupByKey(newGroup.filter((video) => !pairedNew.has(video)), createDurationKey);
    for (const [durationKey, durationOldGroup] of oldByDuration) {
      if (!durationKey) continue;
      const durationNewGroup = newByDuration.get(durationKey);
      if (!durationNewGroup) continue;
      if (durationOldGroup.length === 1 && durationNewGroup.length === 1) {
        takePair(durationOldGroup[0], durationNewGroup[0]);
      }
    }

    const remainingOld = oldGroup.filter((video) => !pairedOld.has(video));
    const remainingNew = newGroup.filter((video) => !pairedNew.has(video));
    if (remainingOld.length || remainingNew.length) {
      ambiguous.push({ key, oldVideos: remainingOld, newVideos: remainingNew });
    }
  }

  return {
    pairs,
    ambiguous,
    removed: removed.filter((video) => !pairedOld.has(video)),
    added: added.filter((video) => !pairedNew.has(video)),
  };
}
