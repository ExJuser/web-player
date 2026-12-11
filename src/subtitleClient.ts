import { fetchLocalJson } from "./localApiClient";
import type { SubtitleItem } from "./playerTypes";

/**
 * 字幕相关的接口调用（审计文档 F-3：App 原先自己 `fetchJson` 拼 body）。
 *
 * 单独一个模块而不是放进 `subtitleMedia.ts`：那边是纯媒体逻辑，被 `tests/subtitle-media.test.mjs`
 * 直接 import 进 node 测试加载器，而那个加载器不解析无扩展名的相对导入
 * （给它加 `./localApiClient` 会让测试连模块都加载不了）。接口形状收在这里。
 */
export async function fetchTranslatedSubtitle(input: { rootId: string; relativePath: string }) {
  const result = await fetchLocalJson<{ subtitle: SubtitleItem | null }>("/api/subtitles/translated", {
    method: "POST",
    body: JSON.stringify(input),
  });
  return result.subtitle;
}

export type OnlineSubtitleCandidate = {
  id: string;
  provider: string;
  providerLabel: string;
  title: string;
  format: "srt" | "ass" | "ssa" | "vtt";
  languages: string[];
  durationMs: number | null;
  durationDiffSeconds: number | null;
  exactHashMatch?: boolean;
  downloadUrl: string;
  detailUrl: string | null;
};

export type OnlineSubtitleProviderStatus = {
  provider: string;
  label: string;
  ok: boolean;
  count: number;
  error: string | null;
};

export type OnlineSubtitleFallbackLink = {
  provider: string;
  label: string;
  url: string;
};

export type OnlineSubtitleSearchResponse = {
  query: string;
  usedCid?: boolean;
  results: OnlineSubtitleCandidate[];
  providerStatuses: OnlineSubtitleProviderStatus[];
  fallbackLinks: OnlineSubtitleFallbackLink[];
};

export type OnlineSubtitleDownloadResponse =
  | {
      status: "saved";
      subtitle: SubtitleItem;
      bytes: number;
    }
  | {
      status: "exists";
      existingFileName: string;
      targetRelativePath: string;
      format: "srt" | "ass" | "ssa" | "vtt";
      bytes: number;
    }
  | {
      status: "content";
      content: string;
      format: "srt" | "ass" | "ssa" | "vtt";
      bytes: number;
    };

export async function fetchMatchingSubtitles(input: { rootId: string; relativePath: string }) {
  const result = await fetchLocalJson<{ subtitles: SubtitleItem[] }>("/api/subtitles/matching", {
    method: "POST",
    body: JSON.stringify(input),
  });
  return Array.isArray(result.subtitles) ? result.subtitles : [];
}

export async function searchOnlineSubtitles(input: {
  query: string;
  videoDurationSeconds?: number | null;
  rootId?: string;
  relativePath?: string;
}) {
  return await fetchLocalJson<OnlineSubtitleSearchResponse>("/api/subtitles/online/search", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export async function downloadOnlineSubtitle(input: {
  downloadUrl: string;
  format?: string;
  convertToSimplified?: boolean;
  rootId?: string;
  relativePath?: string;
  overwrite?: boolean;
}) {
  return await fetchLocalJson<OnlineSubtitleDownloadResponse>("/api/subtitles/online/download", {
    method: "POST",
    body: JSON.stringify(input),
  });
}
