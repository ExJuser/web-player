import { fetchLocalJson } from "./localApiClient";
import type {
  VideoItem,
  VideoVersionRelationConfidence,
  VideoVersionRelationGroup,
  VideoVersionRelationMember,
} from "./playerTypes";
import type { VideoVersionPlaylistMeta } from "./videoVersionUtils";
import {
  compareVideoVersionRelationMembers,
  createInferredVideoVersionRelationGroups as createInferredVideoVersionRelationGroupsShared,
  createVideoVersionRelationGroupId,
  mergeVideoVersionRelationGroups as mergeVideoVersionRelationGroupsShared,
  parseVideoVersion,
} from "../shared/videoVersionRelations.mjs";

type VersionRelationVideo = Pick<VideoItem, "id" | "name" | "relativePath" | "mediaRootId">;
type VersionRelationDuplicateGroup = { id: string; videos: VersionRelationVideo[] };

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

// 推断与合并的本体在 shared/videoVersionRelations.mjs（服务端同一份实现）。
export { createVideoVersionRelationGroupId, parseVideoVersion };

export function createInferredVideoVersionRelationGroups<Video extends VersionRelationVideo>(
  videos: Video[],
  crossFolderDuplicateGroups: readonly VersionRelationDuplicateGroup[] = [],
): VideoVersionRelationGroup[] {
  return createInferredVideoVersionRelationGroupsShared(videos, crossFolderDuplicateGroups);
}

export function mergeVideoVersionRelationGroups<Video extends VersionRelationVideo>(
  videos: Video[],
  persistedGroups: VideoVersionRelationGroup[] = [],
  crossFolderDuplicateGroups: readonly VersionRelationDuplicateGroup[] = [],
): VideoVersionRelationGroup[] {
  return mergeVideoVersionRelationGroupsShared(videos, persistedGroups, crossFolderDuplicateGroups);
}

function memberSort(left: VideoVersionRelationMember, right: VideoVersionRelationMember) {
  return compareVideoVersionRelationMembers(left, right);
}

function groupFingerprint(group: VideoVersionRelationGroup) {
  return JSON.stringify({
    id: group.id,
    sourceVideoId: group.sourceVideoId,
    confidence: group.confidence,
    members: group.members.slice().sort(memberSort),
  });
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
