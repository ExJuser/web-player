import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, rm, truncate, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { scanMediaRoot } from "../server/mediaRoots.mjs";

// 目录级计数回归：每条目录记录的 scannedFiles/filteredSmallVideos 只能含**本目录**。
// 原实现在 for 循环内递归子目录，父目录的 delta 把整棵子树的计数也算了进去，
// 缓存复用时又层层相加，首页「已过滤 N」因此虚高数倍（实测 18,636 vs 真实 4,720）。
async function touchRecursively(directory, seconds) {
  const stamp = new Date(Date.now() + seconds * 1000);
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const entryPath = path.join(directory, entry.name);
    if (entry.isDirectory()) await touchRecursively(entryPath, seconds);
    else await utimes(entryPath, stamp, stamp);
  }
}

function createCache(directories) {
  return new Map(directories.map((directory) => [directory.relativeDirectory, directory]));
}

function recordsByDirectory(directories) {
  return new Map(directories.map((directory) => [directory.relativeDirectory, directory]));
}

test("每一条目录记录只统计本目录的文件，不含子目录", async () => {
  const rootPath = await mkdtemp(path.join(os.tmpdir(), "web-player-scan-counts-"));
  const root = { id: "root", label: "Root", path: rootPath, source: "local" };
  try {
    await mkdir(path.join(rootPath, "a", "b"), { recursive: true });
    await writeFile(path.join(rootPath, "root.srt"), "root subtitle", "utf8");
    for (const name of ["one.srt", "two.srt", "three.srt"]) {
      await writeFile(path.join(rootPath, "a", "b", name), `${name} body`, "utf8");
    }

    let directories = [];
    const result = await scanMediaRoot(root, {
      onRootComplete(_result, records) {
        directories = records;
      },
    });

    const byDirectory = recordsByDirectory(directories);
    assert.equal(result.status.scannedFiles, 4, "根级总数必须覆盖整棵子树");
    assert.equal(byDirectory.get("").scannedFiles, 1, "根目录只含自己的 1 个字幕");
    assert.equal(byDirectory.get("a").scannedFiles, 0, "中间目录自己一个文件都没有");
    assert.equal(byDirectory.get("a/b").scannedFiles, 3, "叶子目录含自己的 3 个字幕");

    const directoryTotal = directories.reduce((sum, directory) => sum + directory.scannedFiles, 0);
    assert.equal(directoryTotal, result.status.scannedFiles, "逐目录相加必须等于根级总数");
  } finally {
    await rm(rootPath, { recursive: true, force: true });
  }
});

test("过滤计数同样只算本目录，逐目录相加等于根级 filteredSmallVideos", async () => {
  const rootPath = await mkdtemp(path.join(os.tmpdir(), "web-player-scan-filtered-"));
  const root = { id: "root", label: "Root", path: rootPath, source: "local" };
  try {
    await mkdir(path.join(rootPath, "extras", "deep"), { recursive: true });
    await writeFile(path.join(rootPath, "small.mp4"), "tiny", "utf8");
    await writeFile(path.join(rootPath, "theme_video.mp4"), "theme", "utf8");
    await writeFile(path.join(rootPath, "extras", "trailer.mp4"), "trailer", "utf8");
    await writeFile(path.join(rootPath, "extras", "deep", "deep.mp4"), "deep", "utf8");

    let directories = [];
    const result = await scanMediaRoot(root, {
      onRootComplete(_result, records) {
        directories = records;
      },
    });

    const byDirectory = recordsByDirectory(directories);
    assert.equal(result.filteredSmallVideos, 4, "4 个视频都小于阈值或被忽略名挡掉");
    assert.equal(byDirectory.get("").filteredSmallVideos, 2, "根目录只有自己的 2 个");
    assert.equal(byDirectory.get("extras").filteredSmallVideos, 1);
    assert.equal(byDirectory.get("extras/deep").filteredSmallVideos, 1);

    const filteredTotal = directories.reduce((sum, directory) => sum + directory.filteredSmallVideos, 0);
    assert.equal(filteredTotal, result.filteredSmallVideos, "逐目录相加不能重复计入子目录");
  } finally {
    await rm(rootPath, { recursive: true, force: true });
  }
});

