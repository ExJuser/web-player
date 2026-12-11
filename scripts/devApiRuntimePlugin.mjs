/**
 * dev server 的「API 运行时热加载」插件（vite 胶水）。
 *
 * 这个文件是**壳**：它只做三件事——
 * 1. `configResolved` 里把 `server/**`、`shared/**`、服务端用的 `src/` 内核从 vite 的
 *    `configFileDependencies` 里摘掉。留着它们，改一个文件就是 `restartServer()`：
 *    关 websocket → 客户端 `location.reload()`，同时正在跑的 ffmpeg 子进程被收掉。
 * 2. `configureServer` 里装一个**只在进程内换运行时**的宿主（`devApiRuntimeReload.mjs`），
 *    并把中间件委托给它；文件变更由宿主自己热加载，不再碰 vite 的生命周期。
 * 3. 暴露一个只读状态接口 `GET /api/dev/runtime-status`（仅回环地址），
 *    让"热加载在不在跑、为什么还在等、上一次为什么失败"有可查的出口。
 *
 * 壳自己留在 vite 的 config 依赖里：改这个文件、`devApiRuntimeReload.mjs`、
 * `devApiRuntimePlan.mjs` 或 `vite.config.ts` 仍然整机重启——壳没法自己热加载自己。
 */

import path from "node:path";

import { planApiRuntimeConfigDependencies, summarizeApiRuntimeFiles } from "./devApiRuntimePlan.mjs";
import { createApiRuntimeHost } from "./devApiRuntimeReload.mjs";

/** 只读状态接口：给热加载一个"看得见"的出口，不参与界面渲染。 */
export const apiRuntimeStatusPath = "/api/dev/runtime-status";

const runtimeEntryRelativePath = ["server", "playerDataApiPlugin.mjs"];

function sendJsonValue(response, status, value) {
  const body = Buffer.from(`${JSON.stringify(value, null, 2)}\n`, "utf8");
  response.statusCode = status;
  response.setHeader("Content-Type", "application/json; charset=utf-8");
  response.setHeader("Cache-Control", "no-store");
  response.setHeader("Content-Length", String(body.length));
  response.end(body);
}

/**
 * 状态接口只对回环地址说话。
 *
 * dev server 默认绑 127.0.0.1，但 `--host` 可以把它放到局域网里；热加载状态里有本地绝对路径，
 * 不能顺着这个口子漏出去。非回环一律交回业务分发（那边有 `evaluateApiRequestGuard` 兜底）。
 */
function isLoopbackRequest(request) {
  const address = request.socket?.remoteAddress ?? "";
  return address === "127.0.0.1" || address === "::1" || address === "::ffff:127.0.0.1";
}

/**
 * 运行时的监听地址（首页那行局域网地址要判断"是否只绑了回环"）。
 * `host: true` 在 vite 里就是"所有网卡"，统一折算成 0.0.0.0；没配就返回空串，
 * 由 localNetworkInfo 回落判断，不在 dev 侧另写一套回环名单。
 */
function resolveViteBindHost(server) {
  const host = server.config?.server?.host;
  if (host === true) return "0.0.0.0";
  return typeof host === "string" && host ? host : "";
}

export function devApiRuntimePlugin({ projectRoot, env = {} } = {}) {
  const root = path.resolve(String(projectRoot ?? process.cwd()));
  const entryPath = path.join(root, ...runtimeEntryRelativePath);
  let plan = null;
  let host = null;
  let teardown = null;

  async function startRuntimeServer(server, { watch }) {
    const logger = server.config?.logger ?? console;
    host = createApiRuntimeHost({
      projectRoot: root,
      entryPath,
      env,
      bindHost: resolveViteBindHost(server),
      // vite 的 httpServer 在 configureServer 阶段可能还没建好，按需现取。
      resolveHttpServer: () => server.httpServer ?? null,
      plan,
      logger,
    });
    await host.initialize();
    if (plan?.excludedConfigDependencies?.length) {
      logger.info(
        `[api-runtime] 已接管 ${plan.excludedConfigDependencies.length} 个 config 依赖：`
        + `${summarizeApiRuntimeFiles(plan.excludedConfigDependencies, { projectRoot: root, limit: 4 })}`
        + "；改这些文件改成进程内热加载，不再重启 vite、不再刷新页面。",
        { timestamp: true },
      );
    }
    if (!watch) logger.info("[api-runtime] preview 模式：装载一次运行时，不做热加载。", { timestamp: true });

    // 收尾之后（vite 正在关停）host 可能是 null，这里不能假设它还在。
    const readStatus = () => (host ? host.getStatus() : Promise.resolve(null));

    server.middlewares.use((request, response, next) => {
      const pathname = String(request.url ?? "").split("?")[0];
      if (pathname === apiRuntimeStatusPath) {
        if (request.method !== "GET" || !isLoopbackRequest(request)) {
          next();
          return;
        }
        void readStatus().then(
          (status) => sendJsonValue(response, status ? 200 : 503, status ?? { error: "dev server 正在关停。" }),
          (error) => sendJsonValue(response, 500, { error: error?.message ?? String(error) }),
        );
        return;
      }
      const handler = host?.getHandler();
      if (handler) {
        handler(request, response, next);
        return;
      }
      // 运行时装不起来（比如刚启动时源码就是坏的）只能对 API 说"暂时不可用"：
      // 前端页面、静态资源照旧交给 vite，项目不会因为服务端一次语法错误整页打不开。
      if (!pathname.startsWith("/api/")) {
        next();
        return;
      }
      void readStatus().then(
        (status) => sendJsonValue(response, 503, {
          error: "API 运行时尚未装载成功，改好服务端文件后会自动重试。",
          detail: status?.lastFailure ?? null,
        }),
        () => sendJsonValue(response, 503, { error: "API 运行时尚未装载成功。" }),
      );
    });

    const onFileEvent = (file) => {
      if (!host || !host.isWatchedPath(file)) return;
      host.scheduleReload({ files: [file], source: "watch" });
    };
    if (watch && server.watcher) {
      server.watcher.on("change", onFileEvent);
      server.watcher.on("add", onFileEvent);
      server.watcher.on("unlink", onFileEvent);
    }

    teardown = async () => {
      if (watch && server.watcher) {
        server.watcher.off("change", onFileEvent);
        server.watcher.off("add", onFileEvent);
        server.watcher.off("unlink", onFileEvent);
      }
      const runtime = host;
      host = null;
      // vite 真的要走了（退出、或改了壳/配置导致的整机重启）：把这一代运行时的收尾跑掉，
      // 别留下还在写盘的 ffmpeg 子进程与占着设备却不推进的投屏会话。
      await runtime?.dispose();
    };
    server.httpServer?.once("close", () => {
      void teardown?.();
    });
  }

  return {
    name: "local-web-player-dev-api-runtime",
    configResolved(config) {
      const resolved = planApiRuntimeConfigDependencies({
        projectRoot: root,
        configFileDependencies: config.configFileDependencies ?? [],
      });
      plan = resolved;
      // 关键一步：这些文件不再让 vite 整机重启。watcher 仍然监听项目根（它们都在根下面），
      // 所以变更事件照样会来，只是改由上面的宿主处理。
      config.configFileDependencies = resolved.keptConfigDependencies;
    },
    async configureServer(server) {
      await startRuntimeServer(server, { watch: true });
    },
    async configurePreviewServer(server) {
      await startRuntimeServer(server, { watch: false });
    },
  };
}
