import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const model = await importTsModule(new URL("../src/videoSearchModel.ts", import.meta.url));

function createVideos(count) {
  return Array.from({ length: count }, (_, index) => ({ id: `video-${index + 1}` }));
}

test("video search pagination keeps fixed eight-item pages and clamps bounds", () => {
  for (const [total, page, expected] of [
    [0, 1, { page: 1, pageCount: 1, startLabel: 0, endLabel: 0 }],
    [1, 1, { page: 1, pageCount: 1, startLabel: 1, endLabel: 1 }],
    [8, 1, { page: 1, pageCount: 1, startLabel: 1, endLabel: 8 }],
    [9, 2, { page: 2, pageCount: 2, startLabel: 9, endLabel: 9 }],
    [17, 99, { page: 3, pageCount: 3, startLabel: 17, endLabel: 17 }],
  ]) {
    const pagination = model.createVideoSearchPagination(total, page);
    assert.deepEqual(
      {
        page: pagination.page,
        pageCount: pagination.pageCount,
        startLabel: pagination.startLabel,
        endLabel: pagination.endLabel,
      },
      expected,
    );
    assert.equal(pagination.pageSize, 8);
  }
});

test("video search pagination preserves result order for the current page", () => {
  const result = model.paginateVideoSearchResults(createVideos(17), 2);
  assert.deepEqual(result.items.map(({ id }) => id), ["video-9", "video-10", "video-11", "video-12", "video-13", "video-14", "video-15", "video-16"]);
});

test("video search scope is identified by media mode and counts only that scope", () => {
  const scope = model.createVideoSearchScope("anime", "追番", createVideos(12));
  assert.deepEqual(scope, { key: "anime", label: "追番", totalCount: 12 });
  assert.equal(model.formatVideoSearchScopeLabel(scope), "范围：追番 · 12 部影片");
});
