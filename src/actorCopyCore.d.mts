export type ActorCopyMode = "lines" | "inline";

export type ActorCopyEntryModel = {
  names: string[];
  count: number;
  isMulti: boolean;
  primaryName: string;
  extraCount: number;
  title: string;
  ariaLabel: string;
};

export const actorCopyLineSeparator: string;
export const actorCopyInlineSeparator: string;
export const actorCopyFilterThreshold: number;
export const actorCopyTitlePreviewLimit: number;
export function normalizeActorCopyNames(names: readonly unknown[] | null | undefined): string[];
export function createActorCopyEntryModel(names: readonly unknown[] | null | undefined): ActorCopyEntryModel;
export function joinActorNamesForCopy(names: readonly unknown[] | null | undefined, mode?: ActorCopyMode): string;
export function filterActorCopyNames(names: readonly unknown[] | null | undefined, query: string): string[];
export function shouldShowActorCopyFilter(count: number): boolean;
export type ActorCopyArchiveTarget = { id: string; name: string; gender?: string };
export function partitionActorCopyNamesByGender(
  names: readonly unknown[] | null | undefined,
  targets?: readonly { id?: string; name?: string; gender?: string }[] | null,
): { names: string[]; maleNames: string[] };
export function resolveActorCopyArchiveIds(
  names: readonly string[] | null | undefined,
  targets?: readonly ActorCopyArchiveTarget[] | null,
): (string | null)[];
