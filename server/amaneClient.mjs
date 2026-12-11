/**
 * Amane 本地服务的 HTTP 客户端。
 *
 * 只负责“说清楚 Amane 的接口”，不负责任务状态机（见 metadataScrapeTaskQueue）和
 * 文件迁移（见 src/playerLibraryUtils）。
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

/** 演员头像不能超过这个体积：Amane 代理的是外部图片，超大文件不该拖垮本机内存。 */
const maxActorImageBytes = 12 * 1024 * 1024;

const privateHostPatterns = [
  /^localhost$/iu,
  /\.localhost$/iu,
  /^127\./u,
  /^10\./u,
  /^192\.168\./u,
  /^169\.254\./u,
  /^0\./u,
  /^::1$/iu,
  /^\[::1\]$/iu,
];

function isPrivateAmaneImageHost(hostname) {
  const host = String(hostname ?? "").trim().toLowerCase();
  if (!host) return true;
  if (privateHostPatterns.some((pattern) => pattern.test(host))) return true;
  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/u);
  if (ipv4) {
    const [first, second] = [Number(ipv4[1]), Number(ipv4[2])];
    if (first === 172 && second >= 16 && second <= 31) return true;
    if (first === 100 && second >= 64 && second <= 127) return true;
  }
  return false;
}

/**
 * 只允许把公网 http(s) 图片交给 Amane 的资源代理：
 * 本机/内网地址不进代理，避免演员资料里的坏 URL 被当成 SSRF 探针。
 */
export function isProxyableAmaneImageUrl(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return false;
  let url;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return false;
  if (url.username || url.password) return false;
  return !isPrivateAmaneImageHost(url.hostname);
}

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
  const getActor = (actorId) => request(`/api/actors/${encodeURIComponent(String(actorId))}`);
  const requestImage = async (path, { signal = null } = {}) => {
    const budget = createAbortBudget(Math.max(timeoutMs, 30000), signal);
    try {
      const response = await fetchImpl(`${normalizedBaseUrl}${path}`, {
        headers: {
          Accept: "image/*",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        signal: budget.signal,
      });
      if (!response.ok) {
        throw new AmaneClientError(`Amane 返回 HTTP ${response.status}。`, {
          code: response.status === 404 ? "not_found" : "http_error",
          status: Number(response.status) || 0,
        });
      }
      const contentType = String(response.headers.get("content-type") ?? "").trim().toLowerCase();
      if (!contentType.startsWith("image/")) {
        throw new AmaneClientError("Amane 返回的不是图片。", { code: "invalid_image" });
      }
      const buffer = Buffer.from(await response.arrayBuffer());
      if (!buffer.length || buffer.length > maxActorImageBytes) {
        throw new AmaneClientError("Amane 返回的图片体积异常。", { code: "invalid_image_size" });
      }
      return { buffer, contentType };
    } catch (error) {
      if (error instanceof AmaneClientError) throw error;
      if (budget.timedOut) throw new AmaneClientError("Amane 图片请求超时。", { code: "timeout" });
      if (signal?.aborted) throw new AmaneClientError("请求已取消。", { code: "aborted" });
      throw new AmaneClientError("无法从 Amane 读取演员图片。", {
        code: "unreachable",
        details: error instanceof Error ? error.message : String(error),
      });
    } finally {
      budget.dispose();
    }
  };
  /**
   * 把演员的 `image_urls` 解析成"本机能取到的候选图请求"。
   *
   * 一条记录里往往有多张图（不同时期的宣发照），`index` 始终是原始数组下标：
   * 前端只拿索引，服务端按索引再取图，同一索引在不同请求里指向同一张图。
   * 优先走 Amane 自己的资源地址，其次把外部公网 URL 交给 Amane 的资源代理；
   * 本应用不直接访问外部站点，也不把外部 URL 或 token 下发到浏览器。
   */
  const listActorImageCandidateRequests = async (actorId) => {
    const actor = await getActor(actorId);
    const urls = Array.isArray(actor?.image_urls) ? actor.image_urls : [];
    const amaneOrigin = new URL(normalizedBaseUrl).origin;
    const toAmaneResourcePath = (value) => {
      try {
        const url = new URL(String(value ?? "").trim(), normalizedBaseUrl);
        return url.origin === amaneOrigin && /^\/api\/resources\/[^/]+$/u.test(url.pathname)
          ? `${url.pathname}${url.search}`
          : "";
      } catch {
        return "";
      }
    };
    const requests = [];
    urls.forEach((candidate, index) => {
      const resourcePath = toAmaneResourcePath(candidate);
      if (resourcePath) {
        requests.push({ index, path: resourcePath });
        return;
      }
      if (isProxyableAmaneImageUrl(candidate)) {
        requests.push({ index, path: `/api/resources/proxy?url=${encodeURIComponent(candidate)}` });
      }
    });
    return requests;
  };

  /** 演员头像的候选索引（只给下标，不含任何外部 URL）。 */
  const listActorImageCandidateIndexes = async (actorId) => {
    const requests = await listActorImageCandidateRequests(actorId);
    return requests.map((item) => item.index);
  };

  /**
   * 取演员头像：`index` 为空时用第一张可用候选（原有行为），
   * 传下标时取该下标的候选；下标不存在或不可用时返回 null。
   */
  const fetchActorImage = async (actorId, { signal = null, index = null } = {}) => {
    const requests = await listActorImageCandidateRequests(actorId);
    if (!requests.length) return null;
    const target = Number.isInteger(index)
      ? requests.find((item) => item.index === index)
      : requests[0];
    if (!target) return null;
    return requestImage(target.path, { signal });
  };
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
    getActor,
    fetchActorImage,
    listActorImageCandidateIndexes,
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
