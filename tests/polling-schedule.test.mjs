import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const { isDocumentVisible, resolvePollingDelayMs } = await importTsModule(new URL("../src/pollingSchedule.ts", import.meta.url));

test("treats hidden documents as not visible", () => {
  assert.equal(isDocumentVisible({ visibilityState: "hidden" }), false);
  assert.equal(isDocumentVisible({ visibilityState: "visible" }), true);
  assert.equal(isDocumentVisible(null), true);
});

test("stops polling while the page is hidden by default", () => {
  assert.equal(resolvePollingDelayMs({ visible: false, visibleMs: 1500 }), null);
  assert.equal(resolvePollingDelayMs({ visible: false, visibleMs: 1500, hiddenMs: 30000 }), 30000);
});

test("uses the visible cadence when there are no failures", () => {
  assert.equal(resolvePollingDelayMs({ visible: true, visibleMs: 3000 }), 3000);
  assert.equal(resolvePollingDelayMs({ visible: true, visibleMs: 3000, consecutiveFailures: 0 }), 3000);
});

test("backs off as consecutive failures grow, regardless of step order", () => {
  const backoff = [
    { minFailures: 6, delayMs: 30000 },
    { minFailures: 3, delayMs: 10000 },
  ];
  assert.equal(resolvePollingDelayMs({ visible: true, visibleMs: 1200, consecutiveFailures: 1, backoff }), 1200);
  assert.equal(resolvePollingDelayMs({ visible: true, visibleMs: 1200, consecutiveFailures: 3, backoff }), 10000);
  assert.equal(resolvePollingDelayMs({ visible: true, visibleMs: 1200, consecutiveFailures: 9, backoff }), 30000);
});

test("hidden beats backoff: a hidden page never keeps its fast cadence", () => {
  assert.equal(
    resolvePollingDelayMs({ visible: false, visibleMs: 1200, consecutiveFailures: 9, backoff: [{ minFailures: 3, delayMs: 10000 }] }),
    null,
  );
});
