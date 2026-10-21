/**
 * 把磁力 / ed2k 链接交给本机迅雷。
 *
 * 迅雷在 Windows 上注册了三个协议：
 *   HKCR\magnet\shell\open\command = "…\Thunder.exe" "%1" -StartType:magnet
 *   HKCR\ed2k\shell\open\command   = "…\Thunder.exe" "%1" -StartType:ed2k
 *   HKCR\thunder\shell\open\command = "…\Thunder.exe" "%1" -StartType:thunder
 * 这里读注册表里的**真实命令模板**，把 `%1` 换成链接后用 `spawn(..., shell:false)`
 * 直接启动，而不是拼 `cmd /c start`：链接里天然带 `&`（磁力参数）或 `|`（ed2k），
 * 走 shell 会被当成命令行分隔符。
 *
 * 只认可执行文件名是 `Thunder.exe` 的关联；如果协议被别的下载器抢了，
 * 不能假装"已交给迅雷"（用户会去迅雷里找一个不存在的任务）。
 *
 * 协议归属只有一份：`src/thunderLinkCore.mjs` 决定一条链接是 magnet 还是 ed2k，
 * 这里只按 `kind` 去问对应协议的注册表命令。
 */
import { execFile, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";

import { describeThunderLink } from "../src/thunderLinkCore.mjs";

export const thunderLinkMaxLinks = 20;

const protocolRegistryCandidates = {
  magnet: [
    { key: "HKCR\\magnet\\shell\\open\\command", target: "magnet" },
    { key: "HKCU\\Software\\Classes\\magnet\\shell\\open\\command", target: "magnet" },
  ],
  ed2k: [
    { key: "HKCR\\ed2k\\shell\\open\\command", target: "ed2k" },
    { key: "HKCU\\Software\\Classes\\ed2k\\shell\\open\\command", target: "ed2k" },
  ],
  // `thunder://` 是迅雷自己的分享协议，两个下载协议都没关联到迅雷时作为兜底。
  thunder: [
    { key: "HKCR\\thunder\\shell\\open\\command", target: "thunder" },
    { key: "HKCU\\Software\\Classes\\thunder\\shell\\open\\command", target: "thunder" },
  ],
};

/** 先找本协议自己的关联，再退回 `thunder://` 关联。 */
function registryCandidatesForProtocol(protocol) {
  return [...(protocolRegistryCandidates[protocol] ?? []), ...protocolRegistryCandidates.thunder];
}

export class ThunderLaunchError extends Error {
  constructor(code, message, options) {
    super(message, options);
    this.name = "ThunderLaunchError";
    this.code = code;
  }
}

/**
 * `reg.exe` 按控制台代码页输出，Node 默认按 UTF-8 解码。
 * 中文系统上 `(默认)` 会变成乱码，安装路径里带中文时更会直接解错；
 * 先严格按 UTF-8 解，失败再退回 GBK，最后才是宽松 UTF-8。
 */
export function decodeWindowsConsoleText(value) {
  if (typeof value === "string") return value;
  if (!value) return "";
  const buffer = Buffer.isBuffer(value) ? value : Buffer.from(value);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buffer);
  } catch {
    try {
      return new TextDecoder("gbk").decode(buffer);
    } catch {
      return buffer.toString("utf8");
    }
  }
}

/** 把 `%ProgramFiles%` 这类 REG_EXPAND_SZ 变量换成当前进程环境里的真实路径。 */
export function expandWindowsEnvironmentVariables(value, env = process.env) {
  return String(value ?? "").replace(/%([^%]+)%/gu, (match, name) => {
    const key = Object.keys(env ?? {}).find((candidate) => candidate.toLowerCase() === String(name).toLowerCase());
    return key ? String(env[key] ?? "") : match;
  });
}

/**
 * 从 `reg query ... /ve` 的输出里取默认值。
 * 输出形如 `    (默认)    REG_SZ    "D:\...\Thunder.exe" "%1" -StartType:magnet`；
 * 不解析 `(默认)` 这几个字（会随系统语言变化），只认稳定的 `REG_SZ` / `REG_EXPAND_SZ`。
 */
export function parseRegistryCommandOutput(output, { env = process.env } = {}) {
  const text = decodeWindowsConsoleText(output);
  for (const line of text.split(/\r?\n/u)) {
    const match = /\bREG_(?:EXPAND_)?SZ\s+(.+?)\s*$/u.exec(line);
    if (match?.[1]) return expandWindowsEnvironmentVariables(match[1], env);
  }
  return "";
}

