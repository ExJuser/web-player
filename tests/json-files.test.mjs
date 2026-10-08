import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { readJsonFile, writeJsonFile } from "../server/jsonFiles.mjs";

test("readJsonFile returns fallback for missing or invalid JSON files", async () => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "web-player-json-"));
  try {
    const fallback = { ok: false };
    assert.equal(await readJsonFile(path.join(tempDir, "missing.json"), fallback), fallback);

    const invalidPath = path.join(tempDir, "invalid.json");
    await writeFile(invalidPath, "{", "utf8");
    assert.equal(await readJsonFile(invalidPath, fallback), fallback);
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});

test("writeJsonFile creates parent directories and writes formatted JSON", async () => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "web-player-json-"));
  try {
    const filePath = path.join(tempDir, "nested", "value.json");
    await writeJsonFile(filePath, { name: "library", count: 2 });

    assert.deepEqual(await readJsonFile(filePath, null), { name: "library", count: 2 });
    assert.equal(await readFile(filePath, "utf8"), '{\n  "name": "library",\n  "count": 2\n}\n');
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});

// 审计文档 B-2：就地覆盖在断电/并发写时会留下半个 JSON，config/app.json 一旦损坏就是配置丢失。
test("writeJsonFile replaces the file atomically and leaves no temp files behind", async () => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "web-player-json-atomic-"));
  try {
    const filePath = path.join(tempDir, "app.json");
    await writeJsonFile(filePath, { version: 1 });
    await writeJsonFile(filePath, { version: 2 });

    assert.deepEqual(await readJsonFile(filePath, null), { version: 2 });
    assert.deepEqual((await readdir(tempDir)).filter((name) => name.endsWith(".tmp")), []);
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});

test("readJsonFile keeps a corrupt file aside instead of silently overwriting it later", async () => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "web-player-json-corrupt-"));
  try {
    const filePath = path.join(tempDir, "app.json");
    await writeFile(filePath, "{ half written", "utf8");

    assert.deepEqual(await readJsonFile(filePath, { roots: [] }), { roots: [] });
    const kept = (await readdir(tempDir)).filter((name) => name.startsWith("app.json.corrupt-"));
    assert.equal(kept.length, 1);
    assert.equal(await readFile(path.join(tempDir, kept[0]), "utf8"), "{ half written");
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});

test("readJsonFile surfaces real IO failures instead of pretending there is no data", async () => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "web-player-json-io-"));
  try {
    // 读目录会得到 EISDIR：这属于"读不到"，不能回落成默认值。
    const directoryPath = path.join(tempDir, "a-directory");
    await mkdir(directoryPath, { recursive: true });
    await assert.rejects(readJsonFile(directoryPath, null));
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});
