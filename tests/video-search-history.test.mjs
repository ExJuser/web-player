import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const {
  maxVideoSearchHistoryEntries,
  normalizeVideoSearchHistory,
  normalizeVideoSearchQueryKey,
  pushVideoSearchHistoryEntry,
  readVideoSearchHistory,
  videoSearchHistoryStorageKey,
  writeVideoSearchHistory,
} = await importTsModule(new URL("../src/videoSearchHistory.ts", import.meta.url));

function createMemoryStorage(initial) {
  const values = new Map(initial === undefined ? [] : [[videoSearchHistoryStorageKey, initial]]);
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key),
    has: (key) => values.has(key),
  };
}

test("normalizeVideoSearchHistory accepts stored JSON, dedupes and truncates", () => {
  assert.deepEqual(normalizeVideoSearchHistory("{not json"), []);
  assert.deepEqual(normalizeVideoSearchHistory(null), []);
  assert.deepEqual(normalizeVideoSearchHistory('["无职转生", " 无职转生 ", "尼古喵喵"]'), [
    { query: "无职转生", searchedAt: 0 },
    { query: "尼古喵喵", searchedAt: 0 },
  ]);
  // 大小写与连续空白属于同一个关键词：否则 "Foo"、"foo  bar"、"foo bar" 会各占一条。
  assert.deepEqual(normalizeVideoSearchHistory(["Foo", "foo  bar", "foo bar", "FOO"]).map((entry) => entry.query), ["Foo", "foo bar"]);
  assert.deepEqual(normalizeVideoSearchHistory([{ query: " 日常 ", searchedAt: 1700000000000 }]), [
    { query: "日常", searchedAt: 1700000000000 },
  ]);
  // 时间戳脏数据只丢时间，不丢这一条历史。
  assert.deepEqual(normalizeVideoSearchHistory([{ query: "日常", searchedAt: "昨天" }]), [{ query: "日常", searchedAt: 0 }]);
  assert.deepEqual(normalizeVideoSearchHistory([{ query: "  " }, { searchedAt: 1 }, 42]), []);
  assert.equal(normalizeVideoSearchHistory(["a", "b", "c"], 2).length, 2);
  assert.equal(maxVideoSearchHistoryEntries, 20);
  assert.equal(normalizeVideoSearchQueryKey("  Foo  Bar "), "foo bar");
});

test("pushVideoSearchHistoryEntry moves a keyword to the front and refreshes its time", () => {
  const entries = pushVideoSearchHistoryEntry([], "无职转生", 1000);
  assert.deepEqual(entries, [{ query: "无职转生", searchedAt: 1000 }]);

  const again = pushVideoSearchHistoryEntry([...entries, { query: "日常", searchedAt: 900 }], " 无职转生 ", 2000);
  assert.deepEqual(again, [
    { query: "无职转生", searchedAt: 2000 },
    { query: "日常", searchedAt: 900 },
  ]);

  assert.deepEqual(pushVideoSearchHistoryEntry(entries, "   ", 3000), entries);

  const capped = ["a", "b", "c"].reduce((list, query) => pushVideoSearchHistoryEntry(list, query), []);
  assert.deepEqual(capped.map((entry) => entry.query), ["c", "b", "a"]);
  assert.equal(pushVideoSearchHistoryEntry(capped, "d", 1, 2).map((entry) => entry.query).join(","), "d,c");
});

test("read/write round-trips through storage and tolerates failures", () => {
  const storage = createMemoryStorage();
  assert.deepEqual(readVideoSearchHistory(storage), []);

  const written = writeVideoSearchHistory([{ query: "日常", searchedAt: 5 }, { query: "日常", searchedAt: 6 }], storage);
  assert.deepEqual(written, [{ query: "日常", searchedAt: 5 }]);
  assert.deepEqual(readVideoSearchHistory(storage), [{ query: "日常", searchedAt: 5 }]);
  assert.equal(readVideoSearchHistory(storage, 1).length, 1);

  // 清空要删掉键本身，而不是留一个空数组：否则"从没搜过"和"清过一次"看起来一样。
  writeVideoSearchHistory([], storage);
  assert.equal(storage.has(videoSearchHistoryStorageKey), false);
  assert.deepEqual(readVideoSearchHistory(storage), []);

  const throwingStorage = {
    getItem: () => {
      throw new Error("blocked");
    },
    setItem: () => {
      throw new Error("blocked");
    },
    removeItem: () => {
      throw new Error("blocked");
    },
  };
  assert.deepEqual(readVideoSearchHistory(throwingStorage), []);
  assert.deepEqual(writeVideoSearchHistory([{ query: "日常", searchedAt: 5 }], throwingStorage), [{ query: "日常", searchedAt: 5 }]);
  assert.deepEqual(writeVideoSearchHistory([], throwingStorage), []);
  // 没有 window（服务端渲染 / 测试环境）时不抛异常，只当作没有历史。
  assert.deepEqual(readVideoSearchHistory(), []);
});
