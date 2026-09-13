import type {
  CachedMediaRootScan,
  PlayerGlobalMetadata,
  PlayerMediaRootStatus,
  SubtitleItem,
  VideoItem,
} from "./playerTypes";
import { fetchLocalJson } from "./localApiClient";
import { mediaRootScanCacheVersion } from "./playerStorage";

export type LocalMediaRoot = {
  id: string;
  label: string;
  basename: string;
  path: string;
  source?: "browser" | "local";
  localPath?: string;
  homeMode?: "anime" | "special" | null;
};

export type LocalConfig = {
  mediaRoots: LocalMediaRoot[];
  casting?: { enabled: boolean; gatewayPort: number };
  ffmpeg: { ffmpeg: boolean; ffprobe: boolean };
  lada: { available: boolean };
  ai: { configured: boolean; model: string };
  bangumi: { configured: boolean; proxyConfigured: boolean };
};

export type ScannedServerVideo = VideoItem & {
  legacyId?: string;
};

export type ScannedServerSubtitle = SubtitleItem & {
  legacyId?: string;
  size?: number;
  lastModified?: number;
};

export type MediaRootScanResult = {
  root: LocalMediaRoot;
  status: PlayerMediaRootStatus;
  videos: ScannedServerVideo[];
  subtitles: ScannedServerSubtitle[];
  filteredSmallVideos: number;
  /** 库外文件逐文件条目；服务端才是权威来源（media_scan_entries），客户端只用它做汇总。 */
  outOfLibraryEntries?: Array<{ relativePath: string; size: number; category: string; selectionRisk: string }>;
  scanIssues?: Array<{ relativePath: string; phase: string; code: string; message: string }>;
  outOfLibrary?: {
    count: number;
    bytes: number;
    byCategory: Record<string, { count: number; bytes: number }>;
    issueCount: number;
  };
};

export type MediaRootsScanResponse = {
  roots: MediaRootScanResult[];
  videos: ScannedServerVideo[];
  subtitles: ScannedServerSubtitle[];
  scannedFiles: number;
  filteredSmallVideos: number;
  outOfLibrary?: {
    count: number;
    bytes: number;
    byCategory: Record<string, { count: number; bytes: number }>;
    issueCount: number;
  };
  metadata: PlayerGlobalMetadata;
};

export type MediaScanTaskSnapshot = {
  runId?: string;
  status: "idle" | "running" | "completed" | "error";
  rootsTotal: number;
  rootsCompleted: number;
  visitedFiles: number;
  reusedFiles: number;
  changedFiles: number;
  startedAt?: number;
  completedAt?: number;
  error?: string;
  roots?: Array<{
    id: string;
    label: string;
    status: "pending" | "running" | "ready" | "needsAccess" | "error";
    visitedDirectories: number;
    reusedDirectories: number;
    changedDirectories: number;
    error?: string;
  }>;
};

export type UpsertMediaRootResponse = LocalConfig & {
  mediaRoot: LocalMediaRoot;
};
export type UpdateMediaRootInfoResponse = LocalConfig & {
  mediaRoot: LocalMediaRoot;
  changes: {
    labelChanged: boolean;
    serverPathChanged: boolean;
    rescanRequired: boolean;
  };
};

export function createCachedMediaRootScan(scan: MediaRootsScanResponse, videos: VideoItem[], subtitles: SubtitleItem[]): CachedMediaRootScan {
  const updatedAt = Date.now();
  return {
    version: mediaRootScanCacheVersion,
    videos,
    subtitles: subtitles.filter((subtitle) => !subtitle.source || subtitle.source === "external"),
    scannedFiles: scan.scannedFiles,
    filteredSmallVideos: scan.filteredSmallVideos,
    metadata: {
      ...scan.metadata,
      updatedAt,
    },
    updatedAt,
  };
}

