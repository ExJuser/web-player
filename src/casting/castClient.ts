import { fetchLocalJson } from "../localApiClient";
import type { CastDiscoveryResponse, CastEnhancementCapabilities, CastMediaToken, CastSession, StartDlnaCastRequest } from "./castTypes";

export function readCastEnhancementCapabilities() {
  return fetchLocalJson<CastEnhancementCapabilities>("/api/cast/enhancement");
}

/**
 * 能力探测的共享缓存：探测结果在服务端是进程内缓存的，但播放器投屏与挂机挂机投屏
 * 是两个控制器，各自挂载时都会请求一次。共用同一个 promise 只发一次请求，
 * 也让两处的开关拿到同一份结论（失败不缓存，下一次挂载重新探测）。
 */
let enhancementCapabilitiesPromise: Promise<CastEnhancementCapabilities> | null = null;

export function readSharedCastEnhancementCapabilities() {
  if (!enhancementCapabilitiesPromise) {
    enhancementCapabilitiesPromise = readCastEnhancementCapabilities().catch((error) => {
      enhancementCapabilitiesPromise = null;
      throw error;
    });
  }
  return enhancementCapabilitiesPromise;
}

export function discoverDlnaDevices() {
  return fetchLocalJson<CastDiscoveryResponse>("/api/cast/dlna/discovery", { method: "POST" });
}

export function startDlnaCast(request: StartDlnaCastRequest) {
  return fetchLocalJson<CastSession>("/api/cast/sessions", {
    method: "POST",
    body: JSON.stringify(request),
  });
}

export function readCastSession(sessionId: string) {
  return fetchLocalJson<CastSession>(`/api/cast/sessions/${encodeURIComponent(sessionId)}`);
}

export function listCastSessions(signal?: AbortSignal) {
  return fetchLocalJson<{ sessions: CastSession[]; updatedAt: number }>("/api/cast/sessions", { signal });
}

export function sendCastCommand(sessionId: string, command: Record<string, unknown>) {
  return fetchLocalJson<CastSession>(`/api/cast/sessions/${encodeURIComponent(sessionId)}`, {
    method: "PATCH",
    body: JSON.stringify(command),
  });
}

export function stopCastSession(sessionId: string) {
  return fetchLocalJson<{ ok: boolean; remoteStopConfirmed: boolean }>(
    `/api/cast/sessions/${encodeURIComponent(sessionId)}`,
    { method: "DELETE" },
  );
}

export function createCastMediaToken(request: Omit<StartDlnaCastRequest, "protocol" | "deviceId" | "currentTime" | "playbackRate" | "autoplay" | "title">) {
  return fetchLocalJson<CastMediaToken>("/api/cast/media-tokens", {
    method: "POST",
    body: JSON.stringify(request),
  });
}

export function refreshCastMediaToken(tokenId: string) {
  return fetchLocalJson<{ id: string; expiresAt: number }>(`/api/cast/media-tokens/${encodeURIComponent(tokenId)}`, {
    method: "PATCH",
  });
}

export function revokeCastMediaToken(tokenId: string) {
  return fetchLocalJson<{ ok: boolean }>(`/api/cast/media-tokens/${encodeURIComponent(tokenId)}`, {
    method: "DELETE",
  });
}