test("中断的影片处理任务残留不会进库，也不递归进临时工作目录", async () => {
  const rootPath = await mkdtemp(path.join(os.tmpdir(), "web-player-scan-artifacts-"));
  const root = { id: "root", label: "Root", path: rootPath, source: "local" };
  try {
    const realVideo = path.join(rootPath, "Movie.mkv");
    await writeFile(realVideo, "source", "utf8");
    await truncate(realVideo, 51 * 1024 * 1024);
    // 服务重启后在源片目录留下的剪辑半成品：扩展名与正式影片一样，而且已经超过小文件阈值。
    const artifact = path.join(rootPath, ".Movie-edit-4321-1700000000000.tmp.mp4");
    await writeFile(artifact, "partial", "utf8");
    await truncate(artifact, 51 * 1024 * 1024);
    await writeFile(`${artifact}.ffconcat`, "ffconcat version 1.0\n", "utf8");
    // 马赛克修复的临时工作目录里有一份半成品 output.mp4。
    const ladaDirectory = path.join(rootPath, ".Movie-lada-4321-abcd");
    await mkdir(ladaDirectory, { recursive: true });
    const intermediate = path.join(ladaDirectory, "output.mp4");
    await writeFile(intermediate, "partial", "utf8");
    await truncate(intermediate, 51 * 1024 * 1024);

    let directories = [];
    const result = await scanMediaRoot(root, {
      onRootComplete(_result, records) {
        directories = records;
      },
    });

    assert.deepEqual(result.videos.map((video) => video.name), ["Movie.mkv"]);
    // 产物本身不算"被过滤的小视频"，它是任务残留，不该混进这个计数里。
    assert.equal(result.filteredSmallVideos, 0);
    assert.equal(directories.some((directory) => directory.relativeDirectory.includes("lada")), false);
    // 但也不能静默丢掉：残留要能在库外文件清理里查到并删掉。
    const listed = directories
      .flatMap((directory) => directory.outOfLibraryEntries ?? [])
      .map((entry) => entry.name);
    assert.equal(listed.includes(".Movie-edit-4321-1700000000000.tmp.mp4"), true);
    assert.equal(listed.includes(".Movie-edit-4321-1700000000000.tmp.mp4.ffconcat"), true);
    assert.equal(result.outOfLibrary.count, listed.length);
  } finally {
    await rm(rootPath, { recursive: true, force: true });
  }
});

test("连续两次扫描（第二次全部命中缓存）总数不膨胀", async () => {
  const rootPath = await mkdtemp(path.join(os.tmpdir(), "web-player-scan-repeat-"));
  const root = { id: "root", label: "Root", path: rootPath, source: "local" };
  try {
    await mkdir(path.join(rootPath, "season", "part"), { recursive: true });
    await writeFile(path.join(rootPath, "root.srt"), "root", "utf8");
    await writeFile(path.join(rootPath, "season", "one.srt"), "one", "utf8");
    await writeFile(path.join(rootPath, "season", "part", "two.srt"), "two", "utf8");
    await writeFile(path.join(rootPath, "season", "part", "theme_video.mp4"), "theme", "utf8");

    let firstDirectories = [];
    const first = await scanMediaRoot(root, {
      onRootComplete(_result, records) {
        firstDirectories = records;
      },
    });
    assert.equal(first.status.changedDirectories, 3);
    assert.equal(first.status.reusedDirectories, 0);
    assert.equal(first.status.scannedFiles, 4);
    assert.equal(first.filteredSmallVideos, 1);

    let cache = createCache(firstDirectories);
    for (let round = 0; round < 3; round += 1) {
      let reusedDirectories = [];
      const reused = await scanMediaRoot(root, {
        getDirectoryRecord(_rootId, relativeDirectory) {
          return cache.get(relativeDirectory);
        },
        onRootComplete(_result, records) {
          reusedDirectories = records;
        },
      });
      assert.equal(reused.status.reusedDirectories, 3, `第 ${round + 1} 次应全部命中缓存`);
      assert.equal(reused.status.changedDirectories, 0);
      assert.equal(reused.status.scannedFiles, 4, `第 ${round + 1} 次扫描总数不能膨胀`);
      assert.equal(reused.filteredSmallVideos, 1, `第 ${round + 1} 次过滤数不能膨胀`);
      const reusedTotal = reusedDirectories.reduce((sum, directory) => sum + directory.scannedFiles, 0);
      assert.equal(reusedTotal, 4);
      cache = createCache(reusedDirectories);
    }
  } finally {
    await rm(rootPath, { recursive: true, force: true });
  }
});

