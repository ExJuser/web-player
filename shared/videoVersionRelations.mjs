/**
 * 影片版本关系（原版 / 剪辑版 / 修复版）的推断与合并 —— 单一实现（审计文档 C-3 / D-B6）。
 *
 * 这套算法以前在 `src/videoVersionRelations.ts` 与 `server/videoVersionRelations.mjs` 各写一份
 * （11 个同名函数，只靠注释与一组"两边跑同一份断言"的测试维持同步——那种测试只能证明
 * "两边一致"，两侧同时写错时不报）。分组 id 会落库并出现在播放列表徽标上，两侧算不出同一个值
 * 就是"同一次扫描前后端各看到一套版本分组"。
 *
 * 合并时的取值口径（两处原本不同的地方，这里各取一个）：
 * - **返回结果按 id 排序**：取客户端行为。徽标编号用的是数组下标（`groupIndex + 1`），
 *   服务端的 Map 插入顺序会随扫描顺序变化，客户端的显式排序才是稳定的那一个。
 * - **持久化分组先归一化**：取服务端行为（校验 id 形态、role、sequence、confidence，
 *   按 videoId 去重、重算 sourceVideoId）。客户端此前信任入参，靠"服务端已经归一过"活着。
 *
 * 纯 JS、不依赖框架与 `node:` 内置模块。
 */

import { fnv1aBase36 } from "./hashUtils.mjs";

export const videoVersionRoleRank = { original: 0, edit: 1, restored: 2 };
export const videoVersionConfidenceRank = { inferred: 0, explicit: 1, manual: 2 };

const groupIdPattern = /^[A-Za-z0-9._~-]{1,240}$/;

export function normalizeVideoVersionPath(value) {
  return String(value ?? "").replaceAll("\\", "/").normalize("NFKC").toLocaleLowerCase();
}

export function splitVideoVersionStem(fileName) {
  const text = String(fileName ?? "");
  const extensionIndex = text.lastIndexOf(".");
  return extensionIndex > 0 ? text.slice(0, extensionIndex) : text;
}

export function getVideoVersionParentPath(relativePath) {
  const normalized = normalizeVideoVersionPath(relativePath);
  const separatorIndex = normalized.lastIndexOf("/");
  return separatorIndex >= 0 ? normalized.slice(0, separatorIndex) : "";
}

/**
 * 解析文件名里的版本后缀；不是版本文件返回 `null`。
 * `kind` 与 `role` 目前一致（客户端用它分类播放列表分组，服务端只看 role）。
 */
export function parseVideoVersion(fileName) {
  const stem = splitVideoVersionStem(fileName);
  const restoredMatch = stem.match(/^(.*?)\.restored(?:-(\d+))?$/i);
  if (restoredMatch?.[1]) {
    const restorationSource = restoredMatch[1].replace(/\.highlights$/i, "");
    const sourceEditMatch = restorationSource.match(/^(.*?)-edit(?:-(\d+))?$/i);
    return {
      baseName: sourceEditMatch?.[1] || restorationSource,
      kind: "restored",
      role: "restored",
      sequence: Number(restoredMatch[2] || 1),
    };
  }
  const editMatch = stem.match(/^(.*?)-edit(?:-(\d+))?$/i);
  if (editMatch?.[1]) {
    return { baseName: editMatch[1], kind: "edit", role: "edit", sequence: Number(editMatch[2] || 1) };
  }
  return null;
}

function hashGroupKey(mediaRootId, parentPath, baseName) {
  return `vvg-${fnv1aBase36([mediaRootId ?? "", parentPath, normalizeVideoVersionPath(baseName)].join("\u0000"))}`;
}

export function createVideoVersionRelationGroupId(video, baseName = splitVideoVersionStem(video?.name)) {
  return hashGroupKey(video?.mediaRootId, getVideoVersionParentPath(video?.relativePath ?? ""), baseName);
}

/** 组内成员顺序：原版 → 剪辑版 → 修复版，同角色按 sequence，再按 videoId。 */
export function compareVideoVersionRelationMembers(left, right) {
  return videoVersionRoleRank[left.role] - videoVersionRoleRank[right.role]
    || left.sequence - right.sequence
    || left.videoId.localeCompare(right.videoId);
}

