import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const autoRefresh = await importTsModule(new URL("../src/libraryAutoRefresh.ts", import.meta.url));

const minute = 60 * 1000;

test("回到页面时按上次扫描时间决定要不要重扫", () => {
  const cases = [
    { name: "这次会话还没扫过", lastRefreshAt: 0, now: 1_000, isScanning: false, expected: true },
    { name: "距上次扫描刚好到阈值", lastRefreshAt: 0, now: 10 * minute, isScanning: false, expected: true },
    { name: "距上次扫描不到阈值", lastRefreshAt: 1_000, now: 1_000 + 9 * minute, isScanning: false, expected: false },
    { name: "距上次扫描超过阈值", lastRefreshAt: 1_000, now: 1_000 + 11 * minute, isScanning: false, expected: true },
    { name: "正在扫描时不叠加", lastRefreshAt: 0, now: 1_000_000, isScanning: true, expected: false },
    { name: "系统时间回拨", lastRefreshAt: 5 * minute, now: 1_000, isScanning: false, expected: true },
    { name: "时间戳非法", lastRefreshAt: Number.NaN, now: 1_000, isScanning: false, expected: true },
    { name: "now 非法", lastRefreshAt: 1_000, now: Number.NaN, isScanning: false, expected: false },
  ];

  for (const { name, lastRefreshAt, now, isScanning, expected } of cases) {
    assert.equal(
      autoRefresh.shouldAutoRefreshLibrary({ lastRefreshAt, now, isScanning }),
      expected,
      name,
    );
  }
});

test("阈值可覆盖", () => {
  const lastRefreshAt = 5 * minute;
  assert.equal(
    autoRefresh.shouldAutoRefreshLibrary({
      lastRefreshAt,
      now: lastRefreshAt + 2 * minute,
      isScanning: false,
      intervalMs: 1 * minute,
    }),
    true,
  );
  assert.equal(
    autoRefresh.shouldAutoRefreshLibrary({
      lastRefreshAt,
      now: lastRefreshAt + 30 * 1000,
      isScanning: false,
      intervalMs: 1 * minute,
    }),
    false,
  );
});
