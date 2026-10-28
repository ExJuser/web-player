import { readFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { formatPortConflictMessage, probeLoopbackPort } from "./devServerPortGuard.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const appConfigPath = path.join(rootDir, "config", "app.json");

function displayPath(filePath) {
  return path.relative(rootDir, filePath).replaceAll(path.sep, "/");
}

async function loadServerPort() {
  let rawConfig;

  try {
    rawConfig = await readFile(appConfigPath, "utf8");
  } catch (error) {
    throw new Error(`Cannot read ${displayPath(appConfigPath)}: ${error.message}`);
  }

  let config;
  try {
    config = JSON.parse(rawConfig);
  } catch (error) {
    throw new Error(`Invalid JSON in ${displayPath(appConfigPath)}: ${error.message}`);
  }

  const port = config?.server?.port;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("config/app.json server.port must be an integer from 1 to 65535.");
  }

  return port;
}

function hasHostArg(args) {
  return args.some((arg) => arg === "--host" || arg.startsWith("--host="));
}

function hasPortArg(args) {
  return args.some((arg) => arg === "-p" || arg === "--port" || arg.startsWith("--port="));
}

function parsePortArg(args) {
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    const inline = arg.startsWith("--port=") ? Number.parseInt(arg.slice("--port=".length), 10) : Number.NaN;
    if (Number.isInteger(inline)) return inline;
    if (arg === "-p" || arg === "--port") {
      const next = Number.parseInt(args[index + 1] ?? "", 10);
      if (Number.isInteger(next)) return next;
    }
  }
  return null;
}

async function main() {
  const command = process.argv[2] || "dev";
  if (command === "print-port") {
    process.stdout.write(String(await loadServerPort()));
    return;
  }

  const viteCommands = new Set(["dev", "build", "preview"]);
  if (!viteCommands.has(command)) {
    throw new Error(`Unknown command: ${command}`);
  }

  const extraArgs = process.argv.slice(3);
  const args = [command, ...extraArgs];
  const isServeCommand = command === "dev" || command === "preview";
  if (isServeCommand && !hasHostArg(extraArgs)) {
    args.push("--host", "127.0.0.1");
  }
  if (isServeCommand) {
    const port = parsePortArg(extraArgs) ?? (await loadServerPort());
    if (!hasPortArg(extraArgs)) {
      args.push("--port", String(port));
    }
    // 别的程序只绑 127.0.0.1 时，vite 仍能绑 0.0.0.0 并打印一个指向别人的 Local 链接，
    // 所以这里必须在启动前拦住，别让用户对着别人程序的报错页（如 426 Upgrade Required）猜。
    const conflict = await probeLoopbackPort(port);
    if (conflict.status === "in-use") {
      console.error(formatPortConflictMessage({ port, ...conflict }));
      process.exit(1);
    }
  }

  const viteBin = path.join(rootDir, "node_modules", "vite", "bin", "vite.js");
  const child = spawn(process.execPath, [viteBin, ...args], {
    cwd: rootDir,
    stdio: "inherit",
    windowsHide: false
  });

  child.on("exit", (code, signal) => {
    if (signal) {
      process.kill(process.pid, signal);
      return;
    }
    process.exit(code ?? 0);
  });
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