/**
 * 按 Windows 的引号规则拆命令模板（够用即可：Thunder 的关联命令只有
 * `"exe" "%1" -StartType:...` 这一种形态）。未加引号的路径按第一个 `.exe` 切分。
 */
export function parseWindowsCommandLine(commandLine) {
  const line = String(commandLine ?? "").trim();
  if (!line) return [];
  if (!line.startsWith('"')) {
    const exeEnd = line.search(/\.exe(?=\s|$)/iu);
    if (exeEnd !== -1) {
      const executable = line.slice(0, exeEnd + 4).trim();
      const rest = line.slice(exeEnd + 4).trim();
      return [executable, ...parseWindowsCommandLine(rest)];
    }
  }

  const args = [];
  let current = "";
  let inQuotes = false;
  let backslashes = 0;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (char === "\\") {
      backslashes += 1;
      continue;
    }
    if (char === '"') {
      if (backslashes > 0) current += "\\".repeat(Math.floor(backslashes / 2));
      if (backslashes % 2 === 1) current += '"';
      else inQuotes = !inQuotes;
      backslashes = 0;
      continue;
    }
    if (backslashes > 0) {
      current += "\\".repeat(backslashes);
      backslashes = 0;
    }
    if (!inQuotes && (char === " " || char === "\t")) {
      if (current) {
        args.push(current);
        current = "";
      }
      continue;
    }
    current += char;
  }
  if (backslashes > 0) current += "\\".repeat(backslashes);
  if (current) args.push(current);
  return args;
}

export function isThunderExecutable(executablePath) {
  return path.win32.basename(String(executablePath ?? "")).toLowerCase() === "thunder.exe";
}

/** 关联命令里的 `%1`（少数实现用 `%L`）换成真正要打开的链接；没有占位符就追加到末尾。 */
export function buildThunderLaunchArgs(argsTemplate, targetUrl) {
  const args = Array.isArray(argsTemplate) ? argsTemplate.map(String) : [];
  let replaced = false;
  const result = args.map((argument) => argument.replace(/%1|%l/giu, () => {
    replaced = true;
    return targetUrl;
  }));
  if (!replaced) result.push(targetUrl);
  return result;
}

/** 迅雷协议链接：`thunder://` + base64(`AA` + 原始链接 + `ZZ`)。 */
export function createThunderProtocolUrl(targetUrl) {
  return `thunder://${Buffer.from(`AA${String(targetUrl ?? "")}ZZ`, "utf8").toString("base64")}`;
}

/** 注册表没写、但装在常见默认目录里的迅雷（只做候选，最终仍要 existsSync 确认）。 */
export function findFallbackThunderExecutables(env = process.env) {
  const roots = [
    env.ProgramFiles,
    env.ProgramW6432,
    env["ProgramFiles(x86)"],
    env.LOCALAPPDATA ? path.win32.join(env.LOCALAPPDATA, "Programs") : "",
    env.LOCALAPPDATA,
  ].filter(Boolean);
  return Array.from(new Set(roots.map((root) => path.win32.join(root, "Thunder Network", "Thunder", "Program", "Thunder.exe"))));
}

/** 默认读注册表：`reg.exe` 是系统自带，不经过 shell，key 是固定字符串。 */
export function queryWindowsRegistryValue(key) {
  return new Promise((resolve, reject) => {
    execFile("reg.exe", ["query", key, "/ve"], { windowsHide: true, timeout: 5_000, encoding: "buffer" }, (error, stdout) => {
      if (error) {
        reject(error);
        return;
      }
      resolve(stdout);
    });
  });
}

/**
 * 找到一个下载协议“怎么启动迅雷”：优先该协议自己的关联，其次 `thunder://` 关联，
 * 最后常见安装目录。返回 null 表示本机没有可用的迅雷；调用方据此给明确提示。
 */
export async function resolveThunderLaunchPlan({
  protocol = "magnet",
  platform = process.platform,
  env = process.env,
  queryRegistry = queryWindowsRegistryValue,
  fileExists = existsSync,
} = {}) {
  if (platform !== "win32") return null;
  if (protocol !== "magnet" && protocol !== "ed2k") return null;

  // reg query 互不依赖：并行跑，最坏情况也只等一个超时，而不是几个串起来。
  const outputs = await Promise.all(registryCandidatesForProtocol(protocol).map(async ({ target, key }) => {
    try {
      return { target, output: await queryRegistry(key) };
    } catch {
      return null;
    }
  }));
  for (const entry of outputs) {
    if (!entry) continue;
    const tokens = parseWindowsCommandLine(parseRegistryCommandOutput(entry.output, { env }));
    const executable = tokens[0] ?? "";
    if (!executable || !isThunderExecutable(executable)) continue;
    if (!fileExists(executable)) continue;
    return { executable, argsTemplate: tokens.slice(1), target: entry.target, source: "registry" };
  }

  for (const executable of findFallbackThunderExecutables(env)) {
    if (!fileExists(executable)) continue;
    return { executable, argsTemplate: ["%1", `-StartType:${protocol}`], target: protocol, source: "fallback" };
  }
  return null;
}

