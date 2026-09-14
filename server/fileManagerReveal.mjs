// 用系统文件管理器定位一个磁盘文件（库外文件清理页的「打开所在文件夹」）。
//
// 为什么放服务端：媒体库根目录的本机绝对路径只有服务端知道（browser 源媒体库拿的是
// 目录句柄 + `localPath`），网页没法把一个浏览器侧路径交给资源管理器。
//
// 安全边界：只接受「媒体库根 + 相对路径」，由调用方先做 root 内解析（见 libraryCleanup.mjs
// 的 resolveCleanupEntryPath）。这里再做两层防护——工作目录固定成调用方给的安全目录
// （不继承服务进程 cwd，免得某个平台的 open 变体把相对路径当成 cwd 打开），并且整条路径
// 只作为**单个参数**传给文件管理器，`shell: false`，路径里的空格、`&`、`"` 都不会变成命令。
import { spawn } from "node:child_process";
import { lstat } from "node:fs/promises";
import path from "node:path";

const missingPathCodes = new Set(["ENOENT", "ENOTDIR"]);

/**
 * 按目标平台选路径语义：测试要能在任一平台上验证 Windows/macOS/Linux 三种分支，
 * 而 path.win32 / path.posix 各自解析自己的绝对路径形态，不会被宿主平台带偏。
 */
function pathFor(platform) {
  return platform === "win32" ? path.win32 : path.posix;
}

/**
 * 把「打开文件管理器」这一步抽出来，方便单测注入假的 spawn。
 *
 * 成功后立即返回（不 `await` 文件管理器退出）：explorer.exe 拉起窗口后自己就结束，
 * `open -R` / `xdg-open` 也可能长期挂着，等它们只会让 HTTP 请求悬着。
 */
export function openPathWithFileManager(targetPath, {
  platform = process.platform,
  spawnImpl = spawn,
  cwd = process.cwd(),
} = {}) {
  const pathImpl = pathFor(platform);
  const resolvedTarget = pathImpl.resolve(targetPath);
  const directory = pathImpl.dirname(resolvedTarget);
  if (platform === "win32") {
    // Windows 上只打开**所在目录**，不用 `/select,<文件>`：这条开关在实测里并不可靠——
    // 目标在 `G:\番剧\约会大作战\[DBD-Raws]…\CDs\01\xxx.flac` 这类长中文/方括号路径上时，
    // explorer 会完全无视路径并把「文档」打开（同样是 `/select,`，换成 `C:\Windows\notepad.exe`
    // 却能正常选中），表现就是"点「打开」却跳到了文档目录"。目录本身作为唯一参数传进去
    // 则稳定可用，也省得再依赖 explorer 那套经常不可信的退出码（复用已有窗口时经常给 1）。
    return spawnDetached(spawnImpl, "explorer.exe", [directory], { cwd: safeCwd(cwd, pathImpl) });
  }
  if (platform === "darwin") {
    // macOS 的 open 必须给真实存在的目标，所以只传调用方校验过的磁盘路径。
    return spawnDetached(spawnImpl, "open", ["-R", resolvedTarget], { cwd: safeCwd(cwd, pathImpl) });
  }
  // Linux / 其他 POSIX：打开文件所在目录。各文件管理器对「选中某个文件」的参数口径不一致，
  // 与其猜它支持哪个，不如稳定地把目录打开。
  return spawnDetached(spawnImpl, "xdg-open", [pathImpl.isAbsolute(directory) ? directory : resolvedTarget], {
    cwd: safeCwd(cwd, pathImpl),
  });
}

/** 打开目录本身；与“定位文件”分开，Windows 不能再对目录取 dirname。 */
export function openDirectoryWithFileManager(directoryPath, {
  platform = process.platform,
  spawnImpl = spawn,
  cwd = process.cwd(),
} = {}) {
  const pathImpl = pathFor(platform);
  const directory = pathImpl.resolve(directoryPath);
  const command = platform === "win32" ? "explorer.exe" : platform === "darwin" ? "open" : "xdg-open";
  return spawnDetached(spawnImpl, command, [directory], { cwd: safeCwd(cwd, pathImpl) });
}

/** 兜底工作目录：必须是绝对路径，否则 spawn 会拿服务进程 cwd 去解析（等于没兜底）。 */
function safeCwd(cwd, pathImpl) {
  return typeof cwd === "string" && pathImpl.isAbsolute(cwd) ? cwd : undefined;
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
      child = spawnImpl(command, args, { detached: true, stdio: "ignore", windowsHide: false, cwd });
    } catch (error) {
      finish(error);
      return;
    }
    child.once("error", (error) => finish(error));
    child.once("spawn", () => {
      child.unref?.();
      finish(null);
    });
  });
}

/**
 * 打开「媒体库根 + 相对路径」指向的文件所在文件夹。
 *
 * 先 lstat 一次再打开：目标已经不在时，与其让资源管理器自作主张（Windows 上 explorer 对
 * 无效/无法解析的路径会**退出码 1 且没有任何输出**，同时给用户弹出「文档」目录——表现就是
 * "点开却是别的地方"），不如直说文件已经不在磁盘上。目标在不在与文件管理器打开的是哪个
 * 目录是两件事：后者由 `openPathWithFileManager` 决定（Windows 只开所在目录）。
 *
 * 返回 { absolutePath }；失败时抛错，由调用方把消息交给页面。
 */
export async function revealMediaPathInFileManager({ rootPath, relativePath, ...options } = {}) {
  const platform = options.platform ?? process.platform;
  const pathImpl = pathFor(platform);
  if (!rootPath || !pathImpl.isAbsolute(String(rootPath))) {
    throw revealError("NO_LOCAL_PATH", "这个媒体库还没有配置本机路径，无法打开所在文件夹。");
  }
  if (typeof relativePath !== "string" || !relativePath) {
    throw revealError("INVALID_PATH", "缺少要定位的文件路径。");
  }
  const target = pathImpl.join(rootPath, ...String(relativePath).replace(/\\/g, "/").split("/").filter(Boolean));
  const lstatImpl = options.lstatImpl ?? lstat;
  const info = await lstatImpl(target).catch((error) => {
    if (missingPathCodes.has(error?.code)) return null;
    throw error;
  });
  if (!info) throw revealError("TARGET_MISSING", "这个文件已经不在磁盘上，无法打开所在文件夹。");
  await openPathWithFileManager(target, { ...options, platform });
  // 连打开的那个目录一起回给客户端：Windows 打开的是所在文件夹而不是选中文件，
  // 回执必须说清"到底打开了哪里"，不能拿文件路径冒充目录。
  return { absolutePath: target, directory: pathImpl.dirname(target) };
}

/** 带 code 的失败：调用方靠 code 决定 HTTP 状态码，不靠正则去猜文案。 */
function revealError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}
