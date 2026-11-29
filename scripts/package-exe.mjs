// 把 Web Player 打成 Windows 便携目录：托盘启动器 + SEA 服务端。
//
// 流程：
//   1. `scripts/build.mjs` 产出 dist（必须走它，原因见 AGENTS.md 的 esbuild 临时目录问题）
//   2. esbuild 把独立服务器入口打成 CJS（SEA 入口只支持 CJS，不支持 ESM/top-level await）
//   3. 把 dist 与 assets/shaders 作为 SEA assets 写进 blob
//   4. 复制当前 node.exe 并用 postject 注入 blob → release/LocalWebPlayer.Server.exe
//   5. 用系统自带 csc.exe 编译 WinForms 托盘启动器 → release/LocalWebPlayer.exe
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
const launcherRoot = path.join(projectRoot, "launcher");
const launcherSource = path.join(launcherRoot, "LocalWebPlayerLauncher.cs");
const launcherIcon = path.join(launcherRoot, "app.ico");
const projectMarkerPath = path.join(projectRoot, ".local-web-player-project");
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

async function setReleaseIntegrity() {
  try {
    await run("icacls", [releaseRoot, "/setintegritylevel", "High", "/T"]);
    console.log("[package] release 完整性级别已设为 High，避免沙箱 Low 标签导致托盘图标无法注册");
  } catch (error) {
    console.warn(`[package] 设置 release 完整性级别失败（普通环境不影响托盘）：${error.message}`);
  }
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

双击 LocalWebPlayer.exe 启动（托盘程序），启动后会自动打开浏览器。
关闭浏览器窗口不会停止服务；请使用托盘菜单的“退出 Local Web Player”。

目录内容：
  LocalWebPlayer.exe         托盘启动器
  LocalWebPlayer.Server.exe  服务端（调试时可直接运行，会显示控制台日志）
  config\\app.json            端口、媒体库、投屏、并发数等配置
  .local-web-player-data\\    影片进度、标签、缩略图、sqlite 数据库
  logs\\                      启动器与服务端日志
  tools\\ffmpeg\\bin\\         可选的便携版 ffmpeg / ffprobe

托盘菜单：
  打开 Web UI / 打开数据目录 / 打开设置文件 / 打开日志目录 / 重启服务器 / 退出

如果托盘图标没有直接显示在任务栏，点任务栏的 ^ 查看隐藏图标；也可以在
“设置 > 个性化 > 任务栏 > 其他系统托盘图标”里把 Local Web Player 设为显示。

启动选项（传给 LocalWebPlayer.exe）：
  --local         只允许本机访问（默认监听 0.0.0.0，局域网可访问）
  --root <目录>   配置与数据目录；默认启动器所在目录，或源码项目根目录（见下）
  --no-browser    启动后不自动打开浏览器（调试用）

调试服务端（会显示控制台）：
  LocalWebPlayer.Server.exe --port 3010 --local

说明：
- 默认数据目录：启动器会从自身目录向上查找 .local-web-player-project 标记。
  如果本目录在源码项目里，会使用项目根目录的 config\\ 与 .local-web-player-data\\，
  方便直接沿用开发时的媒体库和播放进度；把本目录单独复制到别处后，则使用本目录。
  需要强制指定时用 --root。
- 默认监听 0.0.0.0:3001；端口、媒体库等在 config\\app.json 里改。
- 可选环境变量：.env.local（例如 LOCAL_WEB_PLAYER_ALLOWED_HOSTS，可从 .env.local.example 复制）。
- 托盘启动器需要 Windows 自带的 .NET Framework 4.x（Windows 10/11 默认包含）；
  服务端是 Node SEA，不需要安装 Node。
- 需要 ffmpeg / ffprobe 在 PATH 中，或放在本目录的 tools\\ffmpeg\\bin 下；
  没有 ffmpeg 时浏览与播放仍可用，缩略图、探测、转封装等后台能力会报缺少工具。
- 这是未签名的程序，Windows 可能提示“未知发布者”；SHA-256 校验值见构建输出。
- 升级时替换 LocalWebPlayer.exe 与 LocalWebPlayer.Server.exe，config\\ 与
  .local-web-player-data\\ 不要删除。
- 正常退出会先请求服务端收尾（中断媒体任务、关闭投屏、结束 ffmpeg）；直接结束
  启动器进程时，启动器会强制结束服务端进程树。
`;

function toAssemblyVersion(version) {
  const parts = String(version)
    .split(/[.+-]/)
    .map((part) => part.replace(/\D/g, ""))
    .filter(Boolean)
    .slice(0, 3);
  while (parts.length < 3) parts.push("0");
  return `${parts.join(".")}.0`;
}

function findCsc() {
  const windowsDir = process.env.SystemRoot ?? process.env.WINDIR ?? "C:\\Windows";
  return path.join(windowsDir, "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe");
}

const envExample = `# 复制为 .env.local 后填写；不要把真实密钥提交到仓库。
# 允许额外访问的主机名（逗号分隔），例如局域网访问
# LOCAL_WEB_PLAYER_ALLOWED_HOSTS=192.168.1.20
`;

async function main() {
  const skipBuild = process.argv.includes("--skip-build");

  if (process.platform !== "win32") {
    throw new Error("当前打包脚本只支持 Windows（SEA 注入 + node.exe 复制 + csc）。");
  }

  const packageJson = JSON.parse(await readFile(path.join(projectRoot, "package.json"), "utf8"));
  const cscPath = findCsc();
  for (const requiredPath of [cscPath, launcherSource, launcherIcon]) {
    try {
      await stat(requiredPath);
    } catch {
      throw new Error(`缺少托盘启动器构建文件：${requiredPath}`);
    }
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
  const serverExecutablePath = path.join(releaseRoot, "LocalWebPlayer.Server.exe");
  const launcherExecutablePath = path.join(releaseRoot, "LocalWebPlayer.exe");
  await rm(serverExecutablePath, { force: true });
  await rm(launcherExecutablePath, { force: true });
  await copyFile(process.execPath, serverExecutablePath);

  console.log("[package] 注入 SEA blob…");
  const { inject } = await import("postject");
  await inject(serverExecutablePath, "NODE_SEA_BLOB", await readFile(blobPath), {
    sentinelFuse: seaFuse,
    machoSegmentName: "NODE_SEA",
  });

  const assemblyVersion = toAssemblyVersion(packageJson.version);
  const launcherInfoPath = path.join(packageRoot, "LauncherBuildInfo.cs");
  await writeFile(
    launcherInfoPath,
    `using System.Reflection;

[assembly: AssemblyVersion("${assemblyVersion}")]
[assembly: AssemblyFileVersion("${assemblyVersion}")]
[assembly: AssemblyProduct("Local Web Player")]

namespace LocalWebPlayer.Launcher
{
    internal static class LauncherBuildInfo
    {
        internal const string Version = "${packageJson.version}";
    }
}
`,
    "utf8",
  );

  console.log("[package] 编译托盘启动器…");
  await run(cscPath, [
    "/nologo",
    "/target:winexe",
    "/codepage:65001",
    "/optimize+",
    `/out:${launcherExecutablePath}`,
    `/win32icon:${launcherIcon}`,
    "/reference:System.Windows.Forms.dll",
    "/reference:System.Drawing.dll",
    launcherSource,
    launcherInfoPath,
  ]);

  await writeIfMissing(path.join(releaseRoot, "config", "app.json"), `${JSON.stringify({
    server: { port: 3001 },
    casting: { enabled: true, gatewayPort: 3002 },
    media: { roots: [] },
    photoAlbums: { roots: [] },
  }, null, 2)}\n`);
  // README 随版本更新，必须覆盖；config 与 .env.local.example 只在缺失时创建。
  await writeFile(path.join(releaseRoot, "README.txt"), releaseReadme, "utf8");
  await writeIfMissing(path.join(releaseRoot, ".env.local.example"), envExample);

  // 标记源码项目根目录：release/ 下的托盘启动器会向上找到它，默认读取本目录的数据。
  // 把 release/ 单独复制到别处后没有这个标记，启动器就退回自身目录，不影响便携分发。
  await writeFile(
    projectMarkerPath,
    [
      "Local Web Player 项目标记。",
      "release/ 下的托盘启动器会向上查找此文件，并默认使用本目录的 config/ 与 .local-web-player-data/。",
      "",
    ].join("\n"),
    "utf8",
  );

  await setReleaseIntegrity();

  const launcherStat = await stat(launcherExecutablePath);
  const serverStat = await stat(serverExecutablePath);
  const launcherDigest = createHash("sha256").update(await readFile(launcherExecutablePath)).digest("hex");
  const serverDigest = createHash("sha256").update(await readFile(serverExecutablePath)).digest("hex");
  console.log("");
  console.log("[package] 完成：");
  console.log(`  启动器: ${launcherExecutablePath}`);
  console.log(`           ${(launcherStat.size / 1024).toFixed(1)} KB  SHA-256: ${launcherDigest}`);
  console.log(`  服务端: ${serverExecutablePath}`);
  console.log(`           ${(serverStat.size / 1024 / 1024).toFixed(1)} MB  SHA-256: ${serverDigest}`);
  console.log("");
  console.log("  双击 LocalWebPlayer.exe 启动托盘程序；源码项目内默认使用项目根目录的数据，独立分发时使用自身目录。");
}

main().catch((error) => {
  console.error("");
  console.error(`[package] 失败：${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
