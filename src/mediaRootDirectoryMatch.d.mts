export type MediaRootDirectoryMatchRoot = {
  id: string;
  label?: string;
  basename?: string;
  path?: string;
  source?: "browser" | "local";
  localPath?: string;
};

export type MediaRootAddDecision<Root extends MediaRootDirectoryMatchRoot> =
  | { kind: "existing"; root: Root }
  | { kind: "ambiguous"; candidates: Root[] }
  | { kind: "new" };

export function normalizeMediaRootDirectoryName(value: unknown): string;
export function mediaRootDirectoryName(root: MediaRootDirectoryMatchRoot | null | undefined): string;
export function findMediaRootsByDirectoryName<Root extends MediaRootDirectoryMatchRoot>(
  roots: readonly Root[] | null | undefined,
  directoryName: unknown,
): Root[];
export function resolveMediaRootAddDecision<Root extends MediaRootDirectoryMatchRoot>(input?: {
  roots?: readonly Root[] | null;
  directoryName?: unknown;
  handleMatchedRootId?: unknown;
}): MediaRootAddDecision<Root>;
export function formatMediaRootDirectoryClaim(root: MediaRootDirectoryMatchRoot | null | undefined): string;
