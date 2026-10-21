import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";

import {
  buildThunderLaunchArgs,
  createThunderProtocolUrl,
  decodeWindowsConsoleText,
  expandWindowsEnvironmentVariables,
  findFallbackThunderExecutables,
  isThunderExecutable,
  openThunderLinks,
  parseRegistryCommandOutput,
  parseWindowsCommandLine,
  resolveThunderLaunchPlan,
  ThunderLaunchError,
} from "../server/thunderLinkLauncher.mjs";

const hashA = "0e211bd77975063677b872a89755dd98b793ae3d";
const hashB = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const magnetA = `magnet:?xt=urn:btih:${hashA}&dn=first`;
const magnetB = `magnet:?xt=urn:btih:${hashB}&dn=second`;
const ed2kA = `ed2k://|file|300MIUM-1457_restored.mp4|5080043638|5285C12B24139BCB89B45FF3ACC46AFF|/`;
const thunderExecutable = "D:\\Thunder Network\\Thunder\\Program\\Thunder.exe";

const registryOutput = `\r\nHKEY_CLASSES_ROOT\\magnet\\shell\\open\\command\r\n    (Ĭ��)    REG_SZ    "D:\\Thunder Network\\Thunder\\Program\\Thunder.exe" "%1" -StartType:magnet\r\n\r\n`;
const ed2kRegistryOutput = `\r\nHKEY_CLASSES_ROOT\\ed2k\\shell\\open\\command\r\n    (Ĭ��)    REG_SZ    "D:\\Thunder Network\\Thunder\\Program\\Thunder.exe" "%1" -StartType:ed2k\r\n\r\n`;

function createSpawnRecorder({ failOnCall = -1 } = {}) {
  const calls = [];
  const spawnImpl = (command, args, options) => {
    calls.push({ command, args, options });
    const child = new EventEmitter();
    child.unref = () => {};
    queueMicrotask(() => {
      if (failOnCall === calls.length - 1) child.emit("error", Object.assign(new Error("spawn failed"), { code: "EACCES" }));
      else child.emit("spawn");
    });
    return child;
  };
  return { calls, spawnImpl };
}

function stubRegistry(commands) {
  return async (key) => {
    const value = commands[key];
    if (!value) {
      const error = new Error("not found");
      error.code = 1;
      throw error;
    }
    return value;
  };
}

test("按 Windows 引号规则拆出可执行文件与参数", () => {
  assert.deepEqual(parseWindowsCommandLine(`"${thunderExecutable}" "%1" -StartType:magnet`), [
    thunderExecutable,
    "%1",
    "-StartType:magnet",
  ]);
  assert.deepEqual(parseWindowsCommandLine(`${thunderExecutable} "%1"`), [thunderExecutable, "%1"]);
});

test("解析 reg query 输出、展开环境变量并忽略本地化标签", () => {
  assert.equal(parseRegistryCommandOutput(registryOutput), `"${thunderExecutable}" "%1" -StartType:magnet`);
  assert.equal(expandWindowsEnvironmentVariables("%ProgramFiles%\\Thunder\\Thunder.exe", { ProgramFiles: "D:\\Apps" }), "D:\\Apps\\Thunder\\Thunder.exe");
});

test("中文控制台输出先按 UTF-8 严格解，失败后回退 GBK 不会抛错", () => {
  const gbkDefaultLabel = Buffer.from([0x28, 0xc4, 0xac, 0xc8, 0xcf, 0x29]);
  assert.equal(decodeWindowsConsoleText(gbkDefaultLabel), "(默认)");
  assert.equal(decodeWindowsConsoleText(Buffer.from("REG_SZ", "utf8")), "REG_SZ");
});

