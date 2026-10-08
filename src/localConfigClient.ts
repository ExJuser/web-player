import { fetchLocalJson } from "./localApiClient";
import type { LocalConfig, UpsertMediaRootResponse, UpdateMediaRootInfoResponse, LocalMediaRoot } from "./mediaRootScanCache";

export type ClientLadaConfig = { available: boolean };

/**
 * 本地配置与媒体根目录的读写入口（审计文档 F-3：App 原先自己 `fetchJson` 打这几个接口，
 * 于是"接口长什么样"散在视图层）。
 */
export function loadLocalConfig() {
  return fetchLocalJson<LocalConfig>("/api/local-config");
}

export type UpsertMediaRootPayload = {
  label: string;
  path: string;
  source: string;
  localPath?: string;
  allowDuplicatePath?: boolean;
};

export function upsertLocalMediaRoot(payload: UpsertMediaRootPayload) {
  return fetchLocalJson<UpsertMediaRootResponse>("/api/local-config/media-root", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function removeLocalMediaRoot(id: string) {
  return fetchLocalJson<LocalConfig & { mediaRoot: LocalMediaRoot }>("/api/local-config/media-root", {
    method: "DELETE",
    body: JSON.stringify({ id }),
  });
}

export type { UpdateMediaRootInfoResponse };

export function normalizeClientLocalConfig<T extends { lada?: ClientLadaConfig; casting?: { enabled: boolean; gatewayPort: number } }>(
  config: T,
): T & { lada: ClientLadaConfig; casting: { enabled: boolean; gatewayPort: number } } {
  return {
    ...config,
    casting: config.casting ?? { enabled: true, gatewayPort: 3002 },
    lada: config.lada ?? { available: false },
  };
}

export function shouldAutoScanGlobalMediaLibrary(_config: { mediaRoots?: unknown[] }) {
  return false;
}

export function supportsServerFileAccess(root: { source?: string; localPath?: string } | null | undefined) {
  return Boolean(root && (root.source !== "browser" || root.localPath));
}