function normalizeMember(member) {
  if (!member || typeof member.videoId !== "string" || !member.videoId.trim()) return null;
  if (!Object.hasOwn(videoVersionRoleRank, member.role)) return null;
  const source = ["generated", "filename", "manual"].includes(member.source) ? member.source : "manual";
  return {
    videoId: member.videoId,
    role: member.role,
    sequence: Math.max(1, Math.floor(Number(member.sequence) || 1)),
    source,
  };
}

/** 归一化一个持久化的版本关系组；不符合形态返回 `null`。 */
export function normalizeVideoVersionRelationGroup(group, fallbackId = "") {
  const id = typeof group?.id === "string" && groupIdPattern.test(group.id) ? group.id : fallbackId;
  if (!id || !Array.isArray(group?.members)) return null;
  const membersByVideoId = new Map();
  group.members.forEach((member) => {
    const normalized = normalizeMember(member);
    if (normalized) membersByVideoId.set(normalized.videoId, normalized);
  });
  const members = Array.from(membersByVideoId.values()).sort(compareVideoVersionRelationMembers);
  if (!members.length) return null;
  const confidence = Object.hasOwn(videoVersionConfidenceRank, group.confidence) ? group.confidence : "inferred";
  const sourceVideoId = typeof group.sourceVideoId === "string"
    && members.some((member) => member.videoId === group.sourceVideoId && member.role === "original")
    ? group.sourceVideoId
    : members.find((member) => member.role === "original")?.videoId ?? null;
  return {
    id,
    sourceVideoId,
    members,
    confidence,
    createdAt: Number(group.createdAt) || Date.now(),
    updatedAt: Number(group.updatedAt) || Date.now(),
  };
}

function createMemberEntry(videoId, role, sequence, source = "filename") {
  return { videoId, role, sequence: Math.max(1, Math.floor(Number(sequence)) || 1), source };
}

function rootBaseKey(video, baseName) {
  return [video.mediaRootId ?? "", normalizeVideoVersionPath(baseName)].join("\u0000");
}

function duplicateGroupKeyByVideoId(crossFolderDuplicateGroups) {
  const duplicateKeyByVideoId = new Map();
  for (const group of Array.isArray(crossFolderDuplicateGroups) ? crossFolderDuplicateGroups : []) {
    if (!group?.id || !Array.isArray(group.videos) || group.videos.length < 2) continue;
    for (const video of group.videos) {
      if (!video || typeof video.id !== "string" || !video.id || duplicateKeyByVideoId.has(video.id)) continue;
      duplicateKeyByVideoId.set(video.id, group.id);
    }
  }
  return duplicateKeyByVideoId;
}

/**
 * 跨目录回接只在重复检测已把两者归入同一重复组时成立：
 * 同名不同目录本身有歧义（可能是两部独立影片），内容重复才是可靠的同源证据。
 */
function findCrossFolderGroupId(video, baseName, groups, originalsByRootAndBase, duplicateGroupKey) {
  if (!duplicateGroupKey) return null;
  const videoParentPath = getVideoVersionParentPath(video.relativePath);
  const matches = (originalsByRootAndBase.get(rootBaseKey(video, baseName)) ?? []).filter((candidate) => {
    if (candidate.videoId === video.id) return false;
    if (candidate.parentPath === videoParentPath) return false;
    if (candidate.duplicateGroupKey !== duplicateGroupKey) return false;
    return groups.has(hashGroupKey(video.mediaRootId, candidate.parentPath, baseName));
  });
  if (matches.length !== 1) return null;
  return hashGroupKey(video.mediaRootId, matches[0].parentPath, baseName);
}

