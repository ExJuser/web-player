import type { Plugin } from "vite";

/**
 * dev 热加载要问的"现在有什么活正在干"：只报事实，判定（哪些活算阻塞）在
 * `scripts/devApiRuntimePlan.mjs` 的 `describeApiRuntimeBlockers` 里。
 */
export type DevRuntimeWorkReport = {
  mediaProcessingTasks: Array<{
    kind?: string;
    videoName?: string;
    state?: string;
    progress?: number;
    externalOwner?: boolean;
  }>;
  cleanupStatus: string;
  castSessions: number;
};

export type PlayerDataApiPlugin = Plugin & {
  /** 非 vite hook：`scripts/devApiRuntimePlugin.mjs` 换运行时前读它。 */
  describeDevRuntimeWork?: () => Promise<DevRuntimeWorkReport>;
};

export function playerDataApiPlugin(options: {
  projectRoot: string;
  env: Record<string, string>;
}): PlayerDataApiPlugin;
