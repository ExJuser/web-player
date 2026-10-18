import assert from "node:assert/strict";
import { mkdtemp, mkdir, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { backupVideoSidecars, createMetadataBackupDir } from "../server/metadataScrapeBackup.mjs";

test("backs up same-name NFO and folder-level artwork before a rescrape", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "web-player-metadata-backup-"));
  try {
    const library = path.join(root, "library");
    const backupRoot = path.join(root, "backups");
    await mkdir(path.join(library, "演员", "ABC-123"), { recursive: true });
    const videoDir = path.join(library, "演员", "ABC-123");
    await writeFile(path.join(videoDir, "ABC-123.mp4"), "video");
    await writeFile(path.join(videoDir, "ABC-123.nfo"), "<movie/>");
    await writeFile(path.join(videoDir, "ABC-123-poster.jpg"), "poster");
    await writeFile(path.join(videoDir, "poster.jpg"), "folder-poster");
    await writeFile(path.join(videoDir, "other.nfo"), "<other/>");
    await writeFile(path.join(videoDir, "ABC-123.mp4"), "video");

    const result = await backupVideoSidecars({
      rootPath: library,
      relativePath: "演员/ABC-123/ABC-123.mp4",
      rootId: "root-1",
      backupRoot,
    });

    assert.equal(result.files.sort().join(","), "ABC-123-poster.jpg,ABC-123.nfo,poster.jpg");
    assert.equal(
      result.backupDir,
      createMetadataBackupDir({ backupRoot, rootId: "root-1", relativePath: "演员/ABC-123/ABC-123.mp4" }),
    );
    assert.deepEqual((await readdir(result.backupDir)).sort(), ["ABC-123-poster.jpg", "ABC-123.nfo", "poster.jpg"]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("keeps only the latest backup for the same video", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "web-player-metadata-backup-latest-"));
  try {
    const library = path.join(root, "library");
    const backupRoot = path.join(root, "backups");
    await mkdir(path.join(library, "ABC-123"), { recursive: true });
    const videoDir = path.join(library, "ABC-123");
    await writeFile(path.join(videoDir, "ABC-123.mp4"), "video");
    await writeFile(path.join(videoDir, "ABC-123.nfo"), "first");

    const first = await backupVideoSidecars({ rootPath: library, relativePath: "ABC-123/ABC-123.mp4", rootId: "r", backupRoot });
    await writeFile(path.join(videoDir, "ABC-123.nfo"), "second");
    const second = await backupVideoSidecars({ rootPath: library, relativePath: "ABC-123/ABC-123.mp4", rootId: "r", backupRoot });

    assert.equal(first.backupDir, second.backupDir);
    assert.deepEqual(await readdir(second.backupDir), ["ABC-123.nfo"]);
    assert.equal((await readdir(second.backupDir)).length, 1);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("rejects paths that escape the media root", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "web-player-metadata-backup-escape-"));
  try {
    await assert.rejects(
      () => backupVideoSidecars({
        rootPath: path.join(root, "library"),
        relativePath: "../outside.mp4",
        rootId: "r",
        backupRoot: path.join(root, "backups"),
      }),
      /无效的影片路径/u,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
