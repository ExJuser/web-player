export type ClientLadaConfig = { available: boolean };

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
