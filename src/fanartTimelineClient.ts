import { fetchLocalJson } from "./localApiClient";

export type FanartTimelineConfidence = "exact" | "approximate" | "none";

export type FanartTimelineEntry = {
  name: string;
  width: number;
  height: number;
  isLandscape16x9: boolean;
  status: "matched" | "unmatched";
  confidence: FanartTimelineConfidence;
  timestampSeconds: number | null;
  score: number;
  hiResScore: number;
};

export type FanartTimelineSummary = {
  total: number;
  landscapeCount: number;
  exactCount: number;
  approximateCount: number;
  matchedCount: number;
  unmatchedCount: number;
};

export type FanartTimelineResult = {
  algorithmVersion: number;
  fanartsSignature: string;
  videoDurationSeconds: number;
  updatedAt: number;
  summary: FanartTimelineSummary;
  items: FanartTimelineEntry[];
};

export type FanartTimelineJobState = "queued" | "scanning" | "refining" | "done" | "cancelled" | "failed";

export type FanartTimelineJob = {
  jobId: string;
  rootId: string;
  relativePath: string;
  state: FanartTimelineJobState;
  phase: string;
  phaseLabel: string;
  done: number;
  total: number;
  matchedCount: number;
  error: string | null;
  startedAt: number;
  updatedAt: number;
  finishedAt: number | null;
  result: FanartTimelineResult | null;
};

export type FanartTimelineQueryResponse =
  | { status: "cached"; cache: FanartTimelineResult }
  | { status: "running"; job: FanartTimelineJob }
  | { status: "idle"; fanartCount: number }
  | { status: "unavailable"; reason: string };

export type FanartTimelineStartResponse =
  | { status: "cached"; cache: FanartTimelineResult }
  | { status: "running"; job: FanartTimelineJob };

export function queryFanartTimeline(input: { rootId: string; relativePath: string }) {
  return fetchLocalJson<FanartTimelineQueryResponse>("/api/media/fanart-timeline/query", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function startFanartTimeline(input: { rootId: string; relativePath: string; force?: boolean }) {
  return fetchLocalJson<FanartTimelineStartResponse>("/api/media/fanart-timeline/start", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function fetchFanartTimelineJob(jobId: string) {
  return fetchLocalJson<{ job: FanartTimelineJob }>(
    `/api/media/fanart-timeline/job?jobId=${encodeURIComponent(jobId)}`,
    { method: "GET" },
  );
}

export function cancelFanartTimelineJob(jobId: string) {
  return fetchLocalJson<{ job: FanartTimelineJob }>(
    `/api/media/fanart-timeline/job?jobId=${encodeURIComponent(jobId)}`,
    { method: "DELETE" },
  );
}
