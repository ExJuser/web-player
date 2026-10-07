import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";

import { activeChildProcessCount, detectTools, killActiveChildProcessesSync, runProcess, terminateActiveChildProcesses, terminateChildProcess } from "../server/processRunner.mjs";

const projectRoot = resolve(import.meta.dirname, "..");

test("runProcess resolves stdout for successful commands", async () => {
  const output = await runProcess(process.execPath, ["-e", "process.stdout.write('ok')"]);

  assert.equal(output, "ok");
});

test("runProcess defaults cwd to the project root", async () => {
  const previousCwd = process.cwd();
  const temporaryDirectory = await mkdtemp(join(tmpdir(), "process-runner-"));
  try {
    process.chdir(temporaryDirectory);

    const output = await runProcess(process.execPath, ["-e", "process.stdout.write(process.cwd())"]);

    assert.equal(output, projectRoot);
  } finally {
    process.chdir(previousCwd);
    await rm(temporaryDirectory, { recursive: true, force: true });
  }
});

test("runProcess rejects with stderr or exit code for failed commands", async () => {
  await assert.rejects(
    () => runProcess(process.execPath, ["-e", "process.stderr.write('bad'); process.exit(2)"]),
    /bad/,
  );
  await assert.rejects(
    () => runProcess(process.execPath, ["-e", "process.exit(3)"]),
    /exited with 3/,
  );
});

test("runProcess rejects with the configured timeout message", async () => {
  await assert.rejects(
    () =>
      runProcess(process.execPath, ["-e", "setTimeout(() => {}, 1000)"], {
        timeoutMs: 50,
        timeoutMessage: "custom timeout",
      }),
    /custom timeout/,
  );
});

test("runProcess rejects with the configured abort message", async () => {
  const controller = new AbortController();
  const promise = runProcess(process.execPath, ["-e", "setTimeout(() => {}, 1000)"], {
    signal: controller.signal,
    abortMessage: "custom abort",
  });

  controller.abort();

  await assert.rejects(() => promise, /custom abort/);
});

test("runProcess supports disabling the timeout", async () => {
  const output = await runProcess(process.execPath, ["-e", "setTimeout(() => process.stdout.write('done'), 30)"], {
    timeoutMs: 0,
  });

  assert.equal(output, "done");
});

test("runProcess keeps only the configured stderr tail", async () => {
  await assert.rejects(
    () => runProcess(process.execPath, ["-e", "process.stderr.write('1234567890TAIL'); process.exit(2)"], {
      stderrTailBytes: 8,
    }),
    (error) => {
      assert.equal(error.message, "7890TAIL");
      return true;
    },
  );
});

test("runProcess can use stdout as the error message when stderr is empty", async () => {
  await assert.rejects(
    () => runProcess(process.execPath, ["-e", "process.stdout.write('GPU is unavailable'); process.exit(2)"], {
      includeStdoutOnError: true,
    }),
    /GPU is unavailable/,
  );
});

test("terminateChildProcess uses taskkill for a Windows process tree", async () => {
  const calls = [];
  const fakeTaskkill = {
    once(event, callback) {
      if (event === "close") callback(0);
      return this;
    },
  };
  const child = { pid: 4321, kill: () => { throw new Error("parent-only kill should not be used"); } };

  await terminateChildProcess(child, {
    killTree: true,
    platform: "win32",
    spawnImpl: (command, args, options) => {
      calls.push({ command, args, options });
      return fakeTaskkill;
    },
  });

  assert.deepEqual(calls[0].command, "taskkill.exe");
  assert.deepEqual(calls[0].args, ["/PID", "4321", "/T", "/F"]);
  assert.equal(calls[0].options.windowsHide, true);
});

test("runProcess 登记在跑的子进程，退出时可以一起收掉（不留孤儿 ffmpeg/lada）", async () => {
  const before = activeChildProcessCount();
  const controller = new AbortController();
  const promise = runProcess(process.execPath, ["-e", "setTimeout(() => {}, 5000)"], {
    signal: controller.signal,
    timeoutMs: 0,
    abortMessage: "收尾",
  });
  assert.equal(activeChildProcessCount(), before + 1);

  // 同步收尾走 SIGTERM：dev server 被强杀时只剩这一条路。
  killActiveChildProcessesSync();
  await assert.rejects(() => promise);
  assert.equal(activeChildProcessCount(), 0);

  const longRun = runProcess(process.execPath, ["-e", "setTimeout(() => {}, 5000)"], { timeoutMs: 0 });
  await terminateActiveChildProcesses({ killTree: false });
  await assert.rejects(() => longRun);
  assert.equal(activeChildProcessCount(), 0);
});

test("detectTools reports each tool independently", async () => {
  const calls = [];
  const result = await detectTools(async (command, args, options) => {
    calls.push({ command, args, options });
    if (command === "ffprobe") throw new Error("missing");
    return "";
  });

  assert.deepEqual(result, { ffmpeg: true, ffprobe: false });
  assert.deepEqual(
    calls.map((call) => [call.command, call.args, call.options]),
    [
      ["ffmpeg", ["-version"], { timeoutMs: 5000 }],
      ["ffprobe", ["-version"], { timeoutMs: 5000 }],
    ],
  );
});
