/**
 * dev server「API 运行时热加载」：在同一条进程里换掉 `server/playerDataApiPlugin.mjs` 那一份运行时。
 *
 * 为什么不是让 vite 重启：vite 的 `restartServer()` 会 `server.close()` → 向客户端发
 * `vite:ws:disconnect` → 客户端轮询到服务恢复后 `location.reload()`。所以"改文件就整页刷新"
 * 不是 HMR 的行为，而是重启的必然结果；同时旧实例正在跑的 ffmpeg 子进程都会被收掉。
 *
 * 这里的做法：
 * 1. 用 `module.registerHooks()` 给运行时依赖图挂一个 resolve 钩子，按**代次**追加查询串，
 *    于是 `import(entry)` 会把整张图（含叶子模块）重新求值——只重新 import 入口是不够的，
 *    嵌套 import 会命中上一代的缓存。
 * 2. 给运行时一个"假 server"：它只用到 `middlewares.use()` 与 `httpServer.once("close")`，
 *    所以抓到它注册的中间件即可；收尾（杀子进程、关投屏、删除中断）仍旧走它自己
 *    挂在 close 上的那段代码，不在运行时里另开一条收尾路径。
 * 3. 换运行时前先问旧运行时"现在能不能换"（见 `describeApiRuntimeBlockers`）：还有不能
 *    半路丢掉的活儿时排队等待，空闲后自动补上；投屏只记 note，当作可接受的中断。
 * 4. 装载失败（正在写的语法错误等）保留上一份运行时继续服务：项目不会因为一次手滑变成不可用。
 */

import { EventEmitter } from "node:events";
import { registerHooks } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  apiRuntimeBlockedRetryMs,
  apiRuntimeReloadDebounceMs,
  describeApiRuntimeBlockers,
  isApiRuntimeReloadableModulePath,
  isApiRuntimeWatchedPath,
  summarizeApiRuntimeFiles,
} from "./devApiRuntimePlan.mjs";

/** 代次查询串的名字：同一进程里只有这一份热加载器，名字固定便于排查 URL。 */
export const apiRuntimeGenerationParam = "devApiRuntime";

/** 装载钩子的登记键。vite 重启会在同一进程里重新求值配置文件，重复注册会叠出多份钩子。 */
const reloadHooksKey = Symbol.for("local-web-player.devApiRuntimeReloadHooks");

