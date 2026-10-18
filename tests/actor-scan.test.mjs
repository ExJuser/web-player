import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, truncate, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { scanMediaRoot } from "../server/mediaRoots.mjs";

test("server media scan attaches actors from only the same-basename nfo", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "web-player-actor-scan-"));
  try {
    const videoPath = path.join(root, "Movie.mkv");
    await writeFile(videoPath, "");
    await truncate(videoPath, 51 * 1024 * 1024);
    await writeFile(path.join(root, "movie-POSTER.jpg"), "poster");
    await writeFile(path.join(root, "movie-FANART.webp"), "fanart");
    await writeFile(path.join(root, "movie-THUMB.png"), "thumb");
    await writeFile(path.join(root, "movie.NFO"), "<movie><actor><name>Actor A</name><type>Actor</type></actor><tag>剧情</tag><genre>动作</genre><releasedate>2026-08-30</releasedate></movie>", "utf8");
    await writeFile(path.join(root, "other.nfo"), "<movie><actor><name>Wrong Actor</name></actor></movie>", "utf8");

    const result = await scanMediaRoot({ id: "special", label: "Test AV", path: root, source: "local" });
    assert.equal(result.videos.length, 1);
    assert.deepEqual(result.videos[0].actorHints, { fileName: "movie.NFO", names: ["Actor A"], status: "parsed" });
    assert.deepEqual(result.videos[0].nfoMetadata, {
      fileName: "movie.NFO",
      status: "parsed",
      tags: ["剧情"],
      genres: ["动作"],
      releaseDate: { value: "2026-08-30", sortKey: 20260830, precision: "day", source: "releasedate" },
    });
    assert.equal(result.videos[0].posterUrl, "/api/media/special/movie-POSTER.jpg");
    assert.equal(result.videos[0].fanartUrl, "/api/media/special/movie-FANART.webp");
    assert.equal(result.videos[0].thumbUrl, "/api/media/special/movie-THUMB.png");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("server media scan supports folder-level artwork without cross-matching titles", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "web-player-folder-artwork-scan-"));
  try {
    const singleDir = path.join(root, "Single");
    const mixedDir = path.join(root, "Mixed");
    await mkdir(singleDir, { recursive: true });
    await mkdir(mixedDir, { recursive: true });

    const singleVideo = path.join(singleDir, "Movie.mkv");
    await writeFile(singleVideo, "");
    await truncate(singleVideo, 51 * 1024 * 1024);
    await writeFile(path.join(singleDir, "poster.jpg"), "poster");
    await writeFile(path.join(singleDir, "fanart.webp"), "fanart");
    await writeFile(path.join(singleDir, "thumb.png"), "thumb");

    for (const name of ["AAA-001.mp4", "BBB-002.mp4"]) {
      const filePath = path.join(mixedDir, name);
      await writeFile(filePath, "");
      await truncate(filePath, 51 * 1024 * 1024);
    }
    await writeFile(path.join(mixedDir, "poster.jpg"), "poster");

    const result = await scanMediaRoot({ id: "special", label: "Test AV", path: root, source: "local" });
    const single = result.videos.find((video) => video.name === "Movie.mkv");
    assert.equal(single?.posterUrl, "/api/media/special/Single/poster.jpg");
    assert.equal(single?.fanartUrl, "/api/media/special/Single/fanart.webp");
    assert.equal(single?.thumbUrl, "/api/media/special/Single/thumb.png");

    const mixed = result.videos.filter((video) => video.name.endsWith(".mp4"));
    assert.equal(mixed.length, 2);
    assert.equal(mixed.every((video) => !video.posterUrl), true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("server media scan rejects the stale NFO directory cache written before the parser fix", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "web-player-nfo-cache-scan-"));
  try {
    const videoPath = path.join(root, "Movie.mkv");
    await writeFile(videoPath, "");
    await truncate(videoPath, 51 * 1024 * 1024);
    await writeFile(path.join(root, "Movie.nfo"), "<movie><tag>剧情</tag><genre>动作</genre></movie>", "utf8");

    let currentDirectoryRecord;
    await scanMediaRoot(
      { id: "special", label: "Test AV", path: root, source: "local" },
      {
        onRootComplete(_result, directories) {
          [currentDirectoryRecord] = directories;
        },
      },
    );
    assert.ok(currentDirectoryRecord);
    const staleDirectoryRecord = {
      ...currentDirectoryRecord,
      cacheVersion: 3,
      videos: currentDirectoryRecord.videos.map((video) => ({
        ...video,
        nfoMetadata: { fileName: "Movie.nfo", status: "parsed", tags: [], genres: [] },
      })),
    };

    const result = await scanMediaRoot(
      { id: "special", label: "Test AV", path: root, source: "local" },
      {
        getDirectoryRecord() {
          return staleDirectoryRecord;
        },
      },
    );

    assert.equal(result.status.reusedDirectories, 0);
    assert.equal(result.status.changedDirectories, 1);
    assert.deepEqual(result.videos[0].nfoMetadata.tags, ["剧情"]);
    assert.deepEqual(result.videos[0].nfoMetadata.genres, ["动作"]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
