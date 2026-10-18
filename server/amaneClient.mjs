/**
 * Amane 本地服务的 HTTP 客户端。
 *
 * 只负责“说清楚 Amane 的接口”，不负责任务状态机（见 metadataScrapeTaskQueue）和
 * 文件迁移（见 src/videoIdentityReconcile / playerLibraryUtils）。
 *
 * 设计约束：
 * - token 只存在服务端，错误信息里不回传 token / 完整 URL；
 * - 所有路径按 Windows → POSIX + NFC + 小写比较，避免 `E:\学习资料` 与 `E:/学习资料` 对不上；
 * - fetch / sleep / now 都可注入，测试不依赖实时网络。
 */

export class AmaneClientError extends Error {
  constructor(message, { code = "amane_error", status = 0, details = null } = {}) {
    super(message);
    this.name = "AmaneClientError";
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export function normalizeAmanePath(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return "";
  let normalized = raw.replace(/\\/gu, "/").normalize("NFC");
  normalized = normalized.replace(/\/+$/u, "");
  return normalized.toLowerCase();
}

export function isPathInsideAmaneRoot(childPath, rootPath) {
  const child = normalizeAmanePath(childPath);
  const root = normalizeAmanePath(rootPath);
  if (!child || !root) return false;
  return child === root || child.startsWith(`${root}/`);
}

export function parentPathOf(value) {
  const normalized = String(value ?? "").trim().replace(/\\/gu, "/").replace(/\/+$/u, "");
  const index = normalized.lastIndexOf("/");
  if (index <= 0) return normalized;
  return normalized.slice(0, index);
}

function createAbortBudget(timeoutMs, externalSignal) {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, Math.max(1, Number(timeoutMs) || 15000));
  if (timer.unref) timer.unref();
  const onAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) controller.abort();
    else externalSignal.addEventListener("abort", onAbort, { once: true });
  }
  return {
    signal: controller.signal,
    get timedOut() {
      return timedOut;
    },
    dispose() {
      clearTimeout(timer);
      externalSignal?.removeEventListener?.("abort", onAbort);
    },
  };
}

const terminalTaskStatuses = new Set(["done", "failed", "cancelled", "interrupted"]);

export function isTerminalAmaneTask(task) {
  return terminalTaskStatuses.has(String(task?.status ?? "").toLowerCase());
}

