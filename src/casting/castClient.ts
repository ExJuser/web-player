import { fetchLocalJson } from "../localApiClient";
import type { CastDiscoveryResponse, CastSession, StartDlnaCastRequest } from "./castTypes";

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
