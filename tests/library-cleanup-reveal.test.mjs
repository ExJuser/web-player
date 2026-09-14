import { EventEmitter } from "node:events";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { revealCleanupEntry, verifyCleanupEntry } from "../server/libraryCleanup.mjs";
import { openPathWithFileManager, revealMediaPathInFileManager } from "../server/fileManagerReveal.mjs";

/** 记录 spawn 调用的假实现：必须像真 child_process 一样先发 spawn 事件，否则调用方会一直等。 */
function createSpawnRecorder({ emit = "spawn", error = null } = {}) {
  const calls = [];
  const spawnImpl = (command, args, options) => {
    calls.push({ command, args, options });
    const child = new EventEmitter();
    child.unref = () => { child.unrefCalled = true; };
    setImmediate(() => {
      if (emit === "error") child.emit("error", error ?? new Error("spawn failed"));
      else child.emit("spawn");
    });
    return child;
  };
  return { calls, spawnImpl };
}

// 真实的 Windows 绝对路径只有在 Windows 上才解析得对（POSIX 上 path.resolve 会把 `D:\` 当成相对段），
// 所以这条平台用例按运行平台切换样例路径，别让它在别的机器上红。
const isWindowsHost = process.platform === "win32";
const absoluteSample = isWindowsHost ? "D:\\media\\show\\a.rar" : "/mnt/media/show/a.rar";
const sampleCwd = isWindowsHost ? "D:\\data" : "/tmp";
const sampleRoot = isWindowsHost ? "D:\\media" : "/mnt/media";
/** 单测里的「运行平台」：真实路径语意跟着宿主走，免得在 POSIX 上验证不了 Windows 那套 `D:\`。 */
const samplePlatform = isWindowsHost ? "win32" : "linux";

/** 只回一个假的目录/文件信息；missing 为真时给 ENOENT。 */
function createLstatStub({ missing = false, error = null } = {}) {
  const calls = [];
  const impl = async (target) => {
    calls.push(target);
    if (error) throw error;
    if (missing) {
      const missingError = new Error("ENOENT: no such file or directory");
      missingError.code = "ENOENT";
      throw missingError;
    }
    return { isFile: () => true, isDirectory: () => false, size: 1, mtimeMs: 1 };
  };
  return { calls, impl };
}

async function createTemporaryRoot(t) {
  const base = await mkdtemp(path.join(os.tmpdir(), "web-player-cleanup-reveal-"));
  const mediaRoot = path.join(base, "library");
  await mkdir(path.join(mediaRoot, "show"), { recursive: true });
  await writeFile(path.join(mediaRoot, "show", "a.rar"), "x", "utf8");
  t.after(async () => { await rm(base, { recursive: true, force: true }); });
  return { base, mediaRoot };
}

test("Windows 打开所在目录（不用 explorer /select），进程分离且不占用服务进程", async () => {
  const { calls, spawnImpl } = createSpawnRecorder();
  const target = absoluteSample;
  await openPathWithFileManager(target, { platform: "win32", spawnImpl, cwd: sampleCwd });

  assert.equal(calls.length, 1);
  assert.equal(calls[0].command, "explorer.exe");
  // `/select,<文件>` 在长中文/方括号路径上会被 explorer 无视并跳到「文档」目录（实测），
  // 所以只把**所在目录**当唯一参数传进去；这里同时钉住"不退化成 /select"。
  assert.deepEqual(calls[0].args, [path.win32.dirname(target)]);
  assert.doesNotMatch(calls[0].args[0], /^\/select,/);
  assert.equal(calls[0].options.detached, true, "文件管理器不能跟着服务进程一起被收掉");
  assert.equal(calls[0].options.stdio, "ignore");
  assert.equal(calls[0].options.shell, undefined, "不要走 shell：路径里的空格/&/引号不能变成命令");
});

