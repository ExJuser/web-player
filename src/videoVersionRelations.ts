import { fetchLocalJson } from "./localApiClient";
import type {
  VideoItem,
  VideoVersionRelationConfidence,
  VideoVersionRelationGroup,
  VideoVersionRelationMember,
  VideoVersionRelationSource,
  VideoVersionRole,
} from "./playerTypes";
import { parseVideoVersion } from "./videoVersionUtils";
import type { VideoVersionPlaylistMeta } from "./videoVersionUtils";

type VersionRelationVideo = Pick<VideoItem, "id" | "name" | "relativePath" | "mediaRootId">;
type VersionRelationDuplicateGroup = { id: string; videos: VersionRelationVideo[] };
type OriginalIndexEntry = { member: VideoVersionRelationMember; parentPath: string; duplicateGroupKey: string | null };

export type VideoVersionIndex = {
  groupById: Map<string, VideoVersionRelationGroup>;
  groupIdByVideoId: Map<string, string>;
  membersByVideoId: Map<string, VideoVersionRelationMember[]>;
};

export type VideoVersionRelationResponse = {
  libraryId: string;
  groups: VideoVersionRelationGroup[];
};

const confidenceRank: Record<VideoVersionRelationConfidence, number> = {
  inferred: 0,
  explicit: 1,
  manual: 2,
};
const roleRank: Record<VideoVersionRole, number> = { original: 0, edit: 1, restored: 2 };

function splitStem(fileName: string) {
  const extensionIndex = fileName.lastIndexOf(".");
  return extensionIndex > 0 ? fileName.slice(0, extensionIndex) : fileName;
}

function normalizePath(value: string) {
  return value.replace(/\\/gu, "/").normalize("NFKC").toLocaleLowerCase();
}

function getParentPath(relativePath: string) {
  const normalized = normalizePath(relativePath);
  const separatorIndex = normalized.lastIndexOf("/");
  return separatorIndex >= 0 ? normalized.slice(0, separatorIndex) : "";
}

