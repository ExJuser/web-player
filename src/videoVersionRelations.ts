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

type VersionRelationVideo = Pick<VideoItem, "id" | "name" | "relativePath" | "mediaRootId">;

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

export function createInferredVideoVersionRelationGroups<Video extends VersionRelationVideo>(videos: Video[]): VideoVersionRelationGroup[] {
  const groups = new Map<string, VideoVersionRelationGroup>();
  const originalCandidates = new Map<string, VideoVersionRelationMember>();

  videos.forEach((video) => {
    const parsed = parseVideoVersion(video.name);
    if (parsed) {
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
      return;
    }

    const baseName = splitStem(video.name);
    originalCandidates.set(createVideoVersionRelationGroupId(video, baseName), createMember(video.id, "original", 1, "filename"));
  });

  originalCandidates.forEach((member, id) => {
    const group = groups.get(id);
    if (!group) return;
    group.members.push(member);
    group.sourceVideoId = member.videoId;
  });

  return Array.from(groups.values())
    .filter((group) => group.members.some((member) => member.role !== "original"))
    .map((group) => ({ ...group, members: group.members.sort(memberSort) }))
    .sort((left, right) => left.id.localeCompare(right.id));
}

export function mergeVideoVersionRelationGroups<Video extends VersionRelationVideo>(
  videos: Video[],
  persistedGroups: VideoVersionRelationGroup[] = [],
) {
  const groupsById = new Map<string, VideoVersionRelationGroup>();
  const groupIdByVideoId = new Map<string, string>();
  const inferredGroups = createInferredVideoVersionRelationGroups(videos);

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