test("macOS 用 open -R，Linux 用 xdg-open 打开所在目录", async () => {
  // 这两个平台的路径语义是 POSIX：样例必须写成 POSIX 绝对路径，
  // 否则在 Windows 上跑测试时 path.posix.resolve 会把 `D:\...` 挂到 cwd 下面。
  const posixSample = "/mnt/media/show/a.rar";
  const mac = createSpawnRecorder();
  await openPathWithFileManager(posixSample, { platform: "darwin", spawnImpl: mac.spawnImpl, cwd: "/tmp" });
  assert.equal(mac.calls[0].command, "open");
  assert.deepEqual(mac.calls[0].args, ["-R", posixSample]);

  const linux = createSpawnRecorder();
  await openPathWithFileManager(posixSample, { platform: "linux", spawnImpl: linux.spawnImpl, cwd: "/tmp" });
  assert.equal(linux.calls[0].command, "xdg-open");
  // 各文件管理器对「选中某个文件」的参数口径不一致，所以只打开目录。
  assert.deepEqual(linux.calls[0].args, ["/mnt/media/show"]);
});

test("工作目录必须是绝对路径：相对 cwd 等于没有兜底，宁可不传", async () => {
  const recorder = createSpawnRecorder();
  await openPathWithFileManager(absoluteSample, { platform: "win32", spawnImpl: recorder.spawnImpl, cwd: "relative/dir" });
  assert.equal(recorder.calls[0].options.cwd, undefined);

  const absolute = createSpawnRecorder();
  await openPathWithFileManager(absoluteSample, { platform: "win32", spawnImpl: absolute.spawnImpl, cwd: sampleCwd });
  assert.equal(absolute.calls[0].options.cwd, sampleCwd);
});

test("拉起失败要抛错，不能静默当成打开成功", async () => {
  const { spawnImpl } = createSpawnRecorder({ emit: "error", error: new Error("explorer missing") });
  await assert.rejects(
    () => openPathWithFileManager("/mnt/media/a.rar", { platform: "linux", spawnImpl, cwd: "/tmp" }),
    /explorer missing/,
  );
});

test("先确认目标还在再打开：文件没了就不拉起文件管理器", async () => {
  const spawnRecorder = createSpawnRecorder();
  const lstat = createLstatStub({ missing: true });
  await assert.rejects(
    () => revealMediaPathInFileManager({
      rootPath: sampleRoot,
      relativePath: "show/gone.rar",
      platform: isWindowsHost ? "win32" : "linux",
      spawnImpl: spawnRecorder.spawnImpl,
      lstatImpl: lstat.impl,
      cwd: sampleCwd,
    }),
    /已经不在磁盘上/,
  );
  assert.equal(spawnRecorder.calls.length, 0, "目标不存在时 explorer 会跳到「文档」目录，绝不能拉起来");
});

test("正常路径：拼接根目录后传绝对路径，按平台给参数", async () => {
  const spawnRecorder = createSpawnRecorder();
  const lstat = createLstatStub();
  const rootPath = isWindowsHost ? "D:\\media" : "/mnt/media";
  const relativePath = isWindowsHost ? "show\\a.rar" : "show/a.rar";
  const revealed = await revealMediaPathInFileManager({
    rootPath,
    relativePath,
    platform: "win32",
    spawnImpl: spawnRecorder.spawnImpl,
    lstatImpl: lstat.impl,
    cwd: sampleCwd,
  });
  const expected = path.join(rootPath, "show", "a.rar");
  assert.equal(revealed.absolutePath, expected);
  // 回执里连打开的那个目录一起给出：Windows 开的是所在文件夹，不能拿文件路径冒充。
  assert.equal(revealed.directory, path.win32.dirname(expected));
  assert.equal(lstat.calls[0], expected);
  assert.deepEqual(spawnRecorder.calls[0].args, [path.win32.dirname(expected)]);
});

