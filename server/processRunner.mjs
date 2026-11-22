import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

// 默认 cwd 必须是项目根：ffmpeg 的相对输出路径、日志与临时目录都挂在这里。
// SEA 打包后没有 import.meta.url，独立入口会在启动时用 setProcessDefaultCwd 显式指定；
// dev/测试仍回退到模块所在目录的上一级（server/ → 项目根）。
let defaultCwdOverride = null;

export function setProcessDefaultCwd(dir) {
  defaultCwdOverride = resolve(dir);
}

function resolveDefaultCwd() {
  if (defaultCwdOverride) return defaultCwdOverride;
  const fromEnv = process.env.LOCAL_WEB_PLAYER_PROJECT_ROOT?.trim();
  if (fromEnv) return resolve(fromEnv);
  return resolve(fileURLToPath(new URL("..", import.meta.url)));
}

/**
 * 正在跑的子进程登记表。
 *
 * 影片处理这类任务会拉起 ffmpeg 跑几小时，而它们的进度是父进程
 * 记在内存里的：父进程一退，子进程如果没人收就变成孤儿（继续占 CPU/GPU 往临时文件里写，
 * 却永远没人把它 link 成正式产物）。dev server 重启在开发期很常见，所以退出时必须收尾。
 */
const activeChildProcesses = new Set();

export function trackChildProcess(child) {
  activeChildProcesses.add(child);
  const untrack = () => activeChildProcesses.delete(child);
  child.once("close", untrack);
  child.once("error", untrack);
  return untrack;
}

/** 异步收尾：等每个子进程（含进程树）真正结束。 */
export async function terminateActiveChildProcesses({ killTree = true } = {}) {
  const children = [...activeChildProcesses];
  activeChildProcesses.clear();
  await Promise.all(children.map((child) => terminateChildProcess(child, { killTree }).catch(() => undefined)));
}

/** `process.on("exit")` 里只能同步收尾：kill 一次比留着孤儿进程强。 */
export function killActiveChildProcessesSync() {
  const children = [...activeChildProcesses];
  activeChildProcesses.clear();
  for (const child of children) {
    try {
      child.kill("SIGTERM");
    } catch {
      // 进程可能已经退出。
    }
  }
}

function appendCapturedChunk(chunks, chunk, tailBytes) {
  if (!Number.isFinite(tailBytes)) {
    chunks.push(chunk);
    return;
  }
  const limit = Math.max(0, Math.floor(tailBytes));
  if (!limit) {
    chunks.length = 0;
    return;
  }
  const combined = Buffer.concat([...chunks, chunk]);
  chunks.length = 0;
  chunks.push(combined.length > limit ? combined.subarray(combined.length - limit) : combined);
}

export function terminateChildProcess(child, {
  killTree = false,
  platform = process.platform,
  spawnImpl = spawn,
} = {}) {
  if (!killTree || platform !== "win32" || !child.pid) {
    child.kill("SIGTERM");
    return Promise.resolve();
  }

  return new Promise((resolveTermination) => {
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      resolveTermination();
    };
    const taskkill = spawnImpl("taskkill.exe", ["/PID", String(child.pid), "/T", "/F"], {
      windowsHide: true,
      stdio: "ignore",
    });
    taskkill.once("error", () => {
      try {
        child.kill("SIGTERM");
      } catch {
        // The process may already have exited.
      }
      finish();
    });
    taskkill.once("close", finish);
  });
}

export function runProcess(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let terminating = false;
    const child = spawn(command, args, {
      cwd: options.cwd ?? resolveDefaultCwd(),
      windowsHide: true,
      shell: false,
    });
    const stdout = [];
    const stderr = [];
    let stdoutSize = 0;
    const maxStdoutBytes = options.maxStdoutBytes ?? 10 * 1024 * 1024;
    trackChildProcess(child);
    const finishWithError = (error) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      options.signal?.removeEventListener("abort", abortProcess);
      reject(error);
    };
    const terminateWithError = (error) => {
      if (settled || terminating) return;
      terminating = true;
      if (timer) clearTimeout(timer);
      void terminateChildProcess(child, { killTree: options.killTree }).finally(() => finishWithError(error));
    };
    const abortProcess = () => {
      terminateWithError(new Error(options.abortMessage || `${command} aborted.`));
    };
    const timeoutMs = options.timeoutMs ?? 15000;
    const timer = timeoutMs > 0
      ? setTimeout(() => terminateWithError(new Error(options.timeoutMessage || `${command} timed out.`)), timeoutMs)
      : null;
    if (options.signal?.aborted) {
      abortProcess();
      return;
    }
    options.signal?.addEventListener("abort", abortProcess, { once: true });
    child.stdout.on("data", (chunk) => {
      stdoutSize += chunk.length;
      if (stdoutSize > maxStdoutBytes) {
        terminateWithError(new Error(`${command} output is too large.`));
        return;
      }
      options.onStdout?.(chunk);
      stdout.push(chunk);
    });
    child.stderr.on("data", (chunk) => {
      options.onStderr?.(chunk);
      appendCapturedChunk(stderr, chunk, options.stderrTailBytes ?? Number.POSITIVE_INFINITY);
    });
    child.on("error", (error) => {
      finishWithError(error);
    });
    child.on("close", (code) => {
      options.signal?.removeEventListener("abort", abortProcess);
      if (settled || terminating) return;
      settled = true;
      if (timer) clearTimeout(timer);
      if (code === 0) {
        resolve(Buffer.concat(stdout).toString("utf8"));
        return;
      }
      const stderrMessage = Buffer.concat(stderr).toString("utf8").trim();
      const stdoutMessage = options.includeStdoutOnError ? Buffer.concat(stdout).toString("utf8").trim() : "";
      reject(new Error(stderrMessage || stdoutMessage || `${command} exited with ${code}.`));
    });
  });
}

export async function detectTools(runProcessImpl = runProcess) {
  const [ffmpeg, ffprobe] = await Promise.all([
    runProcessImpl("ffmpeg", ["-version"], { timeoutMs: 5000 }).then(() => true, () => false),
    runProcessImpl("ffprobe", ["-version"], { timeoutMs: 5000 }).then(() => true, () => false),
  ]);
  return { ffmpeg, ffprobe };
}
