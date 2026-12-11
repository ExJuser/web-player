import type { VideoActorHints, VideoNfoMetadata, VideoNfoReleaseDate, VideoNfoReleaseDateSource } from "./playerTypes";

export const maxActorNfoBytes: number;
export const maxActorsPerVideo: number;
export const maxActorNameLength: number;
export const maxNfoTags: number;
export const maxNfoGenres: number;
export const maxNfoTagLength: number;
/** 一部片最多保留几位 `<director>`（实测 929 个 NFO 里最多 3 位）。 */
export const maxNfoDirectors: number;
export const maxNfoSeriesLength: number;
export const maxNfoPlotLength: number;
export function normalizeActorKey(value: unknown): string;
export function isUnknownActorName(value: unknown): boolean;
export function parseVideoNfoReleaseDate(value: unknown, source: VideoNfoReleaseDateSource): VideoNfoReleaseDate | undefined;
export function parseVideoNfoBytes(input: Uint8Array | ArrayBuffer, fileName?: string): {
  actorHints: VideoActorHints;
  metadata: VideoNfoMetadata;
};
export function createMatchingNfoNameLookup(entryNames: string[]): (videoName: string) => string | null;
export function findMatchingNfoName(videoName: string, entryNames: string[]): string | null;