function spawnDetached(spawnImpl, command, args, { cwd }) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error) => {
      if (settled) return;
      settled = true;
      if (error) reject(error);
      else resolve();
    };
    let child;
    try {
      child = spawnImpl(command, args, {
        detached: true,
        stdio: "ignore",
        windowsHide: true,
        cwd: typeof cwd === "string" && path.isAbsolute(cwd) ? cwd : undefined,
      });
    } catch (error) {
      finish(new ThunderLaunchError("LAUNCH_FAILED", "启动迅雷失败。", { cause: error }));
      return;
    }
    child.once("error", (error) => finish(new ThunderLaunchError("LAUNCH_FAILED", "启动迅雷失败。", { cause: error })));
    child.once("spawn", () => {
      child.unref?.();
      finish(null);
    });
  });
}

/**
 * 逐条把磁力 / ed2k 链接交给迅雷。多条链接之间留一点间隔：迅雷是单实例程序，
 * 同时拉起多个 `Thunder.exe` 时后一个可能还没把任务交给正在运行的实例就退出。
 */
export async function openThunderLinks({
  links,
  platform = process.platform,
  env = process.env,
  spawnImpl = spawn,
  queryRegistry = queryWindowsRegistryValue,
  fileExists = existsSync,
  cwd,
  launchDelayMs = 150,
  delayImpl = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  logger = console,
} = {}) {
  const candidates = [];
  const seen = new Set();
  for (const value of Array.isArray(links) ? links : []) {
    const candidate = describeThunderLink(value);
    if (!candidate) continue;
    const key = `${candidate.kind}:${candidate.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    candidates.push(candidate);
  }
  if (!candidates.length) throw new ThunderLaunchError("INVALID_THUNDER_LINK", "没有可用的下载链接。");
  if (candidates.length > thunderLinkMaxLinks) {
    throw new ThunderLaunchError("TOO_MANY_LINKS", `一次最多拉起 ${thunderLinkMaxLinks} 个下载任务。`);
  }

  // 两种协议可能各自指向不同的注册表项，按 kind 各解析一次，不能拿 magnet 的计划开 ed2k。
  const plans = new Map();
  for (const kind of new Set(candidates.map((candidate) => candidate.kind))) {
    const plan = await resolveThunderLaunchPlan({ protocol: kind, platform, env, queryRegistry, fileExists });
    if (!plan) {
      throw new ThunderLaunchError(
        "THUNDER_NOT_FOUND",
        "没有检测到迅雷客户端。请先安装并启动迅雷，或在系统里把 magnet / ed2k 链接关联到迅雷。",
      );
    }
    plans.set(kind, plan);
  }

  const launched = [];
  const failed = [];
  // 不把服务进程的 cwd 传给迅雷：迅雷若把日志/缓存写进相对目录，会把项目根目录弄脏。
  // 它自己的安装目录是更自然的落点；调用方显式给了绝对路径时才覆盖。
  const defaultCwd = path.dirname(plans.values().next().value.executable);
  const launchCwd = typeof cwd === "string" && path.isAbsolute(cwd) ? cwd : defaultCwd;
  for (const [index, candidate] of candidates.entries()) {
    if (index > 0 && launchDelayMs > 0) await delayImpl(launchDelayMs);
    const plan = plans.get(candidate.kind);
    const targetUrl = plan.target === "thunder" ? createThunderProtocolUrl(candidate.url) : candidate.url;
    try {
      await spawnDetached(spawnImpl, plan.executable, buildThunderLaunchArgs(plan.argsTemplate, targetUrl), { cwd: launchCwd });
      launched.push({ displayName: candidate.displayName, id: candidate.id, kind: candidate.kind });
    } catch (error) {
      // 日志只记错误码：链接可能带用户片名，不往日志里落。
      logger?.warn?.(`[thunder] 拉起任务失败：${error?.code ?? "unknown"}`);
      failed.push({
        displayName: candidate.displayName,
        id: candidate.id,
        kind: candidate.kind,
        code: error?.code ?? "LAUNCH_FAILED",
        error: "启动迅雷失败，请确认迅雷仍然安装在这台电脑上。",
      });
    }
  }
  return { launched, failed, thunderDetected: true };
}
