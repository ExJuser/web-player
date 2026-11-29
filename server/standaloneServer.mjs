// 打包后的独立服务器：不依赖 vite，直接把 `playerDataApiPlugin` 的 Connect 风格
// middleware 挂到 Node 原生 http server 上，再补一层静态资源服务。
//
// 这样 exe 里的东西和 dev server 完全同源：API、缩略图、投屏、ffmpeg 任务都走同一份
// `server/**` 代码，差别只有"静态文件从 dist 目录还是从 SEA 资源表读"。
import { spawn } from "node:child_process";
import { timingSafeEqual } from "node:crypto";
import { existsSync } from "node:fs";
import http from "node:http";
import { networkInterfaces } from "node:os";
import path from "node:path";
import { readFile } from "node:fs/promises";
import { isSea } from "node:sea";

import { writeJsonFile } from "./jsonFiles.mjs";
import { defaultAppConfig } from "./localConfig.mjs";
import { playerDataApiPlugin } from "./playerDataApiPlugin.mjs";
import { formatPortConflictMessage, probeLoopbackPort } from "./portGuard.mjs";
import { setProcessDefaultCwd } from "./processRunner.mjs";
import { createDiskStaticSite, createStaticRequestHandler } from "./staticSite.mjs";

const defaultPort = 3001;
const usage = `Local Web Player 便携版服务端

用法: LocalWebPlayer.Server.exe [选项]

  托盘版请双击 LocalWebPlayer.exe；直接运行本文件会显示控制台日志。
  --port <端口>   覆盖 config/app.json 里的 server.port（例如 3010）
  --host <地址>   监听地址，默认 0.0.0.0（局域网可访问）
  --local         只允许本机访问，等同 --host 127.0.0.1
  --root <目录>   配置与数据目录，默认 exe 所在目录
  --no-open       启动后不自动打开浏览器
  --help          显示本帮助

配置文件: <root>/config/app.json
数据目录: <root>/.local-web-player-data
环境变量: <root>/.env.local（例如 LOCAL_WEB_PLAYER_ALLOWED_HOSTS）
`;

export function parseStandaloneArgs(argv) {
  const result = { host: null, port: null, root: null, open: true, help: false, error: null };

  const readValue = (index, flag) => {
    const value = argv[index + 1];
    if (value === undefined || value.startsWith("--")) {
      throw new Error(`${flag} 需要一个值`);
    }
    return value;
  };

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    try {
      if (argument === "--help" || argument === "-h") {
        result.help = true;
      } else if (argument === "--no-open") {
        result.open = false;
      } else if (argument === "--open") {
        result.open = true;
      } else if (argument === "--local") {
        result.host = "127.0.0.1";
      } else if (argument === "--lan") {
        result.host = "0.0.0.0";
      } else if (argument === "--port" || argument === "-p") {
        result.port = readValue(index, argument);
        index += 1;
      } else if (argument.startsWith("--port=")) {
        result.port = argument.slice("--port=".length);
      } else if (argument === "--host") {
        result.host = readValue(index, argument);
        index += 1;
      } else if (argument.startsWith("--host=")) {
        result.host = argument.slice("--host=".length);
      } else if (argument === "--root") {
        result.root = readValue(index, argument);
        index += 1;
      } else if (argument.startsWith("--root=")) {
        result.root = argument.slice("--root=".length);
      } else {
        throw new Error(`未知参数：${argument}`);
      }
    } catch (error) {
      result.error = error instanceof Error ? error.message : String(error);
      return result;
    }
  }

  return result;
}

export function resolveStandaloneProjectRoot({ sea, execPath, argv1, env = process.env } = {}) {
  const override = env.LOCAL_WEB_PLAYER_PROJECT_ROOT?.trim();
  if (override) return path.resolve(override);
  if (sea) return path.dirname(execPath);

  // 源码运行：`node server/standaloneMain.mjs`，入口在 server/ 下，上一级就是项目根。
  if (argv1) {
    const scriptDirectory = path.dirname(path.resolve(argv1));
    if (path.basename(scriptDirectory) === "server") return path.dirname(scriptDirectory);
  }
  return process.cwd();
}

export function resolveStandalonePort(config, override, { allowZero = false } = {}) {
  const raw = override ?? config?.server?.port ?? defaultPort;
  const port = Number(raw);
  const minimum = allowZero ? 0 : 1;
  if (!Number.isInteger(port) || port < minimum || port > 65535) {
    throw new Error(`端口无效：${raw}（应为 ${minimum}-65535 的整数）`);
  }
  return port;
}

