/**
 * 本地 API 的请求来源校验（审计文档 A-1）。
 *
 * 这个服务监听在本机上，任何网页都能向 `127.0.0.1:<port>` 发请求，因此 `/api/*`
 * 需要自己判断"这次请求是不是我们自己的页面发的"：
 *
 * 1. `Sec-Fetch-Site: cross-site` → 跨站页面发起的请求，直接拒绝。
 *    浏览器不允许脚本改写这个头，所以它挡住的是"用 `<img>` / 简单请求打本机端口"这一类。
 * 2. 带 `Origin` 的请求必须是**同源**（host 与 port 都与 `Host` 一致）。
 *    这样 `http://127.0.0.1:8080` 上的恶意页面打不了 `http://127.0.0.1:3001`。
 * 3. `Host` 必须在信任名单里（回环地址 / 本机网卡地址 / 主机名 / 显式配置）。
 *    这一条挡的是 DNS rebinding：攻击者域名先解析到自己、再解析到 127.0.0.1，
 *    浏览器会把它当同源，前两条都拦不住，但 `Host` 仍是攻击者域名。
 *
 * 非浏览器客户端（curl、脚本、测试用的 mock 请求）通常不带这些头，
 * 只要没有触发上面任何一条拒绝就放行。
 */

const loopbackHostNames = ["localhost", "127.0.0.1", "::1", "0.0.0.0", "::"];

export function normalizeHostName(value) {
  const raw = String(value ?? "").trim().toLowerCase();
  if (!raw) return "";
  // IPv6 字面量在 Host / Origin 里带方括号，比较前统一去掉。
  return raw.startsWith("[") && raw.endsWith("]") ? raw.slice(1, -1) : raw;
}

export function splitHostHeader(hostHeader) {
  const raw = String(hostHeader ?? "").trim();
  if (!raw) return { hostname: "", port: "" };
  if (raw.startsWith("[")) {
    const end = raw.indexOf("]");
    if (end === -1) return { hostname: normalizeHostName(raw), port: "" };
    const rest = raw.slice(end + 1);
    return { hostname: normalizeHostName(raw.slice(0, end + 1)), port: rest.startsWith(":") ? rest.slice(1) : "" };
  }
  const index = raw.lastIndexOf(":");
  if (index === -1) return { hostname: normalizeHostName(raw), port: "" };
  return { hostname: normalizeHostName(raw.slice(0, index)), port: raw.slice(index + 1) };
}

export function parseAllowedHostsExtra(value) {
  return String(value ?? "")
    .split(",")
    .map((item) => normalizeHostName(item))
    .filter(Boolean);
}

/**
 * 建立信任的 Host 名单。
 * `interfaces` 传 `os.networkInterfaces()` 的结果；`hostname` 传 `os.hostname()`，
 * 这样用机器名（局域网里 `http://my-pc:3001`）访问也不会被误伤。
 */
export function createAllowedApiHosts({ hostname = "", interfaces = {}, extraHosts = [] } = {}) {
  const hosts = new Set(loopbackHostNames);
  const add = (value) => {
    const normalized = normalizeHostName(value);
    if (normalized) hosts.add(normalized);
  };
  add(hostname);
  add(`${normalizeHostName(hostname)}.local`);
  for (const addresses of Object.values(interfaces ?? {})) {
    for (const entry of addresses ?? []) {
      add(entry?.address);
    }
  }
  for (const extra of extraHosts ?? []) add(extra);
  hosts.delete("");
  hosts.delete(".local");
  return hosts;
}

function readHeader(headers, name) {
  if (!headers) return "";
  const value = headers[name] ?? headers[name.toLowerCase()] ?? headers[name.toUpperCase()];
  if (Array.isArray(value)) return String(value[0] ?? "");
  return value === undefined || value === null ? "" : String(value);
}

function reject(error) {
  return { ok: false, status: 403, error };
}

/**
 * 判断一次 `/api/*` 请求是否可信。
 * 返回 `{ ok: true }` 或 `{ ok: false, status, error }`。
 */
export function evaluateApiRequestGuard({ headers, allowedHosts } = {}) {
  const allowed = allowedHosts instanceof Set ? allowedHosts : new Set(allowedHosts ?? []);

  if (readHeader(headers, "sec-fetch-site").toLowerCase() === "cross-site") {
    return reject("跨站请求被拒绝。");
  }

  const hostHeader = readHeader(headers, "host");
  const host = splitHostHeader(hostHeader);
  if (host.hostname && !allowed.has(host.hostname)) {
    return reject(`请求来源 ${host.hostname} 不在信任名单内；若确实用自定义域名访问，请把它加入 LOCAL_WEB_PLAYER_ALLOWED_HOSTS。`);
  }

  const origin = readHeader(headers, "origin");
  if (origin) {
    if (origin.trim().toLowerCase() === "null") return reject("请求来源不可信（opaque origin）。");
    let parsed;
    try {
      parsed = new URL(origin);
    } catch {
      return reject("请求来源不可信（Origin 无法解析）。");
    }
    const originHost = normalizeHostName(parsed.hostname);
    if (hostHeader) {
      // 同源判定：host 与 port 都要与请求本身的 Host 一致。
      if (originHost !== host.hostname || (host.port && parsed.port && parsed.port !== host.port)) {
        return reject("跨源请求被拒绝。");
      }
    } else if (!allowed.has(originHost)) {
      return reject("跨源请求被拒绝。");
    }
  }

  return { ok: true };
}