function hashString(value: string) {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

export function createVideoVersionRelationGroupId(video: VersionRelationVideo, baseName?: string) {
  const normalizedBaseName = normalizePath(baseName ?? splitStem(video.name));
  return `vvg-${hashString([video.mediaRootId ?? "", getParentPath(video.relativePath), normalizedBaseName].join("\u0000"))}`;
}

function createMember(videoId: string, role: VideoVersionRole, sequence: number, source: VideoVersionRelationSource): VideoVersionRelationMember {
  return { videoId, role, sequence: Math.max(1, Math.floor(sequence) || 1), source };
}

function memberSort(left: VideoVersionRelationMember, right: VideoVersionRelationMember) {
  return roleRank[left.role] - roleRank[right.role] || left.sequence - right.sequence || left.videoId.localeCompare(right.videoId);
}

function groupFingerprint(group: VideoVersionRelationGroup) {
  return JSON.stringify({
    id: group.id,
    sourceVideoId: group.sourceVideoId,
    confidence: group.confidence,
    members: group.members.slice().sort(memberSort),
  });
}

function cloneGroup(group: VideoVersionRelationGroup): VideoVersionRelationGroup {
  return {
    ...group,
    members: group.members.map((member) => ({ ...member })),
  };
}

export function createInferredVideoVersionRelationGroups<Video extends VersionRelationVideo>(
  videos: Video[],
  crossFolderDuplicateGroups: readonly VersionRelationDuplicateGroup[] = [],
): VideoVersionRelationGroup[] {
  const groups = new Map<string, VideoVersionRelationGroup>();
  // 原片按“同库 + 同名”建索引，用于跨目录回接；此处与 createGroupKey 一致，忽略父目录。
  const originalsByRootAndBase = new Map<string, OriginalIndexEntry[]>();
  const duplicateKeyByVideoId = createDuplicateGroupKeyByVideoId(crossFolderDuplicateGroups);
  const originalOnlyVideos: Video[] = [];

  // 带版本后缀命名的影片一律按自身目录成组，避免两个目录里的 .restored 互相合并。
  videos.forEach((video) => {
    const parsed = parseVideoVersion(video.name);
    if (!parsed) {
      originalOnlyVideos.push(video);
      return;
    }
    const id = createVideoVersionRelationGroupId(video, parsed.baseName);
    const group = groups.get(id) ?? {
      id,
      sourceVideoId: null,
      members: [],
      confidence: "inferred" as const,
      createdAt: 0,
      updatedAt: 0,
    };
    group.members.push(createMember(video.id, parsed.role, parsed.sequence, "filename"));
    groups.set(id, group);
    appendOriginalIndex(
      originalsByRootAndBase,
      createRootBaseKey(video, parsed.baseName),
      createMember(video.id, "original", 1, "filename"),
      getParentPath(video.relativePath),
      duplicateKeyByVideoId.get(video.id) ?? null,
    );
  });

  // 未带版本后缀的原片：先按同目录同名成组（原有行为），再对跨目录但内容重复的候选做跨目录匹配。
  originalOnlyVideos.forEach((video) => {
    const baseName = splitStem(video.name);
    const sameFolderGroupId = createVideoVersionRelationGroupId(video, baseName);
    if (groups.has(sameFolderGroupId)) {
      const group = groups.get(sameFolderGroupId)!;
      group.members.push(createMember(video.id, "original", 1, "filename"));
      group.sourceVideoId = video.id;
      return;
    }
    const crossFolderGroupId = findCrossFolderGroupId(
      video,
      baseName,
      groups,
      originalsByRootAndBase,
      duplicateKeyByVideoId.get(video.id) ?? null,
    );
    if (!crossFolderGroupId) return;
    const group = groups.get(crossFolderGroupId);
    if (!group || group.confidence !== "inferred") return;
    if (group.members.some((member) => member.role === "original")) return;
    group.members.push(createMember(video.id, "original", 1, "filename"));
    group.sourceVideoId = video.id;
  });

  return Array.from(groups.values())
    .filter((group) => group.members.some((member) => member.role !== "original"))
    .map((group) => ({ ...group, members: group.members.sort(memberSort) }))
    .sort((left, right) => left.id.localeCompare(right.id));
}

function createRootBaseKey(video: VersionRelationVideo, baseName: string) {
  return [video.mediaRootId ?? "", normalizePath(baseName)].join("\u0000");
}

function appendOriginalIndex(
  index: Map<string, OriginalIndexEntry[]>,
  key: string,
  member: VideoVersionRelationMember,
  parentPath: string,
  duplicateGroupKey: string | null,
) {
  const entries = index.get(key) ?? [];
  entries.push({ member, parentPath, duplicateGroupKey });
  index.set(key, entries);
}

function createDuplicateGroupKeyByVideoId(crossFolderDuplicateGroups: readonly VersionRelationDuplicateGroup[]) {
  const duplicateKeyByVideoId = new Map<string, string>();
  crossFolderDuplicateGroups.forEach((group) => {
    if (!group?.id || !Array.isArray(group.videos) || group.videos.length < 2) return;
    group.videos.forEach((video) => {
      if (!video?.id || duplicateKeyByVideoId.has(video.id)) return;
      duplicateKeyByVideoId.set(video.id, group.id);
    });
  });
  return duplicateKeyByVideoId;
}

/**
 * 跨目录回接只在重复检测已把两者归入同一重复组时成立：
 * 同名不同目录本身有歧义（可能是两部独立影片），内容重复才是可靠的同源证据。
 */
function findCrossFolderGroupId<Video extends VersionRelationVideo>(
  video: Video,
  baseName: string,
  groups: Map<string, VideoVersionRelationGroup>,
  originalsByRootAndBase: Map<string, OriginalIndexEntry[]>,
  duplicateGroupKey: string | null,
) {
  if (!duplicateGroupKey) return null;
  const videoParentPath = getParentPath(video.relativePath);
  // 同库同名、位于其他目录、目标目录里确实有 .restored / -edit 影片，且与当前影片同属一个重复组。
  const matches = (originalsByRootAndBase.get(createRootBaseKey(video, baseName)) ?? []).filter((candidate) => {
    if (candidate.member.videoId === video.id) return false;
    if (candidate.parentPath === videoParentPath) return false;
    if (candidate.duplicateGroupKey !== duplicateGroupKey) return false;
    return groups.has(createVideoVersionRelationGroupIdForCandidate(video, candidate.parentPath, baseName, video.name));
  });
  if (matches.length !== 1) return null;
  return createVideoVersionRelationGroupIdForCandidate(video, matches[0].parentPath, baseName, video.name);
}

function createVideoVersionRelationGroupIdForCandidate<Video extends VersionRelationVideo>(
  video: Video,
  parentPath: string,
  baseName: string,
  fileName: string,
) {
  return createVideoVersionRelationGroupId(
    { ...video, name: fileName, relativePath: `${parentPath}/${fileName}` },
    baseName,
  );
}

/**
 * 从版本关系组派生播放列表徽标元数据。
 * 与 createVideoVersionGroups 的差别在于这里只反映真实关系组，因此跨目录关系也能显示“原版/剪辑版/修复版”。
 */
export function createVideoVersionPlaylistMetaFromRelationGroups(groups: VideoVersionRelationGroup[]) {
  const metaByVideoId = new Map<string, VideoVersionPlaylistMeta>();
  groups.forEach((group, groupIndex) => {
    if (!group.members.length) return;
    group.members.forEach((member) => {
      metaByVideoId.set(member.videoId, { groupIndex: groupIndex + 1, groupSize: group.members.length, role: member.role });
    });
  });
  return metaByVideoId;
}

export function mergeVideoVersionRelationGroups<Video extends VersionRelationVideo>(
  videos: Video[],
  persistedGroups: VideoVersionRelationGroup[] = [],
  crossFolderDuplicateGroups: readonly VersionRelationDuplicateGroup[] = [],
) {
  const groupsById = new Map<string, VideoVersionRelationGroup>();
  const groupIdByVideoId = new Map<string, string>();
  const inferredGroups = createInferredVideoVersionRelationGroups(videos, crossFolderDuplicateGroups);

  persistedGroups.forEach((group) => {
    if (!group?.id || !Array.isArray(group.members)) return;
    const normalized = cloneGroup(group);
    groupsById.set(normalized.id, normalized);
    normalized.members.forEach((member) => {
      if (!groupIdByVideoId.has(member.videoId) || confidenceRank[normalized.confidence] > confidenceRank[groupsById.get(groupIdByVideoId.get(member.videoId)!)?.confidence ?? "inferred"]) {
        groupIdByVideoId.set(member.videoId, normalized.id);
      }
    });
  });

  inferredGroups.forEach((inferred) => {
    const matchingPersisted = groupsById.get(inferred.id)
      ?? Array.from(groupsById.values()).find((group) => inferred.sourceVideoId && group.sourceVideoId === inferred.sourceVideoId);
    const group = matchingPersisted ?? inferred;
    if (!matchingPersisted) groupsById.set(group.id, group);

    const existingMembers = new Map(group.members.map((member) => [member.videoId, member]));
    inferred.members.forEach((member) => {
      const assignedGroupId = groupIdByVideoId.get(member.videoId);
      if (assignedGroupId && assignedGroupId !== group.id) return;
      const existing = existingMembers.get(member.videoId);
      if (group.confidence === "manual" && !existing) return;
      if (!existing || existing.source === "filename") existingMembers.set(member.videoId, existing ? { ...existing, ...member } : member);
      groupIdByVideoId.set(member.videoId, group.id);
    });
    group.members = Array.from(existingMembers.values()).sort(memberSort);
    if (!group.sourceVideoId) group.sourceVideoId = inferred.sourceVideoId;
  });

  return Array.from(groupsById.values()).map((group) => ({
    ...group,
    members: group.members.slice().sort(memberSort),
  })).sort((left, right) => left.id.localeCompare(right.id));
}

export function createVideoVersionRelationIndex(groups: VideoVersionRelationGroup[]): VideoVersionIndex {
  const groupById = new Map(groups.map((group) => [group.id, group]));
  const groupIdByVideoId = new Map<string, string>();
  const membersByVideoId = new Map<string, VideoVersionRelationMember[]>();
  groups.slice().sort((left, right) => confidenceRank[right.confidence] - confidenceRank[left.confidence]).forEach((group) => {
    group.members.forEach((member) => {
      membersByVideoId.set(member.videoId, [...(membersByVideoId.get(member.videoId) ?? []), member]);
      if (!groupIdByVideoId.has(member.videoId)) groupIdByVideoId.set(member.videoId, group.id);
    });
  });
  return { groupById, groupIdByVideoId, membersByVideoId };
}

export function replaceVideoVersionRelationVideoId(
  groups: VideoVersionRelationGroup[],
  previousVideoId: string,
  nextVideoId: string,
) {
  return groups.map((group) => ({
    ...group,
    sourceVideoId: group.sourceVideoId === previousVideoId ? nextVideoId : group.sourceVideoId,
    members: group.members.map((member) => member.videoId === previousVideoId ? { ...member, videoId: nextVideoId } : member),
    updatedAt: Date.now(),
  }));
}

export function removeVideoVersionRelationVideoId(groups: VideoVersionRelationGroup[], videoId: string) {
  return groups.map((group) => ({
    ...group,
    sourceVideoId: group.sourceVideoId === videoId ? null : group.sourceVideoId,
    members: group.members.filter((member) => member.videoId !== videoId),
    updatedAt: Date.now(),
  })).filter((group) => group.members.length > 0);
}

export function hasVideoVersionRelationChanges(left: VideoVersionRelationGroup | undefined, right: VideoVersionRelationGroup) {
  return !left || groupFingerprint(left) !== groupFingerprint(right);
}

export async function loadVideoVersionRelations(libraryId = "global") {
  return fetchLocalJson<VideoVersionRelationResponse>(`/api/player-data/video-version-relations?libraryId=${encodeURIComponent(libraryId)}`);
}

export async function saveVideoVersionRelation(group: VideoVersionRelationGroup, libraryId = "global") {
  return fetchLocalJson<{ group: VideoVersionRelationGroup }>(`/api/player-data/video-version-relations/${encodeURIComponent(group.id)}?libraryId=${encodeURIComponent(libraryId)}`, {
    method: "PUT",
    body: JSON.stringify({ group }),
  });
}

export async function removeVideoVersionRelationMember(groupId: string, videoId: string, libraryId = "global") {
  return fetchLocalJson<{ ok: true }>(`/api/player-data/video-version-relations/${encodeURIComponent(groupId)}/members/${encodeURIComponent(videoId)}?libraryId=${encodeURIComponent(libraryId)}`, {
    method: "DELETE",
  });
}
