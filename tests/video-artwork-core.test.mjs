import assert from "node:assert/strict";
import test from "node:test";

import {
  findFolderArtworkName,
  findVideoArtworkName,
  shouldUseFolderArtwork,
} from "../src/videoArtworkCore.mjs";

test("matches the existing <video>-poster/-fanart/-thumb naming first", () => {
  assert.equal(
    findVideoArtworkName("Movie.Name.mkv", ["Movie.Name-poster.JPG", "poster.jpg"], "poster"),
    "Movie.Name-poster.JPG",
  );
  assert.equal(
    findVideoArtworkName("Movie.Name.mkv", ["Movie.Name-fanart.webp"], "fanart"),
    "Movie.Name-fanart.webp",
  );
  assert.equal(findVideoArtworkName("Movie.Name.mkv", ["movie.name-thumb.png"], "thumb"), "movie.name-thumb.png");
});

test("falls back to folder-level artwork when the folder only has one video", () => {
  assert.equal(findVideoArtworkName("Movie.Name.mkv", ["Movie.Name.mkv", "poster.jpg"], "poster"), "poster.jpg");
  assert.equal(findVideoArtworkName("Movie.Name.mkv", ["Movie.Name.mkv", "fanart.png"], "fanart"), "fanart.png");
  assert.equal(findVideoArtworkName("Movie.Name.mkv", ["Movie.Name.mkv", "thumb.webp"], "thumb"), "thumb.webp");
  assert.equal(findVideoArtworkName("Movie.Name.mkv", ["Movie.Name.mkv", "folder.jpg"], "poster"), "folder.jpg");
});

test("does not reuse folder artwork for unrelated videos in the same folder", () => {
  const files = ["AAA-001.mp4", "BBB-002.mp4", "poster.jpg"];
  assert.equal(shouldUseFolderArtwork("AAA-001.mp4", files), false);
  assert.equal(findVideoArtworkName("AAA-001.mp4", files, "poster"), undefined);
  assert.equal(findVideoArtworkName("BBB-002.mp4", files, "poster"), undefined);
});

test("allows folder artwork for multi-part files of the same number", () => {
  const files = ["ABC-123-CD1.mp4", "ABC-123-CD2.mp4", "poster.jpg"];
  assert.equal(shouldUseFolderArtwork("ABC-123-CD1.mp4", files), true);
  assert.equal(findVideoArtworkName("ABC-123-CD2.mp4", files, "poster"), "poster.jpg");
});

test("keeps folder-level fallback opt-out and ignores non-video files when counting", () => {
  const files = ["Movie.Name.mkv", "readme.txt", "poster.jpg"];
  assert.equal(findVideoArtworkName("Movie.Name.mkv", files, "poster", { allowFolderLevel: false }), undefined);
  assert.equal(findFolderArtworkName(files, "poster"), "poster.jpg");
});

test("ignores trailer/theme videos when deciding whether folder artwork is safe", () => {
  const files = ["Movie.Name.mkv", "trailer.mp4", "theme_video.mp4", "poster.jpg"];
  assert.equal(shouldUseFolderArtwork("Movie.Name.mkv", files), true);
  assert.equal(findVideoArtworkName("Movie.Name.mkv", files, "poster"), "poster.jpg");
});

test("returns undefined when there is no artwork", () => {
  assert.equal(findVideoArtworkName("Movie.Name.mkv", ["Movie.Name.mkv"], "poster"), undefined);
  assert.equal(findFolderArtworkName(["a.mp4"], "poster"), undefined);
  assert.equal(shouldUseFolderArtwork("Movie.Name.mkv", ["a.mp4", "b.mp4"]), false);
});