test("缓存命中时遇到陈旧版本记录会重新遍历，并报出旧记录的膨胀计数", async () => {
  const rootPath = await mkdtemp(path.join(os.tmpdir(), "web-player-scan-stale-"));
  const root = { id: "root", label: "Root", path: rootPath, source: "local" };
  try {
    await mkdir(path.join(rootPath, "season"), { recursive: true });
    await writeFile(path.join(rootPath, "season", "one.srt"), "one", "utf8");
    await writeFile(path.join(rootPath, "season", "two.srt"), "two", "utf8");

    let directories = [];
    await scanMediaRoot(root, {
      onRootComplete(_result, records) {
        directories = records;
      },
    });
    const records = recordsByDirectory(directories);
    const currentVersion = records.get("").cacheVersion;
    assert.equal(typeof currentVersion, "number");

    // 伪造一次旧版缓存：父目录存着整棵子树的计数。
    const staleCache = new Map([
      ["", { ...records.get(""), cacheVersion: currentVersion - 1, scannedFiles: 2, filteredSmallVideos: 1 }],
      ["season", { ...records.get("season"), cacheVersion: currentVersion - 1, scannedFiles: 2, filteredSmallVideos: 1 }],
    ]);
    const reusedVersions = [];
    const result = await scanMediaRoot(root, {
      getDirectoryRecord(_rootId, relativeDirectory) {
        return staleCache.get(relativeDirectory);
      },
      onDirectoryScanned({ reused, record, previous }) {
        reusedVersions.push({ reused, relativeDirectory: record.relativeDirectory, previous });
      },
    });

    assert.equal(result.status.reusedDirectories, 0, "陈旧版本号必须作废整条记录");
    assert.equal(result.status.changedDirectories, 2);
    assert.equal(result.status.scannedFiles, 2);
    assert.equal(result.filteredSmallVideos, 0, "两个字幕文件都不该算进过滤计数");
    const rootEntry = reusedVersions.find((item) => item.relativeDirectory === "");
    assert.equal(rootEntry.reused, false);
    assert.equal(rootEntry.previous?.scannedFiles, 2, "旧记录要被带出来，方便校准进度");
  } finally {
    await rm(rootPath, { recursive: true, force: true });
  }
});

test("内容变化会作废缓存，只有变化的目录重新计数", async () => {
  const rootPath = await mkdtemp(path.join(os.tmpdir(), "web-player-scan-changed-"));
  const root = { id: "root", label: "Root", path: rootPath, source: "local" };
  try {
    await mkdir(path.join(rootPath, "season"), { recursive: true });
    await writeFile(path.join(rootPath, "root.srt"), "root", "utf8");
    await writeFile(path.join(rootPath, "season", "one.srt"), "one", "utf8");

    let firstDirectories = [];
    await scanMediaRoot(root, {
      onRootComplete(_result, records) {
        firstDirectories = records;
      },
    });
    const cache = createCache(firstDirectories);

    await touchRecursively(rootPath, 5);
    const second = await scanMediaRoot(root, {
      getDirectoryRecord(_rootId, relativeDirectory) {
        return cache.get(relativeDirectory);
      },
    });
    assert.equal(second.status.changedDirectories, 2, "mtime 变了两个目录都要重扫");
    assert.equal(second.status.scannedFiles, 2);
    assert.equal(second.status.reusedDirectories, 0);
  } finally {
    await rm(rootPath, { recursive: true, force: true });
  }
});
