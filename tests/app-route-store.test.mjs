import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const storeModule = await importTsModule(new URL("../src/appRouteStore.ts", import.meta.url));

function createFakeBrowser(initialHash = "#/home") {
  const location = { hash: initialHash, pathname: "/player", search: "?debug=1" };
  const listeners = new Map([["popstate", new Set()], ["hashchange", new Set()]]);
  const historyCalls = { push: [], replace: [] };
  const adapter = {
    getLocation: () => location,
    getHistoryState: () => ({ marker: "state" }),
    pushState: (_state, _title, url) => {
      historyCalls.push.push(url);
      location.hash = url.slice(url.indexOf("#"));
    },
    replaceState: (_state, _title, url) => {
      historyCalls.replace.push(url);
      location.hash = url.slice(url.indexOf("#"));
    },
    addEventListener: (type, listener) => listeners.get(type).add(listener),
    removeEventListener: (type, listener) => listeners.get(type).delete(listener),
  };
  const emit = (type) => listeners.get(type).forEach((listener) => listener());
  return { adapter, emit, historyCalls, listeners, location };
}

test("publishes push and replace navigation once and exposes it immediately", () => {
  const browser = createFakeBrowser();
  const store = storeModule.createAppRouteStore(browser.adapter);
  let notifications = 0;
  const unsubscribe = store.subscribe(() => notifications += 1);

  store.navigate({ kind: "library" });
  assert.equal(notifications, 1);
  assert.deepEqual(store.getCurrentRoute(), { kind: "library" });
  assert.equal(browser.historyCalls.push.length, 1);

  store.navigate({ kind: "library" });
  assert.equal(notifications, 1);
  assert.equal(browser.historyCalls.push.length, 1);

  store.navigate({ kind: "home" }, { replace: true });
  assert.equal(notifications, 2);
  assert.equal(browser.historyCalls.replace.length, 1);
  unsubscribe();
});

test("deduplicates popstate and hashchange for the same hash", () => {
  const browser = createFakeBrowser();
  const store = storeModule.createAppRouteStore(browser.adapter);
  let notifications = 0;
  const unsubscribe = store.subscribe(() => notifications += 1);

  browser.location.hash = "#/library";
  browser.emit("popstate");
  browser.emit("hashchange");
  assert.equal(notifications, 1);

  browser.location.hash = "#/home";
  browser.emit("hashchange");
  assert.equal(notifications, 2);

  browser.location.hash = "#/library";
  browser.emit("popstate");
  assert.equal(notifications, 3);
  unsubscribe();
});

test("removes native listeners after the last subscriber unsubscribes", () => {
  const browser = createFakeBrowser();
  const store = storeModule.createAppRouteStore(browser.adapter);
  const first = store.subscribe(() => undefined);
  const second = store.subscribe(() => undefined);
  assert.equal(browser.listeners.get("popstate").size, 1);
  assert.equal(browser.listeners.get("hashchange").size, 1);

  first();
  assert.equal(browser.listeners.get("popstate").size, 1);
  second();
  assert.equal(browser.listeners.get("popstate").size, 0);
  assert.equal(browser.listeners.get("hashchange").size, 0);
});

test("parses invalid hashes as fallback and can canonicalize with replace", () => {
  const browser = createFakeBrowser("#/not-a-route");
  const store = storeModule.createAppRouteStore(browser.adapter);
  assert.deepEqual(store.getCurrentRoute(), { kind: "home" });

  store.navigate({ kind: "home" }, { replace: true });
  assert.equal(browser.location.hash, "#/home");
  assert.equal(browser.historyCalls.replace.length, 1);
});
