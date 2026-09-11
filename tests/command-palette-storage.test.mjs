import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const {
  commandHistoryStorageKey,
  maxRecentCommandIds,
  normalizeRecentCommandIds,
  pushRecentCommandId,
  readRecentCommandIds,
  writeRecentCommandIds,
} = await importTsModule(new URL("../src/commandPaletteStorage.ts", import.meta.url));

function createMemoryStorage(initial) {
  const values = new Map(initial ? [[commandHistoryStorageKey, initial]] : []);
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key),
  };
}

test("normalizeRecentCommandIds accepts stored JSON, dedupes, and truncates", () => {
  assert.deepEqual(normalizeRecentCommandIds('["a","b","a"]'), ["a", "b"]);
  assert.deepEqual(normalizeRecentCommandIds([" a ", "", 3, "b"]), ["a", "b"]);
  assert.deepEqual(normalizeRecentCommandIds("{not json"), []);
  assert.deepEqual(normalizeRecentCommandIds(null), []);
  assert.equal(normalizeRecentCommandIds(["a", "b", "c"], 2).length, 2);
});

test("pushRecentCommandId moves an existing id to the front and caps length", () => {
  assert.deepEqual(pushRecentCommandId(["a", "b", "c"], "c"), ["c", "a", "b"]);
  assert.deepEqual(pushRecentCommandId(["a"], "b"), ["b", "a"]);
  assert.equal(pushRecentCommandId(["a"], "b", 1).length, 1);
  assert.deepEqual(pushRecentCommandId(["a"], "  "), ["a"]);
});

test("read/write round-trips through storage and tolerates failures", () => {
  const storage = createMemoryStorage();
  assert.deepEqual(readRecentCommandIds(storage), []);
  const written = writeRecentCommandIds(["a", "b", "a"], storage);
  assert.deepEqual(written, ["a", "b"]);
  assert.deepEqual(readRecentCommandIds(storage), ["a", "b"]);
  assert.equal(writeRecentCommandIds(["a"], storage, 1).length, 1);
  assert.deepEqual(readRecentCommandIds(storage, 1), ["a"]);

  const throwingStorage = {
    getItem: () => {
      throw new Error("blocked");
    },
    setItem: () => {
      throw new Error("blocked");
    },
  };
  assert.deepEqual(readRecentCommandIds(throwingStorage), []);
  assert.deepEqual(writeRecentCommandIds(["a"], throwingStorage), ["a"]);
  assert.equal(maxRecentCommandIds, 8);
});