export function alignCachedMediaRootScanWithConfig(cache: CachedMediaRootScan, config: LocalConfig): CachedMediaRootScan {
  const configuredRootIds = new Set(config.mediaRoots.map((root) => root.id));
  const cachedStatusesById = new Map(cache.metadata.mediaRoots.map((status) => [status.id, status]));
  const mediaRoots = config.mediaRoots.map((root) => {
    const cachedStatus = cachedStatusesById.get(root.id);
    return cachedStatus
      ? {
          ...cachedStatus,
          label: root.label,
          source: root.source,
        }
      : {
          id: root.id,
          label: root.label,
          source: root.source,
          status: "needsAccess" as const,
          videoCount: 0,
          scannedFiles: 0,
          updatedAt: cache.updatedAt,
          error: "这个媒体库尚未刷新到缓存。",
        };
  });
  const videos = cache.videos.filter((video) => video.mediaRootId && configuredRootIds.has(video.mediaRootId));
  const subtitles = cache.subtitles.filter((subtitle) => subtitle.mediaRootId && configuredRootIds.has(subtitle.mediaRootId));
  return {
    ...cache,
    videos,
    subtitles,
    scannedFiles: mediaRoots.reduce((sum, status) => sum + status.scannedFiles, 0),
    metadata: {
      ...cache.metadata,
      videoCount: videos.length,
      scannedFiles: mediaRoots.reduce((sum, status) => sum + status.scannedFiles, 0),
      mediaRoots,
    },
  };
}

export type MediaScanProgress = {
  statusText: string;
  meta: string;
  percent: number | null;
};

/** 读取服务端当前的媒体库扫描进度（服务端早已暴露，客户端以前完全不读）。 */
export function loadMediaScanStatus() {
  return fetchLocalJson<MediaScanTaskSnapshot>("/api/media-roots/scan-status");
}

function formatScanFileCount(count: number) {
  return Math.max(0, Math.floor(count)).toLocaleString("zh-CN");
}

/**
 * 把服务端的扫描快照压成卡片里的一行进度。
 *
 * 服务端早就有 rootProgress（每个库的状态、已访问目录数）与 visitedFiles/changedFiles，
 * 但客户端以前完全不读它，界面只有"扫描中"+转圈，用户无法判断是不是卡住了。
 *
 * 百分比只在多个库时用"扫完几个库"计算：单个大库扫完前一直是 0%，
 * 那种情况下给 null，让界面靠"当前在扫哪个库 + 已扫多少文件"来表达进展。
 */
export function describeMediaScanProgress(snapshot: MediaScanTaskSnapshot | null): MediaScanProgress | null {
  if (!snapshot || snapshot.status === "idle") return null;
  const rootsTotal = Math.max(0, snapshot.rootsTotal);
  const rootsCompleted = Math.min(Math.max(0, snapshot.rootsCompleted), rootsTotal || Number.MAX_SAFE_INTEGER);
  const fileCount = formatScanFileCount(snapshot.visitedFiles);
  const activeRoot = snapshot.roots?.find((root) => root.status === "running");
  if (snapshot.status === "running") {
    const percent = rootsTotal > 1 ? Math.round((rootsCompleted / rootsTotal) * 100) : null;
    const metaParts = [
      rootsTotal > 1 ? `已完成 ${rootsCompleted}/${rootsTotal} 个媒体库` : "正在遍历目录",
      `已扫描 ${fileCount} 个文件`,
      snapshot.changedFiles > 0 ? `其中新增或改动 ${formatScanFileCount(snapshot.changedFiles)} 个` : "",
    ].filter(Boolean);
    return {
      statusText: "扫描中",
      meta: activeRoot ? [`正在扫描「${activeRoot.label || activeRoot.id}」`, ...metaParts].join(" · ") : metaParts.join(" · "),
      percent,
    };
  }
  if (snapshot.status === "error") {
    return {
      statusText: "扫描失败",
      meta: snapshot.error || "媒体库扫描失败。",
      percent: null,
    };
  }
  return {
    statusText: "扫描完成",
    meta: [
      rootsTotal > 0 ? `已扫描 ${rootsCompleted}/${rootsTotal} 个媒体库` : "已扫描媒体库",
      `共 ${fileCount} 个文件`,
      snapshot.changedFiles > 0 ? `新增或改动 ${formatScanFileCount(snapshot.changedFiles)} 个` : "",
    ].filter(Boolean).join(" · "),
    percent: null,
  };
}
