export type LiveHlsSessionResponse = {
  sessionId: string;
  playlistUrl: string;
  duration: number;
  segmentDuration: number;
  segmentCount: number;
  videoMode: "copy" | "transcode";
  videoEncoder: string;
  audioMode: "none" | "copy" | "transcode";
};

const LIVE_HLS_SESSIONS_ENDPOINT = "/api/media-live-hls/sessions";

export async function createLiveHlsSession(
  input: { rootId: string; relativePath: string; startSeconds?: number },
  signal?: AbortSignal,
): Promise<LiveHlsSessionResponse> {
  const response = await fetch(LIVE_HLS_SESSIONS_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
    signal,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(typeof data?.error === "string" && data.error ? data.error : `启动实时播放失败（HTTP ${response.status}）。`);
  }
  return data as LiveHlsSessionResponse;
}

export async function deleteLiveHlsSession(sessionId: string): Promise<void> {
  if (!sessionId) return;
  await fetch(`${LIVE_HLS_SESSIONS_ENDPOINT}/${encodeURIComponent(sessionId)}`, {
    method: "DELETE",
  }).catch(() => undefined);
}

export function closeLiveHlsSessionBeacon(sessionId: string): void {
  if (!sessionId) return;
  const url = `${LIVE_HLS_SESSIONS_ENDPOINT}/${encodeURIComponent(sessionId)}/close`;
  if (typeof navigator !== "undefined" && typeof navigator.sendBeacon === "function") {
    navigator.sendBeacon(url, "");
    return;
  }
  void fetch(url, { method: "POST", keepalive: true }).catch(() => undefined);
}
