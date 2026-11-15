/**
 * 生产构建入口（`npm run build`）。
 *
 * 为什么要包这一层：Windows 上 esbuild 会在 `os.tmpdir()`（`C:\Users\<用户>\AppData\Local\Temp`）
 * 下建一个 `esbuild-<随机串>` 目录，构建结束时删不掉，vite build 直接失败：
 *   [vite:esbuild-transpile] remove C:\Users\...\Temp\esbuild-...: Access is denied
 * 把 `TMP`/`TEMP` 指到项目内的 `.local-web-player-data/build-tmp` 就能正常构建，同时符合项目
 * 规则「生产运行的缓存、分片与临时文件统一放在 `.local-web-player-data/`，不写 C 盘」。
 *
 * 这个目录在 `vite.config.ts` 的 `server.watch.ignored` 里（`dist/**` 同样被忽略），
 * 所以 dev server 正在跑的时候构建也不会触发 HMR 抖动。
 */
import { spawn } from "node:child_process";
import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tempDir = path.join(rootDir, ".local-web-player-data", "build-tmp");

/** `stdio: "inherit"`：tsc/vite 的输出直接进当前终端，不在这里二次加工或缓冲。 */
function run(command, args, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: rootDir, stdio: "inherit", env, windowsHide: false });
    child.on("error", reject);
    child.on("exit", (code, signal) => {
      if (signal) {
        process.kill(process.pid, signal);
        return;
      }
      if (code) {
        reject(new Error(`${path.basename(command)} 退出码 ${code}。`));
        return;
      }
      resolve();
    });
  });
}

/**
 * 构建前清空临时目录。
 *
 * vite/esbuild 的中间产物没有任何保留价值，但之前只建不清，历史上累积到 391 MB / 1467 个文件。
 * 清空失败（例如别的构建正占用文件）不算构建失败：临时目录本来就是丢弃型资源。
 */
async function resetTempDir() {
  try {
    await rm(tempDir, { recursive: true, force: true, maxRetries: 3 });
  } catch (error) {
    console.warn(`[build] 临时目录清理失败，继续构建：${error.message}`);
  }
  await mkdir(tempDir, { recursive: true });
}

async function main() {
  await resetTempDir();
  const env = { ...process.env, TMP: tempDir, TEMP: tempDir };
  const node = process.execPath;

  await run(node, [path.join(rootDir, "node_modules", "typescript", "bin", "tsc"), "--noEmit"], env);
  await run(node, [path.join(rootDir, "node_modules", "vite", "bin", "vite.js"), "build", ...process.argv.slice(2)], env);
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
