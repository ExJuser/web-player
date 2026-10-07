export type MediaTaskArtifactName = {
  type: "montage" | "lada";
  stem: string;
  pid: number | null;
  timestamp: number | null;
};

export function montageTemporaryBaseName(stem: unknown, options?: { pid?: number; timestamp?: number }): string;
export function ladaTemporaryDirectoryNamePrefix(stem: unknown, options?: { pid?: number }): string;
export function parseMediaTaskArtifactName(fileName: unknown): MediaTaskArtifactName | null;
export function isMediaTaskArtifactName(fileName: unknown): boolean;
export function isMediaTaskArtifactDirectoryName(directoryName: unknown): boolean;
