import { mkdir, mkdtemp, readFile, rm, realpath, stat, symlink, truncate, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import assert from "node:assert/strict";

import {
  createGlobalVideoId,
  findMatchingSubtitles,
  findTranslatedSubtitle,
  isVideoFileEligibleForLibrary,
  normalizeMediaRoots,
  removeMediaRoot,
  resolveMediaPath,
  resolveMediaPathInsideRealRoot,
  resolvePhotoPath,
  scanConfiguredPhotoAlbums,
  resolveVideoPath,
  scanConfiguredMediaRoots,
  updateMediaRootInfo,
  updateMediaRootLocalPath,
  upsertMediaRoot,
} from "../server/mediaRoots.mjs";

async function withTempConfig(fn) {
  const directory = await mkdtemp(path.join(tmpdir(), "web-player-media-root-"));
  const configPath = path.join(directory, "app.json");
  try {
    await fn({ directory, configPath });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

test("browser media root keeps browser path and exposes absolute localPath", async () => {
  await withTempConfig(async ({ directory, configPath }) => {
    const localPath = path.join(directory, "Anime");
    await writeFile(configPath, JSON.stringify({
      media: {
        roots: [
          { id: "anime", label: "Anime", path: "Anime", source: "browser" },
        ],
      },
    }));

    await import("node:fs/promises").then(({ mkdir }) => mkdir(localPath));
    const result = await updateMediaRootLocalPath(configPath, { id: "anime", localPath });
    const roots = normalizeMediaRoots(result.config);

    assert.equal(result.mediaRoot.id, "anime");
    assert.equal(result.mediaRoot.path, "Anime");
    assert.equal(result.mediaRoot.source, "browser");
    assert.equal(result.mediaRoot.localPath, path.resolve(localPath));
    assert.equal(roots[0].basename, "Anime");
  });
});

test("localPath must be an existing absolute directory", async () => {
  await withTempConfig(async ({ configPath }) => {
    await writeFile(configPath, JSON.stringify({
      media: {
        roots: [
          { id: "anime", label: "Anime", path: "Anime", source: "browser" },
        ],
      },
    }));

    await assert.rejects(
      updateMediaRootLocalPath(configPath, { id: "anime", localPath: "Anime" }),
      /absolute path/i,
    );

    await assert.rejects(
      updateMediaRootLocalPath(configPath, { id: "anime", localPath: path.join(tmpdir(), "missing-web-player-dir") }),
      /directory/i,
    );
  });
});

test("editing media root info keeps identity and browser path", async () => {
  await withTempConfig(async ({ directory, configPath }) => {
    const localPath = path.join(directory, "Anime");
    await mkdir(localPath);
    await writeFile(configPath, JSON.stringify({
      media: {
        roots: [
          { id: "anime", label: "Anime", path: "Anime", source: "browser", localPath, futureField: "keep" },
        ],
      },
    }));

    const result = await updateMediaRootInfo(configPath, {
      id: "anime",
      label: "我的番剧",
      serverPath: localPath,
    });
    const config = JSON.parse(await import("node:fs/promises").then(({ readFile }) => readFile(configPath, "utf8")));

    assert.equal(result.mediaRoot.id, "anime");
    assert.equal(result.mediaRoot.path, "Anime");
    assert.equal(result.mediaRoot.localPath, path.resolve(localPath));
    assert.deepEqual(result.changes, { labelChanged: true, serverPathChanged: false, rescanRequired: false });
    assert.equal(config.media.roots[0].futureField, "keep");
  });
});

test("editing a browser media root can clear localPath without changing browser path", async () => {
  await withTempConfig(async ({ configPath }) => {
    await writeFile(configPath, JSON.stringify({
      media: {
        roots: [
          { id: "browser", label: "Browser", path: "Browser", source: "browser", localPath: "D:\\Media\\Browser" },
        ],
      },
    }));

    const result = await updateMediaRootInfo(configPath, { id: "browser", label: "Browser", serverPath: "" });

    assert.equal(result.mediaRoot.path, "Browser");
    assert.equal(result.mediaRoot.localPath, undefined);
    assert.deepEqual(result.changes, { labelChanged: false, serverPathChanged: true, rescanRequired: true });
  });
});

test("editing a local media root updates path and rejects duplicate effective paths", async () => {
  await withTempConfig(async ({ directory, configPath }) => {
    const firstPath = path.join(directory, "First");
    const secondPath = path.join(directory, "Second");
    const thirdPath = path.join(directory, "Third");
    await mkdir(firstPath);
    await mkdir(secondPath);
    await mkdir(thirdPath);
    await writeFile(configPath, JSON.stringify({
      media: {
        roots: [
          { id: "first", label: "First", path: firstPath },
          { id: "second", label: "Second", path: secondPath },
        ],
      },
    }));

    const result = await updateMediaRootInfo(configPath, { id: "second", label: "Second renamed", serverPath: thirdPath });
    assert.equal(result.mediaRoot.path, path.resolve(thirdPath));
    assert.equal(result.changes.serverPathChanged, true);

    await assert.rejects(
      updateMediaRootInfo(configPath, { id: "second", label: "Second renamed", serverPath: firstPath }),
      /媒体库路径已被/,
    );
  });
});

test("removing a media root only drops it from the config and keeps the others", async () => {
  await withTempConfig(async ({ directory, configPath }) => {
    const firstPath = path.join(directory, "First");
    const secondPath = path.join(directory, "Second");
    await mkdir(firstPath);
    await mkdir(secondPath);
    await writeFile(configPath, JSON.stringify({
      media: {
        roots: [
          { id: "first", label: "First", path: firstPath },
          { id: "second", label: "Second", path: secondPath },
        ],
      },
    }));

    const result = await removeMediaRoot(configPath, { id: "first" });
    assert.equal(result.mediaRoot.id, "first");
    assert.deepEqual(normalizeMediaRoots(result.config).map((root) => root.id), ["second"]);
    // 配置确实落盘了，而且磁盘上的目录原样保留（只改配置，不动文件）。
    const persisted = JSON.parse(await readFile(configPath, "utf8"));
    assert.deepEqual(persisted.media.roots.map((root) => root.id), ["second"]);
    assert.ok((await stat(firstPath)).isDirectory());

    await assert.rejects(removeMediaRoot(configPath, { id: "first" }), /Unknown media root/);
    await assert.rejects(removeMediaRoot(configPath, {}), /Media library id is required/);
  });
});

test("同名浏览器目录在用户确认后可以各占一条媒体库", async () => {
  await withTempConfig(async ({ configPath }) => {
    await writeFile(configPath, JSON.stringify({
      media: {
        roots: [
          { id: "media-f", label: "JAV", path: "学习资料", source: "browser", localPath: "F:\\学习资料" },
        ],
      },
    }));

    const created = await upsertMediaRoot(configPath, {
      label: "JAV-G",
      path: "学习资料",
      source: "browser",
      allowDuplicatePath: true,
    });
    const roots = normalizeMediaRoots(JSON.parse(await readFile(configPath, "utf8")));

    assert.equal(roots.length, 2);
    assert.notEqual(created.id, "media-f");
    // 原有那条不能被改名、也不能丢 localPath：同名新增不许动别的库。
    assert.deepEqual(
      roots.map((root) => [root.id, root.label, root.localPath]),
      [
        ["media-f", "JAV", path.resolve("F:\\学习资料")],
        [created.id, "JAV-G", undefined],
      ],
    );
    assert.deepEqual(roots.map((root) => root.basename), ["学习资料", "学习资料"]);
  });
});

test("没有用户确认时同一个浏览器目录名仍然只保留一条媒体库", async () => {
  await withTempConfig(async ({ configPath }) => {
    await writeFile(configPath, JSON.stringify({
      media: {
        roots: [
          { id: "media-f", label: "JAV", path: "学习资料", source: "browser", localPath: "F:\\学习资料" },
        ],
      },
    }));

    const updated = await upsertMediaRoot(configPath, {
      label: "改个名",
      path: "学习资料",
      source: "browser",
    });
    const roots = normalizeMediaRoots(JSON.parse(await readFile(configPath, "utf8")));

    assert.equal(updated.id, "media-f");
    assert.equal(roots.length, 1);
    assert.equal(roots[0].label, "改个名");
    assert.equal(roots[0].localPath, path.resolve("F:\\学习资料"));
  });
});

test("local 源不吃同名新增开关（服务端路径撞车会变成同一批影片进两个库）", async () => {
  await withTempConfig(async ({ directory, configPath }) => {
    const firstPath = path.join(directory, "Media");
    await mkdir(firstPath);
    await writeFile(configPath, JSON.stringify({
      media: { roots: [{ id: "local-media", label: "本机", path: firstPath }] },
    }));

    const updated = await upsertMediaRoot(configPath, {
      label: "又来一个",
      path: firstPath,
      source: "local",
      allowDuplicatePath: true,
    });
    const roots = normalizeMediaRoots(JSON.parse(await readFile(configPath, "utf8")));

    assert.equal(updated.id, "local-media");
    assert.equal(roots.length, 1);
  });
});

test("browser media root resolves videos through localPath without escaping root", async () => {  await withTempConfig(async ({ directory }) => {
    const localPath = path.join(directory, "Anime");
    const config = {
      media: {
        roots: [
          { id: "anime", label: "Anime", path: "Anime", source: "browser", localPath },
        ],
      },
    };

    assert.equal(
      resolveVideoPath(config, "anime", "Show/E01.mkv"),
      path.resolve(localPath, "Show/E01.mkv"),
    );

    assert.throws(() => resolveVideoPath(config, "anime", "../E01.mkv"), /Invalid relative path/);
  });
});

test("global video id includes media root id", () => {
  const first = createGlobalVideoId("anime", "Show/E01.mkv", 100, 123);
  const second = createGlobalVideoId("movies", "Show/E01.mkv", 100, 123);

  assert.notEqual(first, second);
  assert.match(first, /^anime\|Show\/E01\.mkv\|100\|123$/);
});

test("browser media root without localPath is reported as needsAccess", async () => {
  const result = await scanConfiguredMediaRoots({
    media: {
      roots: [
        { id: "anime", label: "Anime", path: "Anime", source: "browser" },
      ],
    },
  });

  assert.equal(result.videos.length, 0);
  assert.equal(result.metadata.mediaRoots[0].status, "needsAccess");
});

test("library keeps browser-unfriendly containers visible instead of hiding them", async () => {
  const large = 51 * 1024 * 1024;
  for (const name of ["Movie.flv", "Movie.avi", "Movie.wmv", "Movie.FLV"]) {
    assert.equal(isVideoFileEligibleForLibrary(name, large), true, `${name} 应当入库`);
  }
  // 白名单之外的格式不能被顺带放进来；小文件过滤规则也不受影响。
  assert.equal(isVideoFileEligibleForLibrary("Movie.rmvb", large), false);
  assert.equal(isVideoFileEligibleForLibrary("Movie.flv", 1024), false);

  await withTempConfig(async ({ directory }) => {
    const showPath = path.join(directory, "Show");
    await mkdir(showPath, { recursive: true });
    const flvPath = path.join(showPath, "Episode 01.flv");
    await writeFile(flvPath, "");
    await truncate(flvPath, 51 * 1024 * 1024);

    const result = await scanConfiguredMediaRoots({
      media: {
        roots: [
          { id: "anime", label: "Anime", path: directory },
        ],
      },
    });

    assert.deepEqual(result.videos.map((video) => video.relativePath), ["Show/Episode 01.flv"]);
    assert.equal(result.metadata.videoCount, 1);
  });
});

test("global media scan filters small videos and ignored video basenames", async () => {
  await withTempConfig(async ({ directory }) => {
    const showPath = path.join(directory, "Show");
    await mkdir(showPath, { recursive: true });

    const keepPath = path.join(showPath, "E01.mkv");
    const smallPath = path.join(showPath, "Tiny.mkv");
    const themePath = path.join(showPath, "theme_video.mp4");
    const trailerPath = path.join(showPath, "Trailer.mkv");
    await writeFile(keepPath, "");
    await writeFile(smallPath, "small");
    await writeFile(themePath, "");
    await writeFile(trailerPath, "");
    await writeFile(path.join(showPath, "E01.srt"), "subtitle");
    await truncate(keepPath, 51 * 1024 * 1024);
    await truncate(themePath, 51 * 1024 * 1024);
    await truncate(trailerPath, 51 * 1024 * 1024);

    const result = await scanConfiguredMediaRoots({
      media: {
        roots: [
          { id: "anime", label: "Anime", path: directory },
        ],
      },
    });

    assert.deepEqual(result.videos.map((video) => video.relativePath), ["Show/E01.mkv"]);
    assert.deepEqual(result.subtitles.map((subtitle) => subtitle.relativePath), ["Show/E01.srt"]);
    assert.equal(result.filteredSmallVideos, 3);
    assert.equal(result.scannedFiles, 5);
    assert.equal(result.metadata.videoCount, 1);
  });
});

test("media path resolver supports subtitles but rejects escaping root", async () => {
  await withTempConfig(async ({ directory }) => {
    const config = {
      media: {
        roots: [
          { id: "anime", label: "Anime", path: directory },
        ],
      },
    };

    assert.equal(
      resolveMediaPath(config, "anime", "Show/E01.srt"),
      path.resolve(directory, "Show/E01.srt"),
    );

    assert.throws(() => resolveMediaPath(config, "anime", "../E01.srt"), /Invalid relative path/);
  });
});

test("finds a translated subtitle beside the current video without rescanning", async () => {
  await withTempConfig(async ({ directory }) => {
    const showDirectory = path.join(directory, "Show");
    await mkdir(showDirectory, { recursive: true });
    await writeFile(path.join(showDirectory, "E01.mkv"), "video");
    await writeFile(path.join(showDirectory, "E01-translated.srt"), "subtitle");
    const config = { media: { roots: [{ id: "anime", label: "Anime", path: directory }] } };

    const subtitle = await findTranslatedSubtitle(config, "anime", "Show/E01.mkv");

    assert.equal(subtitle?.relativePath, "Show/E01-translated.srt");
    assert.equal(subtitle?.url, "/api/media/anime/Show/E01-translated.srt");
    assert.equal(subtitle?.format, "srt");
  });
});

test("finds an ASS translated subtitle and prefers the native-playable format", async () => {
  await withTempConfig(async ({ directory }) => {
    const showDirectory = path.join(directory, "Show");
    await mkdir(showDirectory, { recursive: true });
    await writeFile(path.join(showDirectory, "E01.mkv"), "video");
    await writeFile(path.join(showDirectory, "E01-translated.ass"), "[Script Info]\n");
    const config = { media: { roots: [{ id: "anime", label: "Anime", path: directory }] } };

    const assOnly = await findTranslatedSubtitle(config, "anime", "Show/E01.mkv");
    assert.equal(assOnly?.relativePath, "Show/E01-translated.ass");
    assert.equal(assOnly?.url, "/api/media/anime/Show/E01-translated.ass");
    assert.equal(assOnly?.format, "ass");

    // 同目录同时有 .srt 与 .ass 时优先 .srt，行为与旧版一致。
    await writeFile(path.join(showDirectory, "E01-translated.srt"), "subtitle");
    const preferred = await findTranslatedSubtitle(config, "anime", "Show/E01.mkv");
    assert.equal(preferred?.relativePath, "Show/E01-translated.srt");
  });
});

test("finds both same-name and translated subtitles beside the video in priority order", async () => {
  await withTempConfig(async ({ directory }) => {
    const showDirectory = path.join(directory, "Show");
    await mkdir(showDirectory, { recursive: true });
    await writeFile(path.join(showDirectory, "SNOS-166.mp4"), "video");
    await writeFile(path.join(showDirectory, "SNOS-166.ass"), "[Script Info]\n");
    await writeFile(path.join(showDirectory, "SNOS-166.srt"), "1\n00:00:01,000 --> 00:00:02,000\nHi");
    await writeFile(path.join(showDirectory, "SNOS-166-translated.srt"), "1\n00:00:01,000 --> 00:00:02,000\n你好");
    await writeFile(path.join(showDirectory, "OTHER-001.srt"), "ignore");
    const config = { media: { roots: [{ id: "anime", label: "Anime", path: directory }] } };

    const subtitles = await findMatchingSubtitles(config, "anime", "Show/SNOS-166.mp4");
    assert.deepEqual(
      subtitles.map((item) => item.relativePath),
      ["Show/SNOS-166-translated.srt", "Show/SNOS-166.srt", "Show/SNOS-166.ass"],
    );
  });
});

test("photo album scan reads configured photo albums roots and builds server media urls", async () => {
  await withTempConfig(async ({ directory }) => {
    const albumPath = path.join(directory, "Model", "Set 01");
    await mkdir(albumPath, { recursive: true });
    await mkdir(path.join(directory, "Empty"), { recursive: true });
    await writeFile(path.join(albumPath, "001.jpg"), "jpg");
    await writeFile(path.join(albumPath, "002.webp"), "webp");
    await writeFile(path.join(albumPath, "notes.txt"), "ignore");

    const result = await scanConfiguredPhotoAlbums({
      photoAlbums: {
        roots: [
          { id: "photo-albums-local", label: "写真集", path: directory },
        ],
      },
    });

    assert.deepEqual(result.metadata.mediaRoots.map((root) => root.id), ["photo-albums-local"]);
    assert.equal(result.albums.some((album) => album.id === "photo-albums-local|Model/Set 01"), true);
    assert.equal(result.albums.some((album) => album.relativePath === "Model/Set 01"), true);
    result.albums.forEach((album) => {
      assert.match(album.coverImageUrl, /^\/api\/media\/photo-albums-local\//);
      album.images.forEach((image) => assert.match(image.url, /^\/api\/media\/photo-albums-local\//));
    });
  });
});

test("photo path resolver accepts images and rejects escaping or non-images", async () => {
  await withTempConfig(async ({ directory }) => {
    const config = {
      media: {
        roots: [
          { id: "photos", label: "Photos", path: directory },
        ],
      },
      photoAlbums: {
        roots: [
          { id: "photo-albums-local", label: "写真集", path: directory },
        ],
      },
    };

    assert.equal(
      resolvePhotoPath(config, "photos", "Set/001.jpg"),
      path.resolve(directory, "Set/001.jpg"),
    );
    assert.throws(() => resolvePhotoPath(config, "photos", "../001.jpg"), /Invalid relative path/);
    assert.throws(() => resolvePhotoPath(config, "photos", "Set/movie.mkv"), /Unsupported photo file/);
    assert.equal(
      resolvePhotoPath(config, "photo-albums-local", "Set/001.jpg"),
      path.resolve(directory, "Set/001.jpg"),
    );
  });
});

test("photo album scan with no configured photo roots returns empty result", async () => {
  const result = await scanConfiguredPhotoAlbums({
    media: {
      roots: [
        { id: "photos", label: "Photos", path: "Photos", source: "browser" },
      ],
    },
  });

  assert.deepEqual(result.metadata.mediaRoots, []);
  assert.deepEqual(result.albums, []);
  assert.equal(result.scannedFiles, 0);
});

test("photo album scan uses photo albums roots independently of media roots", async () => {
  await withTempConfig(async ({ directory }) => {
    const albumPath = path.join(directory, "Should Not Scan");
    await mkdir(albumPath, { recursive: true });
    await writeFile(path.join(albumPath, "001.jpg"), "jpg");
    const photoRoot = path.join(directory, "PhotoRoot");
    await mkdir(path.join(photoRoot, "Set 01"), { recursive: true });
    await writeFile(path.join(photoRoot, "Set 01", "001.jpg"), "jpg");

    const result = await scanConfiguredPhotoAlbums({
      media: {
        roots: [
          { id: "videos", label: "Videos", path: directory },
        ],
      },
      photoAlbums: {
        roots: [
          { id: "photo-albums-local", label: "写真集", path: photoRoot },
        ],
      },
    });

    assert.deepEqual(result.metadata.mediaRoots.map((root) => root.id), ["photo-albums-local"]);
    assert.equal(result.albums.some((album) => album.id === "videos|Should Not Scan"), false);
    assert.equal(result.albums.some((album) => album.relativePath === "Set 01"), true);
  });
});

// 审计文档 A-2：注册本机路径的媒体库时必须证明"这是一个存在的目录"，
// 否则任意绝对路径都能进配置，随后就能被 /api/media/<rootId>/<path> 读出来。
test("upsertMediaRoot requires a local root to be an existing absolute directory", async () => {
  await withTempConfig(async ({ directory, configPath }) => {
    await writeFile(configPath, JSON.stringify({ media: { roots: [] } }));

    await assert.rejects(
      upsertMediaRoot(configPath, { label: "Server", path: "relative/dir", source: "local" }),
      /绝对路径/,
    );
    await assert.rejects(
      upsertMediaRoot(configPath, { label: "Server", path: path.join(directory, "missing"), source: "local" }),
      /已存在的目录/,
    );

    const filePath = path.join(directory, "note.txt");
    await writeFile(filePath, "x");
    await assert.rejects(
      upsertMediaRoot(configPath, { label: "Server", path: filePath, source: "local" }),
      /已存在的目录/,
    );

    const root = await upsertMediaRoot(configPath, { label: "Server", path: directory, source: "local" });
    assert.equal(root.source, "local");
    assert.equal(root.path, path.resolve(directory));
  });
});

test("browser roots still register without touching the filesystem", async () => {
  await withTempConfig(async ({ configPath }) => {
    await writeFile(configPath, JSON.stringify({ media: { roots: [] } }));
    const root = await upsertMediaRoot(configPath, { label: "Anime", path: "Anime", source: "browser" });
    assert.equal(root.source, "browser");
    assert.equal(root.path, "Anime");
  });
});

test("resolveMediaPathInsideRealRoot rejects paths that escape through a link", async (t) => {
  await withTempConfig(async ({ directory }) => {
    const rootDir = path.join(directory, "library");
    const outsideDir = path.join(directory, "outside");
    await mkdir(rootDir, { recursive: true });
    await mkdir(outsideDir, { recursive: true });
    await writeFile(path.join(rootDir, "ok.mp4"), "ok");
    await writeFile(path.join(outsideDir, "secret.mp4"), "secret");

    let linkCreated = true;
    try {
      // Windows 上目录 junction 不需要管理员权限；POSIX 上就是普通目录符号链接。
      await symlink(outsideDir, path.join(rootDir, "escape"), process.platform === "win32" ? "junction" : "dir");
    } catch {
      linkCreated = false;
    }

    const config = { media: { roots: [{ id: "lib", label: "Lib", path: rootDir, source: "local" }] } };

    assert.equal(
      await resolveMediaPathInsideRealRoot(config, "lib", "ok.mp4"),
      await realpath(path.join(rootDir, "ok.mp4")),
    );
    // 文件不存在时按原样返回：读不到就没有泄漏面，也不改变既有的错误语义。
    assert.equal(
      await resolveMediaPathInsideRealRoot(config, "lib", "missing.mp4"),
      path.resolve(rootDir, "missing.mp4"),
    );

    if (!linkCreated) {
      t.diagnostic("当前环境不允许创建目录链接，跳过符号链接逃逸用例");
      return;
    }
    await assert.rejects(
      resolveMediaPathInsideRealRoot(config, "lib", "escape/secret.mp4"),
      /outside the configured media root/,
    );
  });
});

// 审计文档 D-3：大库一轮扫描几十分钟，必须有取消。取消检查点放在"根与根之间""目录与目录之间"。
test("scanConfiguredMediaRoots aborts before and during a scan", async () => {
  await withTempConfig(async ({ directory }) => {
    const rootDir = path.join(directory, "library");
    await mkdir(path.join(rootDir, "set-01"), { recursive: true });
    await writeFile(path.join(rootDir, "set-01", "movie.mp4"), "video");
    const config = { media: { roots: [{ id: "lib", label: "Lib", path: rootDir, source: "local" }] } };

    const preAborted = new AbortController();
    preAborted.abort();
    await assert.rejects(
      scanConfiguredMediaRoots(config, { signal: preAborted.signal }),
      (error) => error?.name === "AbortError",
    );

    // 扫到第一个目录时取消：后面的目录不再继续。
    const midScan = new AbortController();
    let visited = 0;
    await assert.rejects(
      scanConfiguredMediaRoots(config, {
        signal: midScan.signal,
        onDirectoryScanned() {
          visited += 1;
          midScan.abort();
        },
      }),
      (error) => error?.name === "AbortError",
    );
    assert.equal(visited, 1, "取消后不再继续遍历剩余目录");
  });
});
