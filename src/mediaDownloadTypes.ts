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
  /** 迅雷返回的原始状态码，失败时用于提示，不解释成具体含义。 */
  failureStatus?: number;
  /** 失败时磁盘上是否已有同名文件（有值即存在），据此判断能否手动入库。 */
  existingFileSizeBytes?: number | null;
  updatedAt: number;
};

export type MediaDownloadsResponse = {
  provider: "thunder";
  available: boolean;
  items: MediaDownloadItem[];
  updatedAt: number;
  error?: "notInstalled" | "notReadable" | "unsupportedSchema";
};
