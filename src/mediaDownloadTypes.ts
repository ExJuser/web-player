export type MediaDownloadState = "downloading" | "queued" | "paused" | "finishing" | "unconfirmed" | "failed";

/** 已完成但服务端没能把文件接进媒体库时给出的原因，用来解释"下载好了却哪儿都没有"。 */
export type MediaDownloadNotice = {
  code: "missing" | "unreadable" | "ineligible";
  path: string;
  sizeBytes: number | null;
};

/** 库里已经存在的同名影片（服务端用与播放列表相同的番号口径匹配出来的）。 */
export type MediaDownloadLibraryVideo = {
  key: string;
  basis: "avid" | "name";
  videoId: string;
  name: string;
  relativePath: string;
  mediaRootId: string;
  libraryLabel: string;
  sizeBytes: number | null;
  /**
   * 库内文件的时长。来源是媒体库扫描缓存——影片被播放或生成过缩略图之后，
   * 客户端会把 ffprobe 拿到的时长写回缓存，服务端读到的就是它。
   * 没探过的影片这里是 null，不为了这条提示去跑 ffprobe。
   */
  durationSeconds: number | null;
  lastModified: number | null;
};

/**
 * 「这个新下载任务在媒体库里已经有同名影片」。
 *
 * `sizeComparison` 比较的是**下载任务的最终体积**与库内文件的体积：
 * - `same`：体积一致，或只差封装误差（1 MiB / 1% 以内），基本就是同一份；
 * - `different`：体积明显不同，多半是不同版本或不同码率；
 * - `null`：迅雷还没给出最终体积（或库内文件体积未知），此时只报"已有同名"，不下体积结论。
 */
export type MediaDownloadLibraryMatch = {
  basis: "avid" | "name";
  key: string;
  downloadBytes: number | null;
  sizeComparison: "same" | "different" | null;
  videos: MediaDownloadLibraryVideo[];
  /** 库里同名的总份数（`videos` 只截取前几条用于展示）。 */
  totalCount: number;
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
  /** 下载一开始就发现"库里已经有这部片"时带上；没有它就是没命中。 */
  libraryMatch?: MediaDownloadLibraryMatch;
  updatedAt: number;
};

export type MediaDownloadsResponse = {
  provider: "thunder";
  available: boolean;
  items: MediaDownloadItem[];
  updatedAt: number;
  error?: "notInstalled" | "notReadable" | "unsupportedSchema";
};
