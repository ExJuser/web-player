export type CleanupLocation =
  | { kind: "roots"; rootIds: string[] }
  | { kind: "directory"; rootId: string; directory: string };

export type CleanupViewMode = "folders" | "list";

export type CleanupHistoryEntry = {
  location: CleanupLocation;
  view: CleanupViewMode;
  filter: { category: string; rootIds: string[]; query: string; sort: string };
  page: number;
};

export function cleanupLocationKey(location: CleanupLocation): string {
  return location.kind === "roots"
    ? `roots:${[...location.rootIds].sort().join(",")}`
    : `directory:${location.rootId}:${location.directory}`;
}

export function cleanupParentLocation(location: CleanupLocation, allRootIds: string[]): CleanupLocation | null {
  if (location.kind === "roots") return null;
  if (!location.directory) return { kind: "roots", rootIds: [...allRootIds] };
  return {
    kind: "directory",
    rootId: location.rootId,
    directory: location.directory.split("/").slice(0, -1).join("/"),
  };
}

export function readCleanupLocation(storage: Storage | null): CleanupLocation | null {
  if (!storage) return null;
  try {
    const parsed = JSON.parse(storage.getItem("library-cleanup-location") ?? "null");
    if (parsed?.kind === "directory" && typeof parsed.rootId === "string" && typeof parsed.directory === "string") return parsed;
  } catch {
    // 损坏的会话偏好直接回到虚拟根。
  }
  return null;
}

export function writeCleanupLocation(storage: Storage | null, location: CleanupLocation) {
  if (!storage) return;
  if (location.kind === "roots") storage.removeItem("library-cleanup-location");
  else storage.setItem("library-cleanup-location", JSON.stringify(location));
}