/** 只从文件名推断版本关系分组（不含持久化的手工分组）。结果按 id 排序。 */
export function createInferredVideoVersionRelationGroups(videos, crossFolderDuplicateGroups = []) {
  const groups = new Map();
  const originalsByRootAndBase = new Map();
  const duplicateKeyByVideoId = duplicateGroupKeyByVideoId(crossFolderDuplicateGroups);
  const originalOnlyVideos = [];

  for (const video of Array.isArray(videos) ? videos : []) {
    if (!video || typeof video.id !== "string" || typeof video.name !== "string" || typeof video.relativePath !== "string") continue;
    const parsed = parseVideoVersion(video.name);
    if (!parsed) {
      originalOnlyVideos.push(video);
      continue;
    }
    const id = createVideoVersionRelationGroupId(video, parsed.baseName);
    const group = groups.get(id) ?? {
      id,
      sourceVideoId: null,
      members: [],
      confidence: "inferred",
      createdAt: 0,
      updatedAt: 0,
    };
    group.members.push(createMemberEntry(video.id, parsed.role, parsed.sequence));
    groups.set(id, group);
    const key = rootBaseKey(video, parsed.baseName);
    const entries = originalsByRootAndBase.get(key) ?? [];
    entries.push({
      videoId: video.id,
      parentPath: getVideoVersionParentPath(video.relativePath),
      duplicateGroupKey: duplicateKeyByVideoId.get(video.id) ?? null,
    });
    originalsByRootAndBase.set(key, entries);
  }

  // 未带版本后缀的原片：先按同目录同名成组（原有行为），再对跨目录但内容重复的候选做跨目录匹配。
  for (const video of originalOnlyVideos) {
    const baseName = splitVideoVersionStem(video.name);
    const sameFolderGroupId = createVideoVersionRelationGroupId(video, baseName);
    const sameFolderGroup = groups.get(sameFolderGroupId);
    if (sameFolderGroup) {
      sameFolderGroup.members.push(createMemberEntry(video.id, "original", 1));
      sameFolderGroup.sourceVideoId = video.id;
      continue;
    }
    const crossFolderGroupId = findCrossFolderGroupId(
      video,
      baseName,
      groups,
      originalsByRootAndBase,
      duplicateKeyByVideoId.get(video.id) ?? null,
    );
    if (!crossFolderGroupId) continue;
    const group = groups.get(crossFolderGroupId);
    if (!group || group.confidence !== "inferred") continue;
    if (group.members.some((member) => member.role === "original")) continue;
    group.members.push(createMemberEntry(video.id, "original", 1));
    group.sourceVideoId = video.id;
  }

  return Array.from(groups.values())
    .filter((group) => group.members.some((member) => member.role !== "original"))
    .map((group) => ({ ...group, members: group.members.sort(compareVideoVersionRelationMembers) }))
    .sort((left, right) => left.id.localeCompare(right.id));
}

function cloneGroup(group) {
  return { ...group, members: group.members.map((member) => ({ ...member })) };
}

/** 把持久化的手工分组与推断出来的分组合并成一份；不改动入参，结果按 id 排序。 */
export function mergeVideoVersionRelationGroups(videos, persistedGroups = [], crossFolderDuplicateGroups = []) {
  const groupsById = new Map();
  const groupIdByVideoId = new Map();

  for (const rawGroup of Array.isArray(persistedGroups) ? persistedGroups : []) {
    const group = normalizeVideoVersionRelationGroup(rawGroup);
    if (!group) continue;
    groupsById.set(group.id, group);
    group.members.forEach((member) => {
      const currentId = groupIdByVideoId.get(member.videoId);
      const current = currentId ? groupsById.get(currentId) : null;
      if (!current || videoVersionConfidenceRank[group.confidence] > videoVersionConfidenceRank[current.confidence]) {
        groupIdByVideoId.set(member.videoId, group.id);
      }
    });
  }

  for (const inferred of createInferredVideoVersionRelationGroups(videos, crossFolderDuplicateGroups)) {
    const matchingPersisted = groupsById.get(inferred.id)
      ?? Array.from(groupsById.values()).find((group) => inferred.sourceVideoId && group.sourceVideoId === inferred.sourceVideoId);
    // 命中持久化分组时在副本上合并：不改调用方传进来的对象（推断出的分组是本函数自己造的）。
    const group = matchingPersisted ? cloneGroup(matchingPersisted) : inferred;
    groupsById.set(group.id, group);

    const existingMembers = new Map(group.members.map((member) => [member.videoId, member]));
    inferred.members.forEach((member) => {
      const assignedGroupId = groupIdByVideoId.get(member.videoId);
      if (assignedGroupId && assignedGroupId !== group.id) return;
      const existing = existingMembers.get(member.videoId);
      if (group.confidence === "manual" && !existing) return;
      if (!existing || existing.source === "filename") {
        existingMembers.set(member.videoId, existing ? { ...existing, ...member } : member);
      }
      groupIdByVideoId.set(member.videoId, group.id);
    });
    group.members = Array.from(existingMembers.values()).sort(compareVideoVersionRelationMembers);
    if (!group.sourceVideoId) group.sourceVideoId = inferred.sourceVideoId;
  }

  return Array.from(groupsById.values())
    .map((group) => ({ ...group, members: group.members.slice().sort(compareVideoVersionRelationMembers) }))
    .sort((left, right) => left.id.localeCompare(right.id));
}
