import type { TagMergeSuggestion } from "./tagUtils";
import type { LocalMediaRoot } from "./mediaRootScanCache";
import type {
  DanmakuComment,
  DanmakuSource,
  VideoMetadata,
  VideoPlayability,
} from "./playerTypes";
export type DanmakuSourcePayload = {
  source: DanmakuSource;
  comments: DanmakuComment[];
  reused?: number;
  requested?: number;
};

export type AiTagMergeSuggestionResponse = {
  existingTag?: string;
  newTag?: string;
  reason?: string;
};

export type TagMergePrompt = {
  pendingTags: string[];
  suggestion: TagMergeSuggestion;
  markAsActor?: boolean;
};

export type ExistingMediaRootPrompt = {
  directoryName: string;
  mediaRootLabel: string;
  mediaKind?: "video" | "photo";
  resolve: (shouldRescan: boolean) => void;
};

export type BangumiSubject = {
  id: number;
  name: string;
  nameCn: string;
  url: string;
  score?: number;
  rank?: number;
  date?: string;
  matchScore?: number;
};

export type BangumiSeriesMatch = {
  status: "loading" | "matched" | "none" | "error";
  seriesKey: string;
  title: string;
  subject: BangumiSubject | null;
  confidence: "high" | "medium" | "low" | "none";
  source: "bangumi" | "ai" | "cache" | "none" | "error";
  candidates: BangumiSubject[];
  error?: string;
  updatedAt?: number;
};

export type MediaRootLabelPrompt = {
  directoryName: string;
  mediaKind?: "video" | "photo";
  value: string;
  resolve: (value: string | null) => void;
};

export type MediaRootEditDialog = {
  root: LocalMediaRoot;
  label: string;
  serverPath: string;
  error: string;
  isSaving: boolean;
};

export type AiStreamEvent =
  | { type: "delta"; text: string }
  | { type: "result"; text: string }
  | { type: "message"; text: string }
  | { type: "error"; error: string }
  | { type: "done" };

export type CompatibleMediaResponse = {
  cacheId: string;
  compatibleUrl: string;
  playability: VideoPlayability;
};

export type CompatibleMediaDeleteResponse = {
  deleted: boolean;
  cacheId: string;
};

export type CompatibleMediaStreamEvent =
  | { type: "progress"; percent?: number; processedBytes?: number; message?: string }
  | { type: "done"; result: CompatibleMediaResponse }
  | { type: "error"; error: string };

export type HighlightMontageResult = {
  fileName: string;
  mode: "lossless" | "precise";
  relativePath: string;
  segmentCount: number;
  durationSeconds: number;
  videoId: string;
  size: number;
  lastModified: number;
  sourceVideoId?: string | null;
  relationGroupId?: string | null;
  role?: "edit";
};

export type LadaRestorationResult = {
  fileName: string;
  relativePath: string;
  size: number;
  lastModified: number;
  videoId?: string;
  sourceVideoId?: string | null;
  relationGroupId?: string | null;
  role?: "restored";
};

export type MediaProcessingTaskRunState = "queued" | "running" | "cancelling" | "completed" | "failed" | "cancelled" | "interrupted";

/**
 * 排队中的任务为什么还没开始。
 * 服务端算好原因码，界面只负责翻译：两边各写一份就会出现"界面说在等 GPU、实际是被核数卡住"。
 */
export type MediaProcessingWaitReason =
  | ""
  | "queue-order"
  | "concurrency-limit"
  | "gpu-busy"
  | "gpu-exclusive"
  | "cpu-busy"
  | "low-memory";

export type AppTaskKind =
  | "media-scan"
  | "photo-scan"
  | "duplicate-detection"
  | "remux"
  | "montage"
  | "lada"
  | "highlight-analysis"
  | "mosaic";

export type AppTask = {
  id: string;
  kind: AppTaskKind;
  title: string;
  status: string;
  state: "pending" | "running" | "cancelling" | "completed" | "failed" | "cancelled";
  progress: number;
  startedAt: number;
  completedAt?: number;
  error?: string | null;
  result?: unknown;
  canCancel?: boolean;
  canRetry?: boolean;
};

type MediaProcessingTaskSnapshotBase = {
  id: string;
  videoName: string;
  progress: number;
  status: string;
  state: MediaProcessingTaskRunState;
  error: string | null;
  /**
   * 任务的时间线。`updatedAt` 是"它还在动吗"的唯一依据：
   * 前端不能拿自己的计时器推断进度，否则服务重启后界面还会显示一个永远不动的百分比。
   */
  sourcePath?: string;
  startedAt?: number;
  updatedAt?: number;
  finishedAt?: number | null;
  /** 第几次尝试：投屏画质增强让路会把任务从头重新拉起，attempt 让这件事有账可查。 */
  attempt?: number;
  pausedForEnhancement?: boolean;
  /**
   * 排队位置（前面还有几个没结束的任务）与等待原因码。
   * 只有排队中的任务会带；`queuePosition === 0` 表示下一个就是它。
   */
  queuePosition?: number;
  waitReason?: MediaProcessingWaitReason;
};

export type MediaProcessingTaskSnapshot = MediaProcessingTaskSnapshotBase & (
  | { kind: "montage"; result: HighlightMontageResult | null }
  | { kind: "lada"; result: LadaRestorationResult | null }
  | { kind: "highlight-analysis"; result: { generated: number } | null }
);

export type MediaProbeResponse = {
  playability: VideoPlayability;
  metadata?: VideoMetadata;
};

export type PlaybackSourceChoice = "original" | "compatible";
