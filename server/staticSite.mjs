// 独立服务器的静态资源层：同时支持 "磁盘上的 dist"（开发/源码运行）与
// "SEA 内嵌的 dist"（打包后的 exe），两者的 URL 语义、缓存头和 404 口径保持一致。
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";

const contentTypes = new Map([
  [".html", "text/html; charset=utf-8"],
  [".js", "text/javascript; charset=utf-8"],
  [".mjs", "text/javascript; charset=utf-8"],
  [".css", "text/css; charset=utf-8"],
  [".json", "application/json; charset=utf-8"],
  [".map", "application/json; charset=utf-8"],
  [".png", "image/png"],
  [".jpg", "image/jpeg"],
  [".jpeg", "image/jpeg"],
  [".webp", "image/webp"],
  [".gif", "image/gif"],
  [".svg", "image/svg+xml"],
  [".ico", "image/x-icon"],
  [".woff", "font/woff"],
  [".woff2", "font/woff2"],
  [".ttf", "font/ttf"],
  [".otf", "font/otf"],
  [".txt", "text/plain; charset=utf-8"],
  [".wasm", "application/wasm"],
]);

export function contentTypeForPath(filePath) {
  return contentTypes.get(path.extname(filePath).toLowerCase()) ?? "application/octet-stream";
}

/**
 * 把 URL pathname 归一成 dist 内的相对路径。
 * 返回 null 表示这是越界/非法路径，绝不能落到文件系统或内嵌资源表里。
 */
export function staticRelativePath(pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  if (decoded.includes("\0")) return null;

  const slashed = decoded.replace(/\\/g, "/");
  const segments = slashed.split("/");
  // `..` 必须逐段判定：`assets/..%2f..%2fsecret` 解码后同样会命中这里。
  if (segments.some((segment) => segment === "..")) return null;
  // 盘符/UNC 路径（`C:`、`//server/share`）不是 dist 内的合法相对路径。
  if (segments.some((segment) => segment.includes(":"))) return null;

  const relative = segments.filter((segment) => segment && segment !== ".").join("/");
  if (!relative) return "index.html";
  if (slashed.endsWith("/")) return `${relative}/index.html`;
  return relative;
}

function cacheControlFor(relativePath) {
  // vite 的 `assets/` 产物带内容哈希，可以长期缓存；其余文件（index.html、favicon、
  // audio worklet）保持协商缓存，升级后不会一直拿旧文件。
  if (relativePath.startsWith("assets/")) return "public, max-age=31536000, immutable";
  return "no-cache";
}

function createEntry({ relativePath, filePath = null, size, mtimeMs, read = null, etag = null }) {
  return {
    relativePath,
    filePath,
    size,
    mtimeMs,
    read,
    contentType: contentTypeForPath(relativePath),
    cacheControl: cacheControlFor(relativePath),
    etag: etag ?? `W/"${size.toString(16)}-${Math.floor(mtimeMs).toString(16)}"`,
  };
}

async function statEntry(root, relativePath) {
  const candidate = path.resolve(root, relativePath);
  if (candidate !== root && !candidate.startsWith(`${root}${path.sep}`)) return null;
  try {
    const info = await stat(candidate);
    if (!info.isFile()) return null;
    return createEntry({
      relativePath,
      filePath: candidate,
      size: info.size,
      mtimeMs: info.mtimeMs,
    });
  } catch (error) {
    if (error?.code === "ENOENT" || error?.code === "ENOTDIR") return null;
    throw error;
  }
}

export function createDiskStaticSite(rootDir, { fallback = "index.html" } = {}) {
  const root = path.resolve(rootDir);
  return {
    kind: "disk",
    root,
    async resolve(pathname) {
      const relativePath = staticRelativePath(pathname);
      if (!relativePath) return null;
      const direct = await statEntry(root, relativePath);
      if (direct) return direct;
      // 前端是 hash 路由（`#/player`），正常情况下只会请求 `/`；对无扩展名的路径
      // 回退到 index.html 可以兼容用户手动输入 `/library` 这类地址。
      if (!path.extname(relativePath)) return statEntry(root, fallback);
      return null;
    },
  };
}

/**
 * files: Map<相对路径, { size, read(): Buffer }>
 * 内嵌资源按需读取并缓存，避免启动时把整个 dist 复制到堆里。
 */
export function createEmbeddedStaticSite({ buildId, files, fallback = "index.html" }) {
  return {
    kind: "embedded",
    buildId,
    async resolve(pathname) {
      const relativePath = staticRelativePath(pathname);
      if (!relativePath) return null;
      const direct = files.get(relativePath);
      if (direct) {
        return createEntry({
          relativePath,
          size: direct.size,
          mtimeMs: 0,
          read: direct.read,
          etag: `W/"${buildId}-${direct.size.toString(16)}"`,
        });
      }
      if (!path.extname(relativePath)) {
        const fallbackFile = files.get(fallback);
        if (fallbackFile) {
          return createEntry({
            relativePath: fallback,
            size: fallbackFile.size,
            mtimeMs: 0,
            read: fallbackFile.read,
            etag: `W/"${buildId}-${fallbackFile.size.toString(16)}"`,
          });
        }
      }
      return null;
    },
  };
}

function sendText(response, status, text, headers = {}) {
  const body = Buffer.from(text, "utf8");
  response.writeHead(status, {
    "Content-Type": "text/plain; charset=utf-8",
    "Content-Length": body.length,
    "Cache-Control": "no-store",
    ...headers,
  });
  response.end(body);
}

export async function serveStaticEntry(request, response, entry) {
  const headers = {
    "Content-Type": entry.contentType,
    "Content-Length": entry.size,
    "Cache-Control": entry.cacheControl,
    ETag: entry.etag,
    "X-Content-Type-Options": "nosniff",
  };

  if (request.headers["if-none-match"] === entry.etag) {
    response.writeHead(304, {
      ETag: entry.etag,
      "Cache-Control": entry.cacheControl,
    });
    response.end();
    return;
  }

  response.writeHead(200, headers);
  if (request.method === "HEAD") {
    response.end();
    return;
  }

  if (entry.read) {
    response.end(entry.read());
    return;
  }
  await pipeline(createReadStream(entry.filePath), response);
}

export function createStaticRequestHandler(site) {
  return async function handleStaticRequest(request, response) {
    if (request.method !== "GET" && request.method !== "HEAD") {
      sendText(response, 405, "Method Not Allowed", { Allow: "GET, HEAD" });
      return;
    }

    let pathname;
    try {
      pathname = new URL(request.url ?? "/", "http://localhost").pathname;
    } catch {
      sendText(response, 400, "Bad Request");
      return;
    }

    const entry = await site.resolve(pathname);
    if (!entry) {
      sendText(response, 404, "Not Found");
      return;
    }
    await serveStaticEntry(request, response, entry);
  };
}
