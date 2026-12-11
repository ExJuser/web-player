import assert from "node:assert/strict";
import { access, mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { collectVideoSidecarDirectoryNames, collectVideoSidecarFileNames } from "../src/videoSidecarCore.mjs";
import { deleteConfiguredVideo, deleteVideoWithSidecars } from "../server/videoDeletion.mjs";

async function pathExists(targetPath) {
  try {
    await access(targetPath);
    return true;
  } catch {
    return false;
  }
}

async function withLibrary(run) {
  const root = await mkdtemp(path.join(os.tmpdir(), "web-player-video-delete-"));
  const library = path.join(root, "library");
  await mkdir(library, { recursive: true });
  const config = { media: { roots: [{ id: "library", label: "Library", path: library, source: "local" }] } };
  try {
    await run({ root, library, config });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

test("collectVideoSidecarFileNames picks NFO, dedicated artwork and same-stem subtitles", () => {
  const fileNames = [
    "ABC-123.mp4",
    "ABC-123.nfo",
    "ABC-123-poster.jpg",
    "ABC-123-fanart.webp",
    "ABC-123-thumb.png",
    "ABC-123.srt",
    "ABC-123.chs.ass",
    "ABC-123-translated.vtt",
    "poster.jpg",
    "fanart.jpg",
    "thumb.jpg",
    "folder.jpg",
    "other.nfo",
    "notes.txt",
  ];

  const names = collectVideoSidecarFileNames("ABC-123.mp4", fileNames).sort();

  assert.deepEqual(names, [
    "ABC-123-fanart.webp",
    "ABC-123-poster.jpg",
    "ABC-123-thumb.png",
    "ABC-123-translated.vtt",
    "ABC-123.chs.ass",
    "ABC-123.nfo",
    "ABC-123.srt",
    "fanart.jpg",
    "folder.jpg",
    "poster.jpg",
    "thumb.jpg",
  ].sort());
});

test("collectVideoSidecarFileNames keeps folder artwork when the directory holds another video", () => {
  const fileNames = [
    "ABC-123.mp4",
    "ABC-123.nfo",
    "ABC-123-poster.jpg",
    "ABC-123.srt",
    "ABC-456.mp4",
    "ABC-456-poster.jpg",
    "ABC-456.srt",
    "poster.jpg",
    "fanart.jpg",
  ];

  const names = collectVideoSidecarFileNames("ABC-123.mp4", fileNames).sort();

  assert.deepEqual(names, ["ABC-123-poster.jpg", "ABC-123.nfo", "ABC-123.srt"].sort());
  assert.equal(names.includes("poster.jpg"), false);
  assert.equal(names.includes("ABC-456-poster.jpg"), false);
});

test("collectVideoSidecarFileNames ignores unrelated subtitles with a different stem", () => {
  const names = collectVideoSidecarFileNames("ABC-123.mp4", ["ABC-123.mp4", "ABC-1234.srt", "ABC-123.srt"]);
  assert.deepEqual(names, ["ABC-123.srt"]);
});

test("collectVideoSidecarDirectoryNames claims extrafanart only when the directory holds this video alone", () => {
  assert.deepEqual(
    collectVideoSidecarDirectoryNames("ABC-123.mp4", ["extrafanart", "behind-the-scenes"], ["ABC-123.mp4", "ABC-123.nfo"]),
    ["extrafanart"],
  );
  assert.deepEqual(collectVideoSidecarDirectoryNames("ABC-123.mp4", ["Extrafanart"], ["ABC-123.mp4"]), ["Extrafanart"]);
  // 同目录还有另一部影片（含同番号多碟）时剧照是共用的，不能跟着这一部删。
  assert.deepEqual(
    collectVideoSidecarDirectoryNames("ABC-123-CD1.mp4", ["extrafanart"], ["ABC-123-CD1.mp4", "ABC-123-CD2.mp4"]),
    [],
  );
  assert.deepEqual(collectVideoSidecarDirectoryNames("ABC-123.mp4", [], ["ABC-123.mp4"]), []);
});

test("deleteVideoWithSidecars removes the video, its sidecars and the emptied directory", async () => {
  await withLibrary(async ({ library }) => {
    const directory = path.join(library, "演员", "ABC-123");
    await mkdir(directory, { recursive: true });
    await writeFile(path.join(directory, "ABC-123.mp4"), "video");
    await writeFile(path.join(directory, "ABC-123.nfo"), "<movie/>");
    await writeFile(path.join(directory, "ABC-123-poster.jpg"), "poster");
    await writeFile(path.join(directory, "ABC-123.srt"), "subtitle");

    const result = await deleteVideoWithSidecars({
      rootPath: library,
      videoPath: path.join(directory, "ABC-123.mp4"),
    });

    assert.equal(result.deleted, true);
    assert.equal(result.directoryRemoved, true);
    assert.deepEqual(result.deletedSidecars.sort(), ["ABC-123-poster.jpg", "ABC-123.nfo", "ABC-123.srt"]);
    assert.deepEqual(result.failedSidecars, []);
    assert.equal(await pathExists(directory), false);
  });
});

test("deleteVideoWithSidecars retains a directory that still holds other files", async () => {
  await withLibrary(async ({ library }) => {
    const directory = path.join(library, "ABC-123");
    await mkdir(directory);
    await writeFile(path.join(directory, "ABC-123.mp4"), "video");
    await writeFile(path.join(directory, "ABC-123.nfo"), "<movie/>");
    await writeFile(path.join(directory, "notes.txt"), "keep");

    const result = await deleteVideoWithSidecars({
      rootPath: library,
      videoPath: path.join(directory, "ABC-123.mp4"),
    });

    assert.equal(result.deleted, true);
    assert.equal(result.directoryRemoved, false);
    assert.equal(result.directoryRetainedReason, "not-empty");
    assert.deepEqual(await readdir(directory), ["notes.txt"]);
  });
});

test("deleteVideoWithSidecars never removes the media root itself", async () => {
  await withLibrary(async ({ library }) => {
    await writeFile(path.join(library, "ABC-123.mp4"), "video");
    await writeFile(path.join(library, "ABC-123.nfo"), "<movie/>");

    const result = await deleteVideoWithSidecars({
      rootPath: library,
      videoPath: path.join(library, "ABC-123.mp4"),
    });

    assert.equal(result.directoryRemoved, false);
    assert.equal(result.directoryRetainedReason, "root-directory");
    assert.equal(await pathExists(library), true);
    assert.deepEqual(await readdir(library), []);
  });
});

test("deleteConfiguredVideo reports a missing file instead of throwing", async () => {
  await withLibrary(async ({ config }) => {
    const result = await deleteConfiguredVideo(config, "library", "ABC-404.mp4");
    assert.deepEqual(result, { deleted: false, missing: true });
  });
});

test("deleteConfiguredVideo rejects paths that escape the media root", async () => {
  await withLibrary(async ({ config }) => {
    await assert.rejects(
      () => deleteConfiguredVideo(config, "library", "../outside.mp4"),
      /Invalid relative path/u,
    );
  });
});

test("deleteConfiguredVideo deletes a video inside the library and its sidecars", async () => {
  await withLibrary(async ({ library, config }) => {
    const directory = path.join(library, "ABC-123");
    await mkdir(directory);
    await writeFile(path.join(directory, "ABC-123.mp4"), "video");
    await writeFile(path.join(directory, "ABC-123.nfo"), "<movie/>");

    const result = await deleteConfiguredVideo(config, "library", "ABC-123/ABC-123.mp4");

    assert.equal(result.deleted, true);
    assert.equal(result.directoryRemoved, true);
    assert.equal(await pathExists(path.join(directory, "ABC-123.nfo")), false);
    assert.equal(await pathExists(directory), false);
  });
});

test("deleteVideoWithSidecars removes the extrafanart directory and then the emptied video directory", async () => {
  await withLibrary(async ({ library }) => {
    const directory = path.join(library, "演员", "ABC-123");
    const fanartDirectory = path.join(directory, "extrafanart");
    await mkdir(fanartDirectory, { recursive: true });
    await writeFile(path.join(directory, "ABC-123.mp4"), "video");
    await writeFile(path.join(directory, "poster.jpg"), "poster");
    await writeFile(path.join(fanartDirectory, "1.jpg"), "fanart");
    await writeFile(path.join(fanartDirectory, "2.jpg"), "fanart");

    const result = await deleteVideoWithSidecars({
      rootPath: library,
      videoPath: path.join(directory, "ABC-123.mp4"),
    });

    assert.deepEqual(result.deletedSidecarDirectories, ["extrafanart"]);
    assert.deepEqual(result.deletedSidecars.sort(), ["poster.jpg"]);
    assert.deepEqual(result.failedSidecars, []);
    assert.equal(result.directoryRemoved, true);
    assert.equal(await pathExists(directory), false);
  });
});

test("deleteVideoWithSidecars keeps a shared extrafanart directory while another video remains", async () => {
  await withLibrary(async ({ library }) => {
    const directory = path.join(library, "ABC-123");
    const fanartDirectory = path.join(directory, "extrafanart");
    await mkdir(fanartDirectory, { recursive: true });
    await writeFile(path.join(directory, "ABC-123-CD1.mp4"), "video");
    await writeFile(path.join(directory, "ABC-123-CD2.mp4"), "video");
    await writeFile(path.join(fanartDirectory, "1.jpg"), "fanart");

    const result = await deleteVideoWithSidecars({
      rootPath: library,
      videoPath: path.join(directory, "ABC-123-CD1.mp4"),
    });

    assert.deepEqual(result.deletedSidecarDirectories, []);
    assert.equal(result.directoryRemoved, false);
    assert.equal(result.directoryRetainedReason, "not-empty");
    assert.equal(await pathExists(path.join(fanartDirectory, "1.jpg")), true);
    assert.equal(await pathExists(path.join(directory, "ABC-123-CD2.mp4")), true);
  });
});

test("deleteVideoWithSidecars retries transient EBUSY before deleting sidecars", async () => {
  const { EventEmitter } = await import("node:events");
  const { pipeMediaFileStream, releaseMediaFileStreams } = await import("../server/httpResponses.mjs");
  await withLibrary(async ({ library }) => {
    const directory = path.join(library, "ABF-266");
    const videoPath = path.join(directory, "ABF-266-CD3-C-UC.mp4");
    await mkdir(directory, { recursive: true });
    await writeFile(videoPath, "video");
    await writeFile(path.join(directory, "ABF-266-CD3-C-UC.nfo"), "nfo");

    // 验证 releaseMediaFileStreams 只销毁目标路径上的活跃流，不影响无关文件。
    const targetStream = Object.assign(new EventEmitter(), {
      destroyed: false,
      pipe() {},
      destroy() {
        this.destroyed = true;
        this.emit("close");
      },
    });
    const targetRes = Object.assign(new EventEmitter(), {
      destroyed: false,
      destroy() {
        this.destroyed = true;
      },
    });
    const otherStream = Object.assign(new EventEmitter(), {
      destroyed: false,
      pipe() {},
      destroy() {
        this.destroyed = true;
        this.emit("close");
      },
    });
    const otherRes = Object.assign(new EventEmitter(), {
      destroyed: false,
      destroy() {
        this.destroyed = true;
      },
    });
    pipeMediaFileStream(targetStream, targetRes, videoPath);
    pipeMediaFileStream(otherStream, otherRes, path.join(directory, "other.mp4"));

    const released = releaseMediaFileStreams(videoPath);
    assert.equal(released, 1);
    assert.equal(targetStream.destroyed, true);
    assert.equal(targetRes.destroyed, true);
    assert.equal(otherStream.destroyed, false);
    releaseMediaFileStreams(path.join(directory, "other.mp4"));

    // 模拟 Windows 句柄释放延迟：前两次 rm 报 EBUSY，第三次成功。
    let attempts = 0;
    const { readdir, realpath, rm, rmdir } = await import("node:fs/promises");
    const result = await deleteVideoWithSidecars({
      rootPath: library,
      videoPath,
      retryDelaysMs: [0, 0, 0],
      fileSystem: {
        readdir,
        realpath,
        rmdir,
        rm: async (target, options) => {
          if (target === videoPath && attempts < 2) {
            attempts += 1;
            const err = new Error(`EBUSY: resource busy or locked, unlink '${target}'`);
            err.code = "EBUSY";
            throw err;
          }
          return rm(target, options);
        },
      },
    });

    assert.equal(attempts, 2);
    assert.equal(result.deleted, true);
    assert.equal(result.directoryRemoved, true);
    assert.equal(await pathExists(directory), false);
  });
});