test("替换 %1 / %L；模板没有占位符时把链接追加到末尾", () => {
  assert.deepEqual(buildThunderLaunchArgs(["%1", "-StartType:magnet"], magnetA), [magnetA, "-StartType:magnet"]);
  assert.deepEqual(buildThunderLaunchArgs(["%L"], magnetA), [magnetA]);
  assert.deepEqual(buildThunderLaunchArgs(["-StartType:magnet"], magnetA), ["-StartType:magnet", magnetA]);
});

test("thunder:// 协议链接按 AA…ZZ + UTF-8 base64 生成", () => {
  const encoded = createThunderProtocolUrl(magnetA).replace("thunder://", "");
  assert.equal(Buffer.from(encoded, "base64").toString("utf8"), `AA${magnetA}ZZ`);
});

test("只认 Thunder.exe 的关联，magnet 被别的下载器抢走时继续找迅雷", async () => {
  const plan = await resolveThunderLaunchPlan({
    platform: "win32",
    env: { ProgramFiles: "D:\\Apps" },
    queryRegistry: stubRegistry({
      "HKCR\\magnet\\shell\\open\\command": '    REG_SZ    "D:\\qBittorrent\\qbittorrent.exe" "%1"',
      "HKCR\\thunder\\shell\\open\\command": registryOutput,
    }),
    fileExists: (filePath) => filePath === thunderExecutable,
  });
  assert.deepEqual(plan, {
    executable: thunderExecutable,
    argsTemplate: ["%1", "-StartType:magnet"],
    target: "thunder",
    source: "registry",
  });
});

test("ed2k 协议按自己的注册表关联启动，不借用 magnet 的命令", async () => {
  const plan = await resolveThunderLaunchPlan({
    protocol: "ed2k",
    platform: "win32",
    env: { ProgramFiles: "D:\\Apps" },
    queryRegistry: stubRegistry({
      "HKCR\\ed2k\\shell\\open\\command": ed2kRegistryOutput,
      "HKCR\\magnet\\shell\\open\\command": registryOutput,
    }),
    fileExists: (filePath) => filePath === thunderExecutable,
  });
  assert.deepEqual(plan, {
    executable: thunderExecutable,
    argsTemplate: ["%1", "-StartType:ed2k"],
    target: "ed2k",
    source: "registry",
  });
});

test("ed2k 关联缺失时退回 thunder:// 关联", async () => {
  const plan = await resolveThunderLaunchPlan({
    protocol: "ed2k",
    platform: "win32",
    env: {},
    queryRegistry: stubRegistry({
      "HKCR\\thunder\\shell\\open\\command": `    REG_SZ    "${thunderExecutable}" "%1" -StartType:thunder`,
    }),
    fileExists: () => true,
  });
  assert.equal(plan?.target, "thunder");
});

test("注册表里没有时按常见安装目录兜底，并按协议写 StartType", async () => {
  const plan = await resolveThunderLaunchPlan({
    platform: "win32",
    env: { ProgramFiles: "D:\\Apps" },
    queryRegistry: stubRegistry({}),
    fileExists: (filePath) => filePath === "D:\\Apps\\Thunder Network\\Thunder\\Program\\Thunder.exe",
  });
  assert.equal(plan?.source, "fallback");
  assert.equal(plan?.target, "magnet");
  assert.deepEqual(findFallbackThunderExecutables({ ProgramFiles: "D:\\Apps" }), [
    "D:\\Apps\\Thunder Network\\Thunder\\Program\\Thunder.exe",
  ]);
  assert.equal(isThunderExecutable(thunderExecutable), true);
  assert.equal(isThunderExecutable("C:\\qBittorrent\\qbittorrent.exe"), false);

  const ed2kPlan = await resolveThunderLaunchPlan({
    protocol: "ed2k",
    platform: "win32",
    env: { ProgramFiles: "D:\\Apps" },
    queryRegistry: stubRegistry({}),
    fileExists: (filePath) => filePath === "D:\\Apps\\Thunder Network\\Thunder\\Program\\Thunder.exe",
  });
  assert.equal(ed2kPlan?.target, "ed2k");
  assert.deepEqual(ed2kPlan?.argsTemplate, ["%1", "-StartType:ed2k"]);
});

