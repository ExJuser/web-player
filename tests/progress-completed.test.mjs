import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const { resolveProgressCompleted } = await importTsModule(new URL("../src/playerStorage.ts", import.meta.url));

test("explicit completion state wins over the previous value", () => {
  assert.equal(resolveProgressCompleted(true, false), true);
  assert.equal(resolveProgressCompleted(false, true), false);
});

test("ordinary progress saves keep the previous completion state", () => {
  assert.equal(resolveProgressCompleted(undefined, true), true);
  assert.equal(resolveProgressCompleted(undefined, false), false);
  assert.equal(resolveProgressCompleted(undefined, undefined), false);
});
