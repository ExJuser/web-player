import { useCallback, useEffect, useRef, useState, type MutableRefObject } from "react";

import {
  AmaneActorDirectoryError,
  fetchAmaneActorDirectory,
  mergeAmaneActorProfiles,
  type ActorProfileSyncState,
} from "./amaneActorDirectory";
import type { ActorProfileStore } from "./playerTypes";

const defaultThrottleMs = 60 * 1000;

export type ActorProfileSyncResult = {
  state: ActorProfileSyncState;
  refresh: (options?: { force?: boolean }) => Promise<void>;
};

/**
 * 从 Amane 同步演员资料（性别 / 身高 / 三围 / 别名）。
 *
 * 只在启动后与用户显式刷新时联网；Amane 没配置时把状态标成 disabled，
 * 演员视图据此说明"为什么男性演员没被过滤"，而不是静默保持原样。
 */
export function useActorProfileSync({
  enabled,
  profilesRef,
  onProfilesMerged,
}: {
  enabled: boolean;
  profilesRef: MutableRefObject<ActorProfileStore>;
  onProfilesMerged: (profiles: ActorProfileStore) => Promise<boolean>;
}): ActorProfileSyncResult {
  const [state, setState] = useState<ActorProfileSyncState>({ status: "idle", syncedAt: null, message: "" });
  const inFlightRef = useRef<Promise<void> | null>(null);
  const lastAttemptAtRef = useRef(0);
  const mergedHandlerRef = useRef(onProfilesMerged);
  mergedHandlerRef.current = onProfilesMerged;

  const refresh = useCallback(async ({ force = false }: { force?: boolean } = {}) => {
    if (inFlightRef.current) {
      await inFlightRef.current;
      return;
    }
    const now = Date.now();
    if (!force && now - lastAttemptAtRef.current < defaultThrottleMs) return;
    lastAttemptAtRef.current = now;
    const run = (async () => {
      setState((previous) => ({
        status: "loading",
        syncedAt: previous.syncedAt,
        message: "正在同步 Amane 演员资料…",
      }));
      try {
        const directory = await fetchAmaneActorDirectory({ refresh: force });
        const merged = mergeAmaneActorProfiles(profilesRef.current, directory.items);
        if (merged.updatedCount > 0) {
          const saved = await mergedHandlerRef.current(merged.profiles);
          if (!saved) throw new Error("演员资料保存失败。");
        }
        const warning = directory.warning;
        setState({
          status: "ready",
          syncedAt: directory.fetchedAt || Date.now(),
          message: warning
            || `已同步 ${merged.matchedCount} 位演员的资料（性别 / 身高 / 三围按 Amane 现有数据补全）。`,
        });
      } catch (error) {
        const disabled = error instanceof AmaneActorDirectoryError
          && (error.status === 409 || error.code === "METADATA_PROVIDER_NOT_CONFIGURED");
        setState((previous) => ({
          status: disabled ? "disabled" : "error",
          syncedAt: previous.syncedAt,
          message: disabled
            ? "未配置 Amane 刮削服务：补不到演员性别、身高和三围，男性演员也不会被过滤。"
            : `同步 Amane 演员资料失败：${error instanceof Error ? error.message : String(error)}`,
        }));
      }
    })();
    inFlightRef.current = run;
    try {
      await run;
    } finally {
      inFlightRef.current = null;
    }
  }, [profilesRef]);

  useEffect(() => {
    if (!enabled) return;
    void refresh();
  }, [enabled, refresh]);

  return { state, refresh };
}
