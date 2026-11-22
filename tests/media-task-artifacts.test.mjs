import assert from "node:assert/strict";
import test from "node:test";

import {
  isMediaTaskArtifactDirectoryName,
  isMediaTaskArtifactName,
  parseMediaTaskArtifactName,
} from "../src/mediaTaskArtifactNames.mjs";

test("历史产物命名仍能识别，正式影片与最终产物不会被误判", () => {
  const montageName = ".Movie-edit-4321-1700000000000.tmp.mp4";
  assert.deepEqual(parseMediaTaskArtifactName(montageName), {
    type: "montage",
    stem: "Movie",
    pid: 4321,
    timestamp: 1700000000000,
  });
  // 无损转封装会再挂一个 `.ffconcat` 脚本，同样要认出来。
  assert.equal(isMediaTaskArtifactName(`${montageName}.ffconcat`), true);

  assert.deepEqual(parseMediaTaskArtifactName(".Movie-lada-999-a1b2c3"), { type: "lada", stem: "Movie", pid: 999, timestamp: null });
  assert.equal(isMediaTaskArtifactDirectoryName(".Movie-lada-999-a1b2c3"), true);
  assert.equal(isMediaTaskArtifactDirectoryName("Movie"), false);
  // 没有 pid 的旧目录也要认出来（早期版本留下的名字里不带进程号）。
  assert.deepEqual(parseMediaTaskArtifactName(".Movie-lada-a1b2c3"), { type: "lada", stem: "Movie", pid: null, timestamp: null });

  assert.equal(isMediaTaskArtifactName("Movie.mkv"), false);
  assert.equal(isMediaTaskArtifactName("Movie-edit.mkv"), false);
  assert.equal(isMediaTaskArtifactName("Movie.restored.mp4"), false);
  assert.equal(isMediaTaskArtifactName("Movie-edit-4321.tmp.mp4"), false);
});
