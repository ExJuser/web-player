import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const { describeDownloadNotice } = await importTsModule(new URL("../src/mediaDownloadNotice.ts", import.meta.url));

const formatSize = (bytes) => `${bytes} B`;

test("explains a missing file with the path so the user can go look", () => {
  const text = describeDownloadNotice({ code: "missing", path: "D:/downloads/a.mp4", sizeBytes: null }, formatSize);
  assert.match(text, /未找到下载完成的文件/);
  assert.match(text, /D:\/downloads\/a\.mp4/);
  assert.match(text, /改名|其他目录/);
});

test("explains an ineligible file and reports its real size", () => {
  const text = describeDownloadNotice({ code: "ineligible", path: "D:/downloads/tiny.mp4", sizeBytes: 1024 }, formatSize);
  assert.match(text, /不符合入库规则/);
  assert.match(text, /1024 B/);
  assert.match(text, /tiny\.mp4/);
});

test("explains an unreadable file without claiming it is missing", () => {
  const text = describeDownloadNotice({ code: "unreadable", path: "D:/downloads/locked.mp4", sizeBytes: null }, formatSize);
  assert.match(text, /无法读取下载文件/);
  assert.ok(!/未找到/.test(text));
});
