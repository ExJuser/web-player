export type MediaDownloadState = "downloading" | "queued" | "paused" | "finishing" | "unconfirmed" | "failed";

/** 已完成但服务端没能把文件接进媒体库时给出的原因，用来解释"下载好了却哪儿都没有"。 */
export type MediaDownloadNotice = {
  code: "missing" | "unreadable" | "ineligible";
  path: string;
  sizeBytes: number | null;
};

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
  notice?: MediaDownloadNotice;
  updatedAt: number;
};

export type MediaDownloadsResponse = {
  provider: "thunder";
  available: boolean;
  items: MediaDownloadItem[];
  updatedAt: number;
  error?: "notInstalled" | "notReadable" | "unsupportedSchema";
};