export function createAmaneClient({
  baseUrl,
  token = "",
  fetchImpl = globalThis.fetch,
  timeoutMs = 15000,
  pollIntervalMs = 1000,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  now = Date.now,
} = {}) {
  const normalizedBaseUrl = String(baseUrl ?? "").trim().replace(/\/+$/u, "");
  if (!/^https?:\/\//iu.test(normalizedBaseUrl)) {
    throw new AmaneClientError("Amane 地址必须是 http(s) URL。", { code: "invalid_base_url" });
  }
  if (typeof fetchImpl !== "function") {
    throw new AmaneClientError("当前运行环境没有 fetch。", { code: "fetch_unavailable" });
  }

  const request = async (path, { method = "GET", body = null, signal = null, requestTimeoutMs = timeoutMs } = {}) => {
    const budget = createAbortBudget(requestTimeoutMs, signal);
    try {
      const response = await fetchImpl(`${normalizedBaseUrl}${path}`, {
        method,
        headers: {
          Accept: "application/json",
          ...(body === null ? {} : { "Content-Type": "application/json" }),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: body === null ? undefined : JSON.stringify(body),
        signal: budget.signal,
      });
      if (!response.ok) {
        let detail = "";
        try {
          detail = await response.text();
        } catch {
          detail = "";
        }
        const status = Number(response.status) || 0;
        const code = status === 401 ? "unauthorized" : status === 404 ? "not_found" : "http_error";
        throw new AmaneClientError(
          status === 401 ? "Amane Token 无效或已更换。" : `Amane 返回 HTTP ${status}。`,
          { code, status, details: detail.slice(0, 500) },
        );
      }
      if (response.status === 204) return null;
      return await response.json();
    } catch (error) {
      if (error instanceof AmaneClientError) throw error;
      if (budget.timedOut) {
        throw new AmaneClientError("Amane 请求超时。", { code: "timeout" });
      }
      if (signal?.aborted) {
        throw new AmaneClientError("请求已取消。", { code: "aborted" });
      }
      throw new AmaneClientError("无法连接 Amane，请确认服务已启动。", {
        code: "unreachable",
        details: error instanceof Error ? error.message : String(error),
      });
    } finally {
      budget.dispose();
    }
  };

  const health = () => request("/api/health", { requestTimeoutMs: Math.min(timeoutMs, 5000) });
  const listLibraries = () => request("/api/libraries");
  const listMedia = ({ libraryId, search = "", limit = 200 } = {}) => {
    const query = new URLSearchParams();
    if (Number.isFinite(Number(libraryId))) query.set("library_id", String(libraryId));
    if (search) query.set("search", search);
    query.set("limit", String(Math.min(200, Math.max(1, Number(limit) || 200))));
    return request(`/api/media?${query.toString()}`);
  };
  const getMedia = (mediaId) => request(`/api/media/${encodeURIComponent(String(mediaId))}`);
  const listActors = ({ search = "", limit = 200, offset = 0 } = {}) => {
    const query = new URLSearchParams();
    if (search) query.set("search", search);
    query.set("limit", String(Math.min(200, Math.max(1, Number(limit) || 200))));
    query.set("offset", String(Math.max(0, Number(offset) || 0)));
    return request(`/api/actors?${query.toString()}`);
  };
  const getTask = (taskId) => request(`/api/tasks/${encodeURIComponent(String(taskId))}`);
  const refresh = ({ libraryId, path }) => request("/api/tasks", {
    method: "POST",
    body: { type: "refresh", library_id: libraryId, path, scan: ["add"], scrape: [] },
  });
  const scrape = ({ mediaId, number = null, useCache = null }) => request("/api/tasks", {
    method: "POST",
    body: {
      type: "scrape",
      media_id: mediaId,
      ...(number ? { number } : {}),
      ...(useCache === null ? {} : { use_cache: useCache }),
    },
  });
  const organize = ({ libraryId, mediaFileIds, writeNfo = null }) => request("/api/tasks", {
    method: "POST",
    body: {
      type: "organize",
      library_id: libraryId,
      media_file_ids: mediaFileIds,
      ...(writeNfo === null ? {} : { write_nfo: writeNfo }),
    },
  });
  const cancelTask = (taskId) => request("/api/tasks/batch", {
    method: "POST",
    body: { action: "cancel", task_ids: [taskId] },
  });

  const waitForTask = async (taskId, { signal = null, timeoutMs: waitTimeoutMs = 10 * 60 * 1000, onProgress = null } = {}) => {
    const startedAt = now();
    let lastTask = null;
    for (;;) {
      if (signal?.aborted) throw new AmaneClientError("任务已取消。", { code: "aborted" });
      lastTask = await getTask(taskId);
      if (typeof onProgress === "function") onProgress(lastTask);
      if (isTerminalAmaneTask(lastTask)) return lastTask;
      if (now() - startedAt > waitTimeoutMs) {
        throw new AmaneClientError("等待 Amane 任务超时。", { code: "task_timeout", details: lastTask });
      }
      await sleep(pollIntervalMs);
    }
  };

  const findMediaByPath = async ({ libraryId, absolutePath, signal = null }) => {
    const normalizedPath = normalizeAmanePath(absolutePath);
    if (!normalizedPath) return null;
    const parentPath = parentPathOf(absolutePath);
    const fileName = String(absolutePath).split(/[\\/]/u).pop() ?? "";
    const find = async () => {
      // 不要拿完整路径做搜索词：Amane 库里可能以反斜杠存 Windows 路径，
      // 而调用方传的是正斜杠，ilike 会直接漏掉。用文件名定位，再按归一化路径精确比对。
      const result = await listMedia({ libraryId, search: fileName, limit: 200 });
      const items = Array.isArray(result?.items) ? result.items : [];
      return items.find((item) => normalizeAmanePath(item?.path) === normalizedPath) ?? null;
    };
    const found = await find();
    if (found) return found;

    // 没索引过就先刷新所在目录；只刷新这一层，不做整库扫描。
    const refreshTask = await refresh({ libraryId, path: parentPath });
    if (refreshTask?.id) {
      await waitForTask(refreshTask.id, { signal, timeoutMs: 2 * 60 * 1000 });
    }
    return find();
  };

  const findLibraryForRoot = async (rootPath) => {
    const libraries = await listLibraries();
    const items = Array.isArray(libraries?.items) ? libraries.items : [];
    const target = normalizeAmanePath(rootPath);
    return items.find((library) => normalizeAmanePath(library?.path) === target) ?? null;
  };

  return {
    baseUrl: normalizedBaseUrl,
    health,
    listLibraries,
    listMedia,
    listActors,
    getMedia,
    getTask,
    refresh,
    scrape,
    organize,
    cancelTask,
    waitForTask,
    findMediaByPath,
    findLibraryForRoot,
  };
}
