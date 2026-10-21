import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const { describeThunderLinkDuplicate } = await importTsModule(
  new URL("../src/thunderLinkDuplicateNotice.ts", import.meta.url),
);

const formatSize = (bytes) => `${bytes} B`;
const formatTime = (seconds) => `${seconds}s`;

function createDuplicate(overrides = {}) {
  return {
    kind: "magnet",
    id: "0e211bd77975063677b872a89755dd98b793ae3d",
    displayName: "ABP-123.mp4",
    sizeBytes: null,
    avid: "ABP-123",
    libraryMatch: {
      basis: "avid",
      key: "ABP-123",
      downloadBytes: null,
      sizeComparison: null,
      totalCount: 1,
      videos: [{
        key: "ABP-123",
        basis: "avid",
        videoId: "library-a|ABP-123.mp4|1|2",
        name: "ABP-123.mp4",
        relativePath: "旧片/ABP-123.mp4",
        mediaRootId: "library-a",
        libraryLabel: "待整理",
        sizeBytes: 100,
        durationSeconds: 5400,
        lastModified: 1,
      }],
    },
    ...overrides,
  };
}

test("查重命中时给出番号、库内文件名、体积、时长与所在媒体库", () => {
  const text = describeThunderLinkDuplicate(createDuplicate(), formatSize, formatTime);
  assert.match(text, /库里疑似已有（番号 ABP-123）/);
  assert.match(text, /ABP-123\.mp4（100 B · 5400s · 待整理）/);
});

test("按文件名命中时不说番号", () => {
  const duplicate = createDuplicate({
    displayName: "My Show S01E01.mkv",
    avid: "",
    libraryMatch: {
      ...createDuplicate().libraryMatch,
      basis: "name",
      key: "MY-SHOW-S01E01",
      videos: [{ ...createDuplicate().libraryMatch.videos[0], name: "My Show S01E01.mkv" }],
    },
  });
  const text = describeThunderLinkDuplicate(duplicate, formatSize, formatTime);
  assert.match(text, /同名文件/);
  assert.ok(!/番号/.test(text));
});

test("库内有多份时把展示条数之外的总数补出来", () => {
  const duplicate = createDuplicate({
    libraryMatch: { ...createDuplicate().libraryMatch, totalCount: 4 },
  });
  const text = describeThunderLinkDuplicate(duplicate, formatSize, formatTime);
  assert.match(text, /另有 3 份/);
});

test("磁力在拉起前没有最终体积，文案不做体积比对结论", () => {
  const text = describeThunderLinkDuplicate(createDuplicate(), formatSize, formatTime);
  assert.ok(!/体积一致/.test(text));
  assert.ok(!/体积待确认/.test(text));
  assert.ok(!/体积不同/.test(text));
});

test("ed2k 自带体积时可以给出真实体积结论", () => {
  const same = createDuplicate({
    kind: "ed2k",
    id: "5285c12b24139bcb89b45ff3acc46aff",
    displayName: "300MIUM-1457_restored.mp4",
    sizeBytes: 100,
    libraryMatch: { ...createDuplicate().libraryMatch, downloadBytes: 100, sizeComparison: "same" },
  });
  assert.match(describeThunderLinkDuplicate(same, formatSize, formatTime), /体积一致（100 B）/);

  const different = createDuplicate({
    ...same,
    sizeBytes: 400,
    libraryMatch: { ...same.libraryMatch, downloadBytes: 400, sizeComparison: "different" },
  });
  assert.match(describeThunderLinkDuplicate(different, formatSize, formatTime), /与库里体积不同（这次 400 B）/);
});