function ensureReloadHooks() {
  const registered = globalThis[reloadHooksKey];
  if (registered) return registered;
  const state = {
    generation: 0,
    isReloadableModule: () => false,
  };
  registerHooks({
    resolve(specifier, context, nextResolve) {
      const resolved = nextResolve(specifier, context);
      const url = resolved?.url;
      if (typeof url !== "string" || !url.startsWith("file:")) return resolved;
      let filePath;
      try {
        filePath = fileURLToPath(url.split(/[?#]/u)[0]);
      } catch {
        return resolved;
      }
      if (!state.isReloadableModule(filePath)) return resolved;
      const parsed = new URL(url);
      const generation = String(state.generation);
      if (parsed.searchParams.get(apiRuntimeGenerationParam) === generation) return resolved;
      parsed.searchParams.set(apiRuntimeGenerationParam, generation);
      return { ...resolved, url: parsed.href };
    },
  });
  globalThis[reloadHooksKey] = state;
  return state;
}

/**
 * 假 server：只实现运行时真正会碰的两处。
 *
 * `use()` 同时接受 `use(fn)` 与 `use("/path", fn)`（connect 的两种签名），
 * 顺序即中间件顺序，和真实 server 的 stack 语义一致。
 */
function createRuntimeFacade() {
  const handlers = [];
  const emitter = new EventEmitter();
  const middleware = {
    use(first, second) {
      const handler = typeof first === "function" ? first : second;
      if (typeof handler === "function") handlers.push(handler);
      return middleware;
    },
  };
  const httpServer = {
    once(event, listener) {
      emitter.once(event, listener);
      return httpServer;
    },
    on(event, listener) {
      emitter.on(event, listener);
      return httpServer;
    },
    off(event, listener) {
      emitter.off(event, listener);
      return httpServer;
    },
  };
  return {
    facade: { middlewares: middleware, httpServer },
    handlers,
    dispose() {
      emitter.emit("close");
    },
  };
}

/** connect 语义的分发器：依次调用运行时注册的中间件，都不处理就交回 vite。 */
export function createMiddlewareDispatcher(handlers) {
  return (request, response, next) => {
    let index = 0;
    let settled = false;
    const step = (error) => {
      if (settled) return;
      if (error) {
        settled = true;
        next(error);
        return;
      }
      const handler = handlers[index];
      index += 1;
      if (!handler) {
        settled = true;
        next();
        return;
      }
      try {
        const result = handler(request, response, step);
        if (result && typeof result.then === "function") {
          result.then(undefined, (thrown) => {
            if (settled) return;
            settled = true;
            next(thrown);
          });
        }
      } catch (thrown) {
        settled = true;
        next(thrown);
      }
    };
    step();
  };
}

export function createApiRuntimeHost({
  projectRoot = "",
  entryPath,
  env = {},
  bindHost = "",
  resolveHttpServer = null,
  plan = null,
  logger = console,
  debounceMs = apiRuntimeReloadDebounceMs,
  blockedRetryMs = apiRuntimeBlockedRetryMs,
} = {}) {
  if (typeof entryPath !== "string" || !entryPath) throw new Error("createApiRuntimeHost 需要 entryPath。");
  const hooks = ensureReloadHooks();
  hooks.isReloadableModule = (filePath) => isApiRuntimeReloadableModulePath(plan, filePath);

  let current = null;
  let disposed = false;
  let loading = null;
  let reloadTimer = null;
  let blockedTimer = null;
  let pending = null;
  let lastFailure = null;
  let lastReload = { generation: hooks.generation, at: Date.now(), durationMs: 0, files: [], source: "startup" };

  const logPrefix = "[api-runtime]";

  async function loadRuntime({ files = [], source = "watch" } = {}) {
    const startedAt = Date.now();
    // 每次装卸载前都按当前 plan 重新认一次口径：vite 重启会短暂存在两代宿主，谁在装卸载谁的。
    hooks.isReloadableModule = (filePath) => isApiRuntimeReloadableModulePath(plan, filePath);
    if (source !== "startup") hooks.generation += 1;
    const generation = hooks.generation;
    const module = await import(pathToFileURL(entryPath).href);
    const factory = module?.playerDataApiPlugin;
    if (typeof factory !== "function") {
      throw new Error(`${entryPath} 没有导出 playerDataApiPlugin()，无法热加载。`);
    }
    const runtime = createRuntimeFacade();
    const plugin = factory({ projectRoot, env, bindHost, resolveHttpServer });
    // 首次装载与 vite 重启时都是这一段：运行时的收尾逻辑挂在 httpServer 的 close 上，
    // 这里给的就是那个假 httpServer（见 `dispose`）。
    await plugin.configureServer(runtime.facade);
    const describeWork = typeof plugin.describeDevRuntimeWork === "function"
      ? plugin.describeDevRuntimeWork
      : null;
    return {
      generation,
      handler: createMiddlewareDispatcher(runtime.handlers),
      describeWork,
      dispose: async () => {
        runtime.dispose();
      },
      loadedAt: Date.now(),
      durationMs: Date.now() - startedAt,
      files,
      source,
    };
  }

  async function readBlockers() {
    if (typeof current?.describeWork !== "function") return { blocking: false, reasons: [], notes: [] };
    try {
      // 事实来自当前这一代运行时，判定口径在 `devApiRuntimePlan.mjs` 里只有一份。
      const facts = await current.describeWork();
      return describeApiRuntimeBlockers(facts);
    } catch (error) {
      // 读不到状态不能把热加载卡死：按"可热加载"处理，但要把原因说出来。
      logger.warn?.(`${logPrefix} 读取运行时状态失败（按可热加载处理）：${error?.message ?? error}`);
      return { blocking: false, reasons: [], notes: [] };
    }
  }

  function clearBlockedTimer() {
    if (blockedTimer) {
      clearTimeout(blockedTimer);
      blockedTimer = null;
    }
  }

  function scheduleBlockedRetry() {
    clearBlockedTimer();
    blockedTimer = setTimeout(() => {
      blockedTimer = null;
      void attemptReload();
    }, Math.max(50, Number(blockedRetryMs) || apiRuntimeBlockedRetryMs));
    blockedTimer.unref?.();
  }

  /**
   * 记一次变更：合并到同一个窗口里（agent 连存几个文件只热加载一次），窗口结束后再决定能不能真的换。
   * 不返回 Promise：调用方是文件监视回调，等待没有意义；要"立刻换并等结果"用 `reload()`。
   */
  function scheduleReload({ files = [], source = "watch", attempts = 0 } = {}) {
    if (disposed) return;
    const at = Date.now();
    if (!pending) pending = { requestedAt: at, files: new Set(), blockedReasons: [], attempts: 0, blockedLogged: false };
    pending.requestedAt = pending.requestedAt || at;
    for (const file of files) pending.files.add(file);
    pending.attempts = Math.max(pending.attempts, attempts);
    if (reloadTimer) clearTimeout(reloadTimer);
    reloadTimer = setTimeout(() => {
      reloadTimer = null;
      void attemptReload();
    }, Math.max(0, Number(debounceMs) || 0));
    reloadTimer.unref?.();
  }

  async function attemptReload() {
    if (disposed) return null;
    const request = pending;
    if (!request) return null;
    // 上一代还在装载：等它结束后重新走一遍（变更都合并在 pending 里，不会丢）。
    if (loading) {
      await loading.catch(() => undefined);
      if (disposed || !pending) return null;
      return attemptReload();
    }
    const blockers = await readBlockers();
    if (disposed) return null;
    if (blockers.blocking) {
      request.blockedReasons = blockers.reasons;
      request.blockedAt = Date.now();
      if (!request.blockedLogged) {
        request.blockedLogged = true;
        logger.info?.(`${logPrefix} 待热加载：${blockers.reasons.join("；")}。任务结束后自动加载。`, { timestamp: true });
      }
      scheduleBlockedRetry();
      return null;
    }
    for (const note of blockers.notes) logger.info?.(`${logPrefix} 注意：${note}`, { timestamp: true });

    // 判定是异步的（要问运行时），期间可能有新的变更合并进来、甚至另一次热加载已经接手。
    // 这里只在自己仍是"当前请求"时开跑：否则会拿旧文件白跑一趟，或者把新的 pending 抹掉。
    if (pending !== request) return null;
    const files = [...request.files];
    const source = request.source ?? "watch";
    const attempts = request.attempts ?? 0;
    pending = null;
    clearBlockedTimer();

    loading = (async () => {
      const next = await loadRuntime({ files, source });
      const previous = current;
      current = next;
      lastReload = { generation: next.generation, at: Date.now(), durationMs: next.durationMs, files, source };
      lastFailure = null;
      const described = summarizeApiRuntimeFiles(files, { projectRoot });
      logger.info?.(
        `${logPrefix} 热加载完成：第 ${next.generation} 代（${next.durationMs}ms，${source}，${described}）`,
        { timestamp: true },
      );
      if (previous) {
        // 旧运行时的收尾：它自己挂在 close 上的那段（交接任务所有权、杀子进程、关投屏）。
        await previous.dispose().catch((error) => {
          logger.warn?.(`${logPrefix} 旧运行时收尾失败：${error?.message ?? error}`);
        });
      }
      return next;
    })()
      .catch((error) => {
        lastFailure = {
          at: Date.now(),
          files,
          source,
          generation: hooks.generation,
          message: error?.message ?? String(error),
        };
        logger.error?.(
          `${logPrefix} 热加载失败，继续使用第 ${current?.generation ?? "-"} 代运行时：${lastFailure.message}`,
          { timestamp: true },
        );
        // 保存写了一半（语法错误、文件正被占用）时给一次延迟重试；仍失败就等下一次文件变更。
        if (attempts < 1) scheduleReload({ files, source: "retry", attempts: attempts + 1 });
        return null;
      })
      .finally(() => {
        loading = null;
      });
    return loading;
  }

  async function initialize() {
    if (current || disposed) return current;
    loading = (async () => {
      try {
        current = await loadRuntime({ source: "startup" });
        lastReload = { generation: current.generation, at: Date.now(), durationMs: current.durationMs, files: [], source: "startup" };
      } catch (error) {
        lastFailure = { at: Date.now(), files: [], source: "startup", generation: hooks.generation, message: error?.message ?? String(error) };
        logger.error?.(`${logPrefix} 运行时装载失败，API 暂时不可用（改好文件后会自动重试）：${lastFailure.message}`, { timestamp: true });
      }
      return current;
    })().finally(() => {
      loading = null;
    });
    return loading;
  }

  return {
    initialize,
    scheduleReload,
    /** 立刻换一次（不等防抖窗口）：测试与"用户主动要求"的路径用它。仍会尊重阻塞口径。 */
    reload(options = {}) {
      if (disposed) return Promise.resolve(null);
      if (!pending) pending = { requestedAt: Date.now(), files: new Set(), blockedReasons: [], attempts: 0, blockedLogged: false };
      for (const file of options.files ?? []) pending.files.add(file);
      if (options.source) pending.source = options.source;
      if (reloadTimer) {
        clearTimeout(reloadTimer);
        reloadTimer = null;
      }
      return attemptReload();
    },
    getHandler() {
      return current?.handler ?? null;
    },
    async getStatus() {
      const blockers = await readBlockers();
      return {
        entry: entryPath,
        generation: current?.generation ?? null,
        loadedAt: current?.loadedAt ?? null,
        lastReload,
        lastFailure,
        pending: pending
          ? {
            requestedAt: pending.requestedAt,
            files: [...pending.files],
            blockedReasons: pending.blockedReasons,
            waitingForTasks: Boolean(blockedTimer),
            attempts: pending.attempts ?? 0,
          }
          : null,
        blockers: blockers.reasons,
        notes: blockers.notes,
        debounceMs,
        blockedRetryMs,
      };
    },
    /** 这个变更文件算不算运行时模块（vite 胶水用它过滤 watcher 事件）。 */
    isWatchedPath(filePath) {
      return isApiRuntimeWatchedPath(plan, filePath);
    },
    async dispose() {
      if (disposed) return;
      disposed = true;
      if (reloadTimer) {
        clearTimeout(reloadTimer);
        reloadTimer = null;
      }
      clearBlockedTimer();
      pending = null;
      const runtime = current;
      current = null;
      await loading?.catch(() => undefined);
      await runtime?.dispose().catch(() => undefined);
    },
  };
}