test("「打开所在文件夹」走与删除同一份路径约束", async () => {
  const { mediaRoot } = await createTemporaryRoot(test);
  const localRoot = { id: "local", label: "本机库", path: mediaRoot, source: "local" };

  const spawnRecorder = createSpawnRecorder();
  const allowed = await revealCleanupEntry({
    root: localRoot,
    relativePath: "show/a.rar",
    platform: samplePlatform,
    spawnImpl: spawnRecorder.spawnImpl,
    lstatImpl: createLstatStub().impl,
    cwd: mediaRoot,
  });
  assert.equal(allowed.ok, true);
  assert.ok(allowed.absolutePath.endsWith(path.join("show", "a.rar")));

  // 越出媒体库的相对路径必须拒绝，而且不能拉起任何进程。
  for (const relativePath of ["../outside.txt", "show/../../outside.txt", "/etc/passwd", ""]) {
    const rejected = await revealCleanupEntry({
      root: localRoot,
      relativePath,
      platform: samplePlatform,
      spawnImpl: spawnRecorder.spawnImpl,
      lstatImpl: createLstatStub().impl,
      cwd: mediaRoot,
    });
    assert.equal(rejected.ok, false, `${relativePath} 不该被放行`);
    assert.ok(["INVALID_PATH", "OUTSIDE_ROOT"].includes(rejected.code), `意外的拒绝码：${rejected.code}`);
    assert.ok(rejected.message.length > 0, "拒绝必须带人话文案");
  }
  assert.equal(spawnRecorder.calls.length, 1, "只有合法的那一次才该拉起文件管理器");

  // browser 源媒体库没有 localPath（本机路径）时，打开所在文件夹没有可用的磁盘位置。
  const withoutLocalPath = await revealCleanupEntry({
    root: { id: "browser", label: "浏览器库", path: "browser-handle", source: "browser" },
    relativePath: "show/a.rar",
    spawnImpl: spawnRecorder.spawnImpl,
  });
  assert.equal(withoutLocalPath.ok, false);
  assert.equal(withoutLocalPath.code, "NO_LOCAL_PATH");
  assert.match(withoutLocalPath.message, /本机路径/);
});

test("目标磁盘上已经不存在时给出「已经不在」而不是打开别处", async () => {
  const { mediaRoot } = await createTemporaryRoot(test);
  const revealed = await revealCleanupEntry({
    root: { id: "local", label: "本机库", path: mediaRoot, source: "local" },
    relativePath: "show/gone.rar",
    platform: samplePlatform,
    spawnImpl: createSpawnRecorder().spawnImpl,
    cwd: mediaRoot,
  });
  assert.equal(revealed.ok, false);
  assert.equal(revealed.code, "TARGET_MISSING", `实际消息：${revealed.message}`);
  assert.match(revealed.message, /已经不在/);
});

test("打开所在文件夹不校验 size/mtime：文件被改过照样能定位（与删除不同）", async () => {
  const { mediaRoot } = await createTemporaryRoot(test);
  const fileStat = await stat(path.join(mediaRoot, "show", "a.rar"));
  const entry = {
    relativePath: "show/a.rar",
    name: "a.rar",
    // 故意给一个和磁盘不一致的 size/mtime：删除会被拦，但"我只是想去看一眼"不该被拦。
    size: fileStat.size + 999,
    lastModified: Math.round(fileStat.mtimeMs) + 999,
    category: "archive",
  };
  const root = { id: "local", label: "本机库", path: mediaRoot, source: "local" };

  // 删除校验（真实 lstat + realpath）看到 size/mtime 不一致就必须拦。
  const verify = await verifyCleanupEntry({ root, entry });
  assert.equal(verify.ok, false);
  assert.equal(verify.reason, "IDENTITY_CHANGED");

  // 同一个文件，「打开所在文件夹」照样能定位——它只做 root 内路径约束，不校验文件身份。
  const revealed = await revealCleanupEntry({
    root,
    relativePath: "show/a.rar",
    platform: samplePlatform,
    spawnImpl: createSpawnRecorder().spawnImpl,
    cwd: mediaRoot,
  });
  assert.equal(revealed.ok, true);
});
