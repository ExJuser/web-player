import { fetchLocalJson } from "./localApiClient";

/**
 * 元数据刮削任务的客户端接口。
 *
 * 和 `mediaVideoClient.ts` 同一个原则：接口路径只在这里出现，视图层不拼 `/api/...`。
 */

export type MetadataScrapeTaskState =
  | "queued"
  | "scraping"
  | "scraped"
  | "organizing"
  | "migrating"
  | "deferred"
  | "cancelling"
  | "done"
  | "failed"
  | "cancelled"
  | "interrupted";

export type MetadataScrapeTask = {
  id: string;
  provider: string;
  state: MetadataScrapeTaskState;
  phase: "scrape" | "organize" | "migrate" | string;
  rootId: string;
  relativePath: string;
  videoId: string;
  videoName: string;
  nfoStatus: "none" | "parsed" | "invalid" | "tooLarge" | string;
  isRescrape: boolean;
  done: number;
  total: number;
  currentLabel: string;
  externalMediaId: number | null;
  newRelativePath: string;
  newVideoId: string;
  errorCode: string;
  errorMessage: string;
  attempt: number;
  createdAt: number;
  updatedAt: number;
  startedAt: number;
  finishedAt: number;
};

export type MetadataScrapeTaskList = {
  tasks: MetadataScrapeTask[];
  task: MetadataScrapeTask | null;
};

const terminalScrapeStates: ReadonlySet<MetadataScrapeTaskState> = new Set(["done", "failed", "cancelled", "interrupted"]);

export function isTerminalMetadataScrapeTask(task: Pick<MetadataScrapeTask, "state">) {
  return terminalScrapeStates.has(task.state);
}

export type MetadataProviderStatus = {
  configured: boolean;
  baseUrl: string;
};

export type MetadataScrapeStartInput = {
  rootId: string;
  relativePath: string;
  videoId: string;
  videoName: string;
  nfoStatus: string;
  isRescrape: boolean;
  deferOrganize: boolean;
  number?: string | null;
};

export type MetadataTaskBadge = {
  label: string;
  tone: "active" | "deferred" | "failed";
};

export function fetchMetadataProviderStatus() {
  return fetchLocalJson<MetadataProviderStatus>("/api/metadata/provider-status");
}

export function fetchMetadataScrapeTasks() {
  return fetchLocalJson<MetadataScrapeTaskList>("/api/metadata/tasks");
}

export function startMetadataScrape(input: MetadataScrapeStartInput) {
  return fetchLocalJson<{ task: MetadataScrapeTask; duplicate: boolean }>("/api/metadata/tasks", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function cancelMetadataScrapeTask(taskId: string) {
  return fetchLocalJson<MetadataScrapeTask>(`/api/metadata/tasks/${encodeURIComponent(taskId)}`, {
    method: "DELETE",
  });
}

export function retryMetadataScrapeTask(taskId: string) {
  return fetchLocalJson<{ task: MetadataScrapeTask; duplicate: boolean }>(
    `/api/metadata/tasks/${encodeURIComponent(taskId)}/retry`,
    { method: "POST", body: "{}" },
  );
}

export function resumeMetadataScrapeTask(taskId: string) {
  return fetchLocalJson<MetadataScrapeTask>(
    `/api/metadata/tasks/${encodeURIComponent(taskId)}/resume`,
    { method: "POST", body: "{}" },
  );
}
