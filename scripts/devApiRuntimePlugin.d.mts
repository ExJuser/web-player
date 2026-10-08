import type { Plugin } from "vite";

/**
 * dev server 的 API 运行时热加载插件：`server/**`、`shared/**` 与服务端用的 `src/` 内核
 * 改动不再触发 vite 整机重启，改由插件在进程内换一份 API 运行时。
 */
export function devApiRuntimePlugin(options: {
  projectRoot: string;
  env: Record<string, string>;
}): Plugin;

/** 只读热加载状态接口（仅回环地址可访问）。 */
export const apiRuntimeStatusPath: string;