test("找不到迅雷时给明确的错误码，而不是假装成功", async () => {
  await assert.rejects(
    openThunderLinks({
      links: [magnetA],
      platform: "win32",
      queryRegistry: stubRegistry({}),
      env: {},
      fileExists: () => false,
      logger: { warn() {} },
    }),
    (error) => error instanceof ThunderLaunchError && error.code === "THUNDER_NOT_FOUND",
  );
});

test("逐条启动迅雷、去重并回报失败项", async () => {
  const { calls, spawnImpl } = createSpawnRecorder({ failOnCall: 1 });
  const result = await openThunderLinks({
    links: [magnetA, magnetB, `${magnetA}&tr=extra`, "not a magnet"],
    platform: "win32",
    spawnImpl,
    queryRegistry: stubRegistry({ "HKCR\\magnet\\shell\\open\\command": registryOutput }),
    fileExists: () => true,
    launchDelayMs: 0,
    logger: { warn() {} },
  });
  assert.deepEqual(result.launched.map((item) => item.id), [hashA]);
  assert.deepEqual(result.failed.map((item) => item.id), [hashB]);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].command, thunderExecutable);
  assert.deepEqual(calls[0].args, [magnetA, "-StartType:magnet"]);
  assert.equal(calls[0].options.shell, undefined, "spawn 必须走参数数组，不能拼 shell");
  assert.equal(result.thunderDetected, true);
});

test("磁力与 ed2k 混在一批里时各走各的协议关联", async () => {
  const { calls, spawnImpl } = createSpawnRecorder();
  const result = await openThunderLinks({
    links: [magnetA, ed2kA],
    platform: "win32",
    spawnImpl,
    queryRegistry: stubRegistry({
      "HKCR\\magnet\\shell\\open\\command": registryOutput,
      "HKCR\\ed2k\\shell\\open\\command": ed2kRegistryOutput,
    }),
    fileExists: () => true,
    launchDelayMs: 0,
    logger: { warn() {} },
  });
  assert.deepEqual(result.launched.map((item) => item.kind), ["magnet", "ed2k"]);
  assert.deepEqual(calls[0].args, [magnetA, "-StartType:magnet"]);
  assert.deepEqual(calls[1].args, [ed2kA, "-StartType:ed2k"]);
});

test("thunder 关联用 thunder:// 编码后的链接，并把原始 magnet 放进 base64", async () => {
  const { calls, spawnImpl } = createSpawnRecorder();
  await openThunderLinks({
    links: [magnetA],
    platform: "win32",
    spawnImpl,
    queryRegistry: stubRegistry({
      "HKCR\\thunder\\shell\\open\\command": `    REG_SZ    "${thunderExecutable}" "%1" -StartType:thunder`,
    }),
    fileExists: () => true,
    launchDelayMs: 0,
    logger: { warn() {} },
  });
  const encoded = calls[0].args[0].replace("thunder://", "");
  assert.equal(Buffer.from(encoded, "base64").toString("utf8"), `AA${magnetA}ZZ`);
});

test("超过一次上限时直接拒绝，避免弹窗多选后无限拉起", async () => {
  const links = Array.from({ length: 21 }, (_, index) => `magnet:?xt=urn:btih:${String(index).padStart(40, "0")}`);
  await assert.rejects(
    openThunderLinks({ links, platform: "win32", logger: { warn() {} } }),
    (error) => error instanceof ThunderLaunchError && error.code === "TOO_MANY_LINKS",
  );
});

test("全部链接都不是可识别格式时明确报 INVALID_THUNDER_LINK", async () => {
  await assert.rejects(
    openThunderLinks({ links: ["not a link"], platform: "win32", logger: { warn() {} } }),
    (error) => error instanceof ThunderLaunchError && error.code === "INVALID_THUNDER_LINK",
  );
});
