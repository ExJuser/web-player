// 把 Web Player 打成单个 Windows 可执行文件（Node SEA）。
//
// 流程：
//   1. `scripts/build.mjs` 产出 dist（必须走它，原因见 AGENTS.md 的 esbuild 临时目录问题）
//   2. esbuild 把独立服务器入口打成 CJS（SEA 入口只支持 CJS，不支持 ESM/top-level await）
//   3. 把 dist 与 assets/shaders 作为 SEA assets 写进 blob
//   4. 复制当前 node.exe 并用 postject 注入 blob → release/LocalWebPlayer.exe
//
// 用法：`npm run package:exe`（加 `--skip-build` 可复用现有 dist 迭代）
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFile, mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import * as esbuild from "esbuild";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const packageRoot = path.join(projectRoot, ".local-web-player-data", "package");
const releaseRoot = path.join(projectRoot, "release");
const distRoot = path.join(projectRoot, "dist");
const shaderRoot = path.join(projectRoot, "assets", "shaders");
const seaFuse = "NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2";

function run(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: projectRoot,
      stdio: "inherit",
      windowsHide: true,
      ...options,
    });
    child.once("error", reject);
    child.once("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${command} ${args.join(" ")} 退出码 ${code}`));
    });
  });
}

function runNode(args) {
  return run(process.execPath, args);
}

async function collectFiles(root) {
  const files = [];
  async function walk(directory) {
    const entries = await readdir(directory, { withFileTypes: true });
    for (const entry of entries) {
      const absolutePath = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        await walk(absolutePath);
      } else if (entry.isFile()) {
        files.push({
          absolutePath,
          relativePath: path.relative(root, absolutePath).split(path.sep).join("/"),
        });
      }
    }
  }
  await walk(root);
  return files.sort((left, right) => left.relativePath.localeCompare(right.relativePath));
}

async function computeBuildId(distFiles, shaderFiles) {
  const hash = createHash("sha256");
  for (const file of [...distFiles, ...shaderFiles]) {
    hash.update(`${file.relativePath}\n`);
    hash.update(await readFile(file.absolutePath));
  }
  const packageJson = JSON.parse(await readFile(path.join(projectRoot, "package.json"), "utf8"));
  return `${packageJson.version}-${hash.digest("hex").slice(0, 12)}`;
}

async function writeIfMissing(filePath, content) {
  try {
    await stat(filePath);
    return;
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, content, "utf8");
}

const releaseReadme = `Local Web Player 便携版
======================

双击 LocalWebPlayer.exe 启动，启动后会自动打开浏览器。

- 默认监听 0.0.0.0:3001，局域网内其他设备可访问；只想本机访问可运行：
    LocalWebPlayer.exe --local
- 配置文件：config\\app.json（端口、媒体库、投屏、并发数等）
- 数据目录：.local-web-player-data\\（影片进度、标签、缩略图、sqlite 数据库）
- 可选环境变量：.env.local（例如 DEEPSEEK_API_KEY，可从 .env.local.example 复制）
- 需要 ffmpeg / ffprobe 在 PATH 中，或在 exe 同目录的 tools\\ffmpeg\\bin 下；
  没有 ffmpeg 时浏览与播放仍可用，缩略图、探测、转封装等后台能力会报缺少工具。

命令行参数：
  --port <端口>   覆盖 config\\app.json 的 server.port
  --host <地址>   监听地址，默认 0.0.0.0
  --local         只允许本机访问（--host 127.0.0.1）
  --root <目录>   配置与数据目录，默认 exe 所在目录
  --no-open       启动后不自动打开浏览器
  --help          显示帮助

说明：
- 这是未签名的自包含程序，Windows 可能提示“未知发布者”；SHA-256 校验值见构建输出。
- 程序关闭窗口即停止服务；媒体处理任务会被记为中断，下次启动可继续/重试。
- 升级时直接替换 exe 即可，config\\ 与 .local-web-player-data\\ 不要删除。
`;

const envExample = `# 复制为 .env.local 后填写；不要把真实密钥提交到仓库。
DEEPSEEK_API_KEY=
DEEPSEEK_MODEL=deepseek-chat
`;

