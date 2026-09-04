export type MediaDownloadState = "downloading" | "queued" | "paused" | "finishing" | "failed";

export type MediaDownloadItem = {
  id: string;
  provider: "thunder";
  mediaRootId: string;
  relativePath: string;
  displayName: string;
  state: MediaDownloadState;
  receivedBytes: number;
  totalBytes: number;
  progress: number | null;
  speedBytesPerSecond: number | null;
  etaSeconds: number | null;
  updatedAt: number;
};

export type MediaDownloadsResponse = {
  provider: "thunder";
  available: boolean;
  items: MediaDownloadItem[];
  updatedAt: number;
  error?: "notInstalled" | "notReadable" | "unsupportedSchema";
};