async function readAppConfig(configPath) {
  const text = await readFile(configPath, "utf8");
  const config = JSON.parse(text);
  if (!config || typeof config !== "object" || Array.isArray(config)) {
    throw new Error("配置内容必须是一个 JSON 对象");
  }
  return config;
}

export async function ensureStandaloneAppConfig(projectRoot) {
  const configPath = path.join(projectRoot, "config", "app.json");
  try {
    return await readAppConfig(configPath);
  } catch (error) {
    if (error?.code !== "ENOENT") {
      throw new Error(`无法读取配置文件 ${configPath}：${error instanceof Error ? error.message : String(error)}`);
    }
  }
  await writeJsonFile(configPath, defaultAppConfig);
  return defaultAppConfig;
}

export function loadStandaloneEnv(projectRoot, { warn = console.warn } = {}) {
  const envPath = path.join(projectRoot, ".env.local");
  if (typeof process.loadEnvFile !== "function") return process.env;
  try {
    process.loadEnvFile(envPath);
  } catch (error) {
    if (error?.code !== "ENOENT") {
      warn(`[env] 读取 ${envPath} 失败：${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return process.env;
}

export function listLanAddresses() {
  const addresses = [];
  for (const interfaces of Object.values(networkInterfaces())) {
    for (const iface of interfaces ?? []) {
      if (iface.family === "IPv4" && !iface.internal) addresses.push(iface.address);
    }
  }
  return [...new Set(addresses)];
}

export function openInBrowser(url) {
  const options = { detached: true, stdio: "ignore", windowsHide: true };
  try {
    if (process.platform === "win32") {
      spawn("cmd.exe", ["/c", "start", "", url], options).unref();
    } else if (process.platform === "darwin") {
      spawn("open", [url], options).unref();
    } else {
      spawn("xdg-open", [url], options).unref();
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * 便携版允许把 ffmpeg / ffprobe 放在 `<root>/tools/ffmpeg/bin`，不必装进系统 PATH。
 * 子进程（缩略图、探测、转封装）都继承 process.env.PATH，所以启动前把该目录排到最前。
 */
export function prependBundledToolPath(projectRoot) {
  const binDir = path.join(projectRoot, "tools", "ffmpeg", "bin");
  if (!existsSync(binDir)) return null;
  const current = process.env.PATH ?? "";
  const entries = current.split(path.delimiter);
  if (!entries.includes(binDir)) process.env.PATH = `${binDir}${path.delimiter}${current}`;
  return binDir;
}

function sendServerError(response, error) {
  if (response.headersSent) {
    response.destroy();
    return;
  }
  const body = Buffer.from("Internal Server Error", "utf8");
  response.writeHead(500, {
    "Content-Type": "text/plain; charset=utf-8",
    "Content-Length": body.length,
    "Cache-Control": "no-store",
  });
  response.end(body);
  console.error(`[standalone] 请求处理失败：${error instanceof Error ? error.stack ?? error.message : String(error)}`);
}

function isLoopbackAddress(address) {
  if (typeof address !== "string") return false;
  const normalized = address.startsWith("::ffff:") ? address.slice("::ffff:".length) : address;
  return normalized === "127.0.0.1" || normalized === "::1";
}

function tokensMatch(expected, actual) {
  if (typeof actual !== "string" || actual.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(expected, "utf8"), Buffer.from(actual, "utf8"));
}

function sendPlainResponse(response, status, text, headers = {}) {
  const body = Buffer.from(text, "utf8");
  response.writeHead(status, {
    "Content-Type": "text/plain; charset=utf-8",
    "Content-Length": body.length,
    "Cache-Control": "no-store",
    ...headers,
  });
  response.end(body);
}

/**
 * 只允许托盘启动器通过回环地址 + 随机 token 请求优雅关闭。
 * 服务端默认监听 0.0.0.0，所以不能只凭端口判断调用方。
 */
function handleControlRequest({ request, response, controlToken, controlRequested, onShutdown }) {
  const pathname = (request.url ?? "/").split("?")[0];
  if (pathname !== "/api/standalone/shutdown") return false;

  if (!controlToken) {
    sendPlainResponse(response, 404, "Not Found");
    return true;
  }
  if (request.method !== "POST") {
    sendPlainResponse(response, 405, "Method Not Allowed", { Allow: "POST" });
    return true;
  }
  const token = request.headers["x-standalone-token"];
  if (!isLoopbackAddress(request.socket.remoteAddress) || !tokensMatch(controlToken, token)) {
    sendPlainResponse(response, 403, "Forbidden");
    return true;
  }
  if (controlRequested.value) {
    sendPlainResponse(response, 409, "Shutdown already requested");
    return true;
  }

  controlRequested.value = true;
  response.writeHead(204, { "Cache-Control": "no-store" });
  response.end(() => {
    if (typeof onShutdown !== "function") return;
    try {
      void Promise.resolve(onShutdown()).catch((error) => {
        console.error(`[standalone] 控制关闭失败：${error instanceof Error ? error.message : String(error)}`);
      });
    } catch (error) {
      console.error(`[standalone] 控制关闭失败：${error instanceof Error ? error.message : String(error)}`);
    }
  });
  return true;
}


/**
 * 启动独立服务器。返回的 close() 会触发 API 插件挂在 httpServer "close" 上的收尾逻辑
 * （任务所有权、ffmpeg 子进程、投屏会话等），不要绕过它直接 process.exit。
 */
export async function startStandaloneServer({
  projectRoot,
  staticSite,
  host = "127.0.0.1",
  port = defaultPort,
  env = process.env,
  apiPluginFactory = playerDataApiPlugin,
  controlToken = "",
  onShutdown = null,
}) {
  let apiMiddleware = null;
  const controlRequested = { value: false };
  const server = http.createServer();

  const apiPlugin = apiPluginFactory({ projectRoot, env });
  await apiPlugin.configureServer({
    middlewares: {
      use(handler) {
        apiMiddleware = handler;
      },
    },
    httpServer: server,
  });

  const handleStatic = createStaticRequestHandler(staticSite);
  const handleRequest = (request, response) => {
    if (
      handleControlRequest({
        request,
        response,
        controlToken,
        controlRequested,
        onShutdown,
      })
    ) {
      return;
    }
    const next = () => {
      void handleStatic(request, response).catch((error) => sendServerError(response, error));
    };
    if (!apiMiddleware) {
      next();
      return;
    }
    Promise.resolve(apiMiddleware(request, response, next)).catch((error) => sendServerError(response, error));
  };
  server.on("request", handleRequest);

  await new Promise((resolve, reject) => {
    const onError = (error) => {
      server.off("listening", onListening);
      reject(error);
    };
    const onListening = () => {
      server.off("error", onError);
      resolve();
    };
    server.once("error", onError);
    server.once("listening", onListening);
    server.listen({ host, port });
  });

  const address = server.address();
  const actualPort = typeof address === "object" && address ? address.port : port;
  return {
    server,
    host,
    port: actualPort,
    origin: `http://127.0.0.1:${actualPort}`,
    close() {
      return new Promise((resolve) => {
        if (!server.listening) {
          resolve();
          return;
        }
        server.close(() => resolve());
        // 长轮询（NDJSON）与媒体流会占着连接，关停时不能等它们自己结束。
        server.closeAllConnections?.();
      });
    },
  };
}

function formatStartupMessage({ projectRoot, host, port }) {
  const lines = [`Local Web Player 已启动`, `  本机:   http://127.0.0.1:${port}`];
  if (host === "0.0.0.0" || host === "::") {
    for (const address of listLanAddresses()) lines.push(`  局域网: http://${address}:${port}`);
  } else if (host !== "127.0.0.1" && host !== "localhost") {
    lines.push(`  监听:   http://${host}:${port}`);
  }
  lines.push(`  目录:   ${projectRoot}`);
  lines.push(`  配置:   ${path.join(projectRoot, "config", "app.json")}`);
  lines.push(`  数据:   ${path.join(projectRoot, ".local-web-player-data")}`);
  lines.push(`关闭这个窗口或按 Ctrl+C 停止服务。`);
  return `${lines.join("\n")}\n`;
}

function createShutdown(instance) {
  let closing = false;
  return (reason) => {
    if (closing) return;
    closing = true;
    console.log(`\n[standalone] 收到 ${reason}，正在停止…`);
    const forceExit = setTimeout(() => process.exit(1), 5000);
    forceExit.unref();
    void instance
      .close()
      // 插件的 close 监听器是同步触发、异步收尾（杀 ffmpeg、断投屏）；给收尾一点时间再退出，
      // 否则 process.exit 会把正在结束的子进程留成孤儿。
      .then(() => new Promise((resolve) => setTimeout(resolve, 300)))
      .finally(() => {
        clearTimeout(forceExit);
        process.exit(0);
      });
  };
}

function installShutdownHandlers(instance) {
  const shutdown = createShutdown(instance);
  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  if (process.platform === "win32") process.on("SIGBREAK", () => shutdown("SIGBREAK"));
  return shutdown;
}

export async function runStandalone(argv = process.argv.slice(2), options = {}) {
  const parsed = parseStandaloneArgs(argv);
  if (parsed.error) {
    console.error(parsed.error);
    console.error("使用 --help 查看可用参数。");
    return 1;
  }
  if (parsed.help) {
    process.stdout.write(usage);
    return 0;
  }

  const sea = options.sea ?? isSea();
  const projectRoot = parsed.root
    ? path.resolve(parsed.root)
    : resolveStandaloneProjectRoot({
        sea,
        execPath: options.execPath ?? process.execPath,
        argv1: options.argv1 ?? process.argv[1],
        env: process.env,
      });

  let config;
  try {
    config = await ensureStandaloneAppConfig(projectRoot);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 1;
  }

  let port;
  try {
    port = resolveStandalonePort(config, parsed.port, { allowZero: true });
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 1;
  }

  const env = loadStandaloneEnv(projectRoot, { warn: console.warn });
  const controlToken = env.LOCAL_WEB_PLAYER_CONTROL_TOKEN?.trim() ?? "";
  // 托盘启动器用这个 token 请求优雅关闭；不要让它继续传给 ffmpeg 等子进程。
  if (controlToken) delete env.LOCAL_WEB_PLAYER_CONTROL_TOKEN;
  const host = parsed.host ?? env.LOCAL_WEB_PLAYER_HOST ?? "0.0.0.0";
  // API 插件与 ffmpeg 子进程都以项目根为 cwd；SEA 里没有 import.meta.url 可推导。
  setProcessDefaultCwd(projectRoot);
  const bundledTools = prependBundledToolPath(projectRoot);
  if (bundledTools) console.log(`[standalone] 使用便携工具目录：${bundledTools}`);

  // 端口 0 只用于自动化测试：跳过探测，由内核分配。
  if (port !== 0) {
    const probe = await probeLoopbackPort(port);
    if (probe.status === "in-use") {
      if (probe.isThisProject) {
        console.log(`本项目已经在 http://127.0.0.1:${port} 运行。`);
        if (parsed.open) openInBrowser(`http://127.0.0.1:${port}`);
        return 0;
      }
      console.error(formatPortConflictMessage({ port, httpStatus: probe.httpStatus, isThisProject: false }));
      return 1;
    }
  }

  let staticSite;
  try {
    if (sea) {
      const { createSeaStaticSite, ensureSeaShaderAssets, readSeaRuntimeManifest } = await import("./seaRuntime.mjs");
      const manifest = readSeaRuntimeManifest();
      await ensureSeaShaderAssets(manifest, { projectRoot });
      staticSite = createSeaStaticSite(manifest);
    } else {
      staticSite = createDiskStaticSite(path.join(projectRoot, "dist"));
    }
  } catch (error) {
    console.error(`[standalone] 准备静态资源失败：${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }

  let instance;
  let shutdown = null;
  let controlShutdownPending = false;
  const requestControlShutdown = () => {
    if (shutdown) shutdown("tray control");
    else controlShutdownPending = true;
  };
  try {
    instance = await startStandaloneServer({
      projectRoot,
      staticSite,
      host,
      port,
      env,
      controlToken,
      onShutdown: requestControlShutdown,
    });
  } catch (error) {
    if (error?.code === "EADDRINUSE") {
      console.error(formatPortConflictMessage({ port, httpStatus: 0, isThisProject: false }));
    } else {
      console.error(`[standalone] 启动失败：${error instanceof Error ? error.message : String(error)}`);
    }
    return 1;
  }

  process.stdout.write(formatStartupMessage({ projectRoot, host, port: instance.port }));
  if (parsed.open) {
    setTimeout(() => {
      if (!openInBrowser(`http://127.0.0.1:${instance.port}`)) {
        console.warn("[standalone] 自动打开浏览器失败，请手动访问上面的地址。");
      }
    }, 300).unref();
  }
  shutdown = installShutdownHandlers(instance);
  if (controlShutdownPending) shutdown("tray control");
  return instance;
}