async function main() {
  const skipBuild = process.argv.includes("--skip-build");

  if (process.platform !== "win32") {
    throw new Error("当前打包脚本只支持 Windows（SEA 注入 + node.exe 复制）。");
  }

  if (!skipBuild) {
    console.log("[package] 构建前端与类型检查…");
    await runNode(["scripts/build.mjs"]);
  } else {
    console.log("[package] --skip-build：复用现有 dist/");
  }

  try {
    await stat(path.join(distRoot, "index.html"));
  } catch {
    throw new Error("dist/index.html 不存在：先运行 npm run build，或去掉 --skip-build。");
  }

  const distFiles = await collectFiles(distRoot);
  const shaderFiles = await collectFiles(shaderRoot);
  const buildId = await computeBuildId(distFiles, shaderFiles);
  console.log(`[package] buildId=${buildId}，dist ${distFiles.length} 个文件，着色器 ${shaderFiles.length} 个文件`);

  await mkdir(packageRoot, { recursive: true });
  const bundlePath = path.join(packageRoot, "standalone.cjs");
  const blobPath = path.join(packageRoot, "sea-prep.blob");
  const manifestPath = path.join(packageRoot, "runtime-manifest.json");
  const seaConfigPath = path.join(packageRoot, "sea-config.json");

  console.log("[package] 打包独立服务器入口…");
  await esbuild.build({
    entryPoints: [path.join(projectRoot, "server", "standaloneMain.mjs")],
    bundle: true,
    platform: "node",
    format: "cjs",
    target: "node24",
    outfile: bundlePath,
    logLevel: "info",
    legalComments: "none",
    sourcemap: false,
    // SEA 入口是 CJS，没有 import.meta；processRunner 的兜底路径改成 exe 同级目录。
    // 正常启动会先调用 setProcessDefaultCwd(projectRoot)，这里只是防御性兜底。
    banner: {
      js: `const __localWebPlayerEntryUrl = require("node:url").pathToFileURL(require("node:path").join(require("node:path").dirname(process.execPath), "server", "processRunner.mjs")).href;`,
    },
    define: {
      "import.meta.url": "__localWebPlayerEntryUrl",
    },
  });

  const staticFiles = [];
  const assets = {};
  for (const file of distFiles) {
    staticFiles.push({ path: file.relativePath, size: (await stat(file.absolutePath)).size });
    assets[`dist/${file.relativePath}`] = file.absolutePath;
  }
  const shaderManifest = [];
  for (const file of shaderFiles) {
    shaderManifest.push({ path: file.relativePath, size: (await stat(file.absolutePath)).size });
    assets[`assets/shaders/${file.relativePath}`] = file.absolutePath;
  }

  await writeFile(
    manifestPath,
    `${JSON.stringify({ buildId, staticFiles, shaderFiles: shaderManifest }, null, 2)}\n`,
    "utf8",
  );
  assets["runtime-manifest.json"] = manifestPath;

  await writeFile(
    seaConfigPath,
    `${JSON.stringify(
      {
        main: bundlePath,
        output: blobPath,
        disableExperimentalSEAWarning: true,
        assets,
      },
      null,
      2,
    )}\n`,
    "utf8",
  );

  console.log("[package] 生成 SEA blob…");
  await runNode(["--experimental-sea-config", seaConfigPath]);

  await mkdir(releaseRoot, { recursive: true });
  const executablePath = path.join(releaseRoot, "LocalWebPlayer.exe");
  await rm(executablePath, { force: true });
  await copyFile(process.execPath, executablePath);

  console.log("[package] 注入 SEA blob…");
  const { inject } = await import("postject");
  await inject(executablePath, "NODE_SEA_BLOB", await readFile(blobPath), {
    sentinelFuse: seaFuse,
    machoSegmentName: "NODE_SEA",
  });

  await writeIfMissing(path.join(releaseRoot, "config", "app.json"), `${JSON.stringify({
    server: { port: 3001 },
    casting: { enabled: true, gatewayPort: 3002 },
    media: { roots: [] },
    photoAlbums: { roots: [] },
  }, null, 2)}\n`);
  await writeIfMissing(path.join(releaseRoot, "README.txt"), releaseReadme);
  await writeIfMissing(path.join(releaseRoot, ".env.local.example"), envExample);

  const executableStat = await stat(executablePath);
  const digest = createHash("sha256").update(await readFile(executablePath)).digest("hex");
  console.log("");
  console.log("[package] 完成：");
  console.log(`  文件: ${executablePath}`);
  console.log(`  大小: ${(executableStat.size / 1024 / 1024).toFixed(1)} MB`);
  console.log(`  SHA-256: ${digest}`);
  console.log("");
  console.log("  直接双击 LocalWebPlayer.exe 即可；首次运行会在同目录创建 .local-web-player-data/。");
}

main().catch((error) => {
  console.error("");
  console.error(`[package] 失败：${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
