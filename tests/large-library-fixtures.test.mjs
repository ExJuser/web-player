import assert from "node:assert/strict";
import test from "node:test";

import { createLargeLibrarySearchRecords } from "../scripts/large-library-fixtures.mjs";

test("large-library search fixtures are deterministic without stored bulk data", () => {
  assert.deepEqual(createLargeLibrarySearchRecords(3), createLargeLibrarySearchRecords(3));
  assert.equal(createLargeLibrarySearchRecords(24)[23].series, "系列 1");
  assert.equal(createLargeLibrarySearchRecords(25)[24].series, "系列 2");
});
