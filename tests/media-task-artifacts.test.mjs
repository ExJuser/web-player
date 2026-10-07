import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, rm, stat, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  createLadaTemporaryDirectoryPrefix,
  createMontageTemporaryPath,
  describeMediaTaskArtifactSweep,
  isMediaTaskArtifactDirectoryName,
  isMediaTaskArtifactName,
  parseMediaTaskArtifactName,
  sweepMediaTaskArtifacts,
} from "../server/mediaTaskArtifacts.mjs";

async function createTempDirectory(prefix) {
  return mkdtemp(path.join(os.tmpdir(), prefix));
}

test("产物命名与识别一一对应，正式影片与最终产物不会被误判", () => {
  const sourcePath = path.join("D:\\Media", "Movie.mkv");

  const montagePath = createMontageTemporaryPath(sourcePath, { extension: ".mp4", pid: 4321, timestamp: 1700000000000 });
  assert.equal(path.basename(montagePath), ".Movie-edit-4321-1700000000000.tmp.mp4");
  assert.deepEqual(parseMediaTaskArtifactName(path.basename(montagePath)), {
    type: "montage",
    stem: "Movie",
    pid: 4321,
    timestamp: 1700000000000,
  });
  // 无损转封装会再挂一个 `.ffconcat` 脚本，同样要认出来。
  assert.equal(isMediaTaskArtifactName(`${path.basename(montagePath)}.ffconcat`), true);

  const ladaPrefix = createLadaTemporaryDirectoryPrefix(sourcePath, { pid: 999 });
  assert.equal(path.basename(ladaPrefix), ".Movie-lada-999-");
  assert.deepEqual(parseMediaTaskArtifactName(".Movie-lada-999-a1b2c3"), { type: "lada", stem: "Movie", pid: 999, timestamp: null });
  assert.equal(isMediaTaskArtifactDirectoryName(".Movie-lada-999-a1b2c3"), true);
  assert.equal(isMediaTaskArtifactDirectoryName("Movie"), false);
  // 没有 pid 的旧目录也要认出来（清扫时靠时间兜底判断）。
  assert.deepEqual(parseMediaTaskArtifactName(".Movie-lada-a1b2c3"), { type: "lada", stem: "Movie", pid: null, timestamp: null });

  assert.equal(isMediaTaskArtifactName("Movie.mkv"), false);
  assert.equal(isMediaTaskArtifactName("Movie-edit.mkv"), false);
  assert.equal(isMediaTaskArtifactName("Movie.restored.mp4"), false);
  assert.equal(isMediaTaskArtifactName("Movie-edit-4321.tmp.mp4"), false);
});

test("清扫只删自家片名的死进程产物，活进程与别的片名一律不动", async () => {
  const directory = await createTempDirectory("web-player-task-artifacts-");
  const sourcePath = path.join(directory, "Movie.mkv");
  const otherSourcePath = path.join(directory, "Other.mkv");
  await writeFile(sourcePath, "source");
  await writeFile(otherSourcePath, "source");

  const deadMontage = createMontageTemporaryPath(sourcePath, { extension: ".mp4", pid: 1111, timestamp: 1 });
  const liveMontage = createMontageTemporaryPath(sourcePath, { extension: ".mp4", pid: 2222, timestamp: 2 });
  const deadLadaDirectory = `${createLadaTemporaryDirectoryPrefix(sourcePath, { pid: 3333 })}abcd`;
  const liveLadaDirectory = `${createLadaTemporaryDirectoryPrefix(sourcePath, { pid: 4444 })}abcd`;
  const otherMontage = createMontageTemporaryPath(otherSourcePath, { extension: ".mp4", pid: 1111, timestamp: 3 });
  await writeFile(deadMontage, "partial");
  await writeFile(liveMontage, "partial");
  await writeFile(otherMontage, "partial");
  await mkdir(deadLadaDirectory);
  await writeFile(path.join(deadLadaDirectory, "output.mp4"), "partial");
  await mkdir(liveLadaDirectory);

  try {
    const result = await sweepMediaTaskArtifacts(sourcePath, { isProcessAliveImpl: (pid) => pid === 2222 || pid === 4444 });
    assert.deepEqual(result.removed.map((item) => path.basename(item)).sort(), [
      path.basename(deadMontage),
      path.basename(deadLadaDirectory),
    ].sort());
    assert.deepEqual(result.kept.map((item) => path.basename(item)).sort(), [
      path.basename(liveMontage),
      path.basename(liveLadaDirectory),
    ].sort());
    assert.deepEqual(result.failed, []);

    const remaining = (await readdir(directory)).sort();
    assert.deepEqual(remaining, [
      path.basename(liveLadaDirectory),
      path.basename(liveMontage),
      path.basename(otherMontage),
      "Movie.mkv",
      "Other.mkv",
    ].sort());
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("没有 pid 的旧产物只有放旧了才删，清理失败要报出来而不是吞掉", async () => {
  const directory = await createTempDirectory("web-player-task-artifacts-legacy-");
  const sourcePath = path.join(directory, "Movie.mkv");
  await writeFile(sourcePath, "source");
  const legacyDirectory = path.join(directory, ".Movie-lada-zzzzzz");
  await mkdir(legacyDirectory);

  try {
    // 刚建出来（时间戳等于 now）→ 不敢删。
    const fresh = await sweepMediaTaskArtifacts(sourcePath, { now: () => Date.now() });
    assert.deepEqual(fresh.removed, []);
    assert.deepEqual(fresh.kept, [legacyDirectory]);

    // 一小时前建的 → 判定为死任务留下的，删掉。
    const old = Date.now() - 60 * 60 * 1000;
    await utimes(legacyDirectory, new Date(old), new Date(old));
    const swept = await sweepMediaTaskArtifacts(sourcePath, { now: () => Date.now() });
    assert.deepEqual(swept.removed, [legacyDirectory]);
    assert.equal(await stat(legacyDirectory).then(() => true, () => false), false);

    // 删除抛错时进 failed，并把文件名写进给用户看的那句话。
    const lockedPath = createMontageTemporaryPath(sourcePath, { extension: ".mp4", pid: 7, timestamp: 8 });
    await writeFile(lockedPath, "partial");
    const failed = await sweepMediaTaskArtifacts(sourcePath, {
      isProcessAliveImpl: () => false,
      rmImpl: async () => { const error = new Error("EBUSY: resource busy"); throw error; },
    });
    assert.equal(failed.failed.length, 1);
    assert.match(describeMediaTaskArtifactSweep(failed), /EBUSY/);
    assert.match(describeMediaTaskArtifactSweep(failed), new RegExp(path.basename(lockedPath).replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("清扫结果文案分别说清清理数、失败数与仍被占用的数量", () => {
  assert.equal(describeMediaTaskArtifactSweep({ removed: [], failed: [], kept: [] }), "");
  assert.equal(describeMediaTaskArtifactSweep({ removed: ["a", "b"] }), "已清理 2 个残留临时产物");
  assert.equal(
    describeMediaTaskArtifactSweep({ removed: ["a"], kept: ["c"], failed: [{ path: "D:\\Media\\.M-edit-1-2.tmp.mp4", message: "EPERM" }] }),
    "已清理 1 个残留临时产物；1 个残留临时产物清理失败（.M-edit-1-2.tmp.mp4：EPERM）；1 个残留临时产物仍在被其他进程使用",
  );
});
