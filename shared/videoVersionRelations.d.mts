// shared/videoVersionRelations.mjs 的类型声明。
// 算法本体在 .mjs（前后端共用），这里只描述它的公开签名。

export type VideoVersionRole = "original" | "edit" | "restored";
export type VideoVersionKind = "edit" | "restored";
export type VideoVersionRelationConfidence = "inferred" | "explicit" | "manual";
export type VideoVersionRelationSource = "generated" | "filename" | "manual";

export type VideoVersionRelationMember = {
  videoId: string;
  role: VideoVersionRole;
  sequence: number;
  source: VideoVersionRelationSource;
};

export type VideoVersionRelationGroup = {
  id: string;
  sourceVideoId: string | null;
  members: VideoVersionRelationMember[];
  confidence: VideoVersionRelationConfidence;
  createdAt: number;
  updatedAt: number;
};

export type VersionRelationVideo = {
  id: string;
  name: string;
  relativePath: string;
  mediaRootId?: string;
};

export type VersionRelationDuplicateGroup = {
  id: string;
  videos: VersionRelationVideo[];
};

export type ParsedVideoVersion = {
  baseName: string;
  kind: VideoVersionKind;
  role: VideoVersionRole;
  sequence: number;
};

export const videoVersionRoleRank: Record<VideoVersionRole, number>;
export const videoVersionConfidenceRank: Record<VideoVersionRelationConfidence, number>;

export function normalizeVideoVersionPath(value: unknown): string;
export function splitVideoVersionStem(fileName: unknown): string;
export function getVideoVersionParentPath(relativePath: unknown): string;
export function parseVideoVersion(fileName: unknown): ParsedVideoVersion | null;
export function createVideoVersionRelationGroupId(video: VersionRelationVideo, baseName?: string): string;
export function compareVideoVersionRelationMembers(
  left: VideoVersionRelationMember,
  right: VideoVersionRelationMember,
): number;
export function normalizeVideoVersionRelationGroup(
  group: Partial<VideoVersionRelationGroup> | null | undefined,
  fallbackId?: string,
): VideoVersionRelationGroup | null;
export function createInferredVideoVersionRelationGroups(
  videos: readonly VersionRelationVideo[] | null | undefined,
  crossFolderDuplicateGroups?: readonly VersionRelationDuplicateGroup[],
): VideoVersionRelationGroup[];
export function mergeVideoVersionRelationGroups(
  videos: readonly VersionRelationVideo[] | null | undefined,
  persistedGroups?: readonly (Partial<VideoVersionRelationGroup> | null | undefined)[] | null,
  crossFolderDuplicateGroups?: readonly VersionRelationDuplicateGroup[],
): VideoVersionRelationGroup[];
