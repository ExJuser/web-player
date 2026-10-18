import assert from "node:assert/strict";
import test from "node:test";

import {
  createAmaneActorDirectoryLoader,
  mapAmaneActorRecord,
} from "../server/amaneActorDirectory.mjs";

function actor(id, overrides = {}) {
  return {
    id,
    name: `Actor ${id}`,
    aliases: [],
    gender: "female",
    height: 160,
    bust: 90,
    waist: 60,
    hip: 88,
    cup: "F",
    birthday: "1990-01-02",
    birthplace: "Tokyo",
    image_urls: ["https://example.com/actor.jpg"],
    updated_at: "2026-10-18T00:00:00Z",
    raw: { huge: "x".repeat(1000) },
    field_sources: {},
    ...overrides,
  };
}

test("maps only the fields the app needs and normalizes invalid values", () => {
  const mapped = mapAmaneActorRecord(actor(7, {
    name: "  JULIA ",
    aliases: ["JULIA", "  ", "Julia"],
    gender: "FEMALE",
    height: "159",
    cup: "j",
    birthplace: "",
  }));

  assert.deepEqual(mapped, {
    amaneId: 7,
    name: "JULIA",
    aliases: ["Julia"],
    gender: "female",
    height: 159,
    bust: 90,
    waist: 60,
    hip: 88,
    cup: "J",
    birthday: "1990-01-02",
    birthplace: null,
    hasImage: true,
    updatedAt: "2026-10-18T00:00:00Z",
  });
  assert.equal(mapAmaneActorRecord(null), null);
  assert.equal(mapAmaneActorRecord({ id: 1, name: "  " }), null);
});

test("pages through the actor list, caches the result, and refreshes on demand", async () => {
  let calls = 0;
  const pages = Array.from({ length: 250 }, (_, index) => actor(index + 1));
  const client = {
    listActors: async ({ limit, offset }) => {
      calls += 1;
      return { items: pages.slice(offset, offset + limit), total: pages.length };
    },
  };
  const loader = createAmaneActorDirectoryLoader({ client, now: () => 1000 });

  const first = await loader.load();
  assert.equal(first.items.length, 250);
  assert.equal(first.stale, false);
  assert.equal(calls, 2);

  await loader.load();
  assert.equal(calls, 2, "TTL 内重复请求不应再次访问 Amane");

  await loader.load({ force: true });
  assert.equal(calls, 4);
});

test("returns the previous snapshot with a warning when a forced refresh fails", async () => {
  let shouldFail = false;
  const client = {
    listActors: async () => {
      if (shouldFail) throw new Error("connect ECONNREFUSED");
      return { items: [actor(1)], total: 1 };
    },
  };
  const loader = createAmaneActorDirectoryLoader({ client, now: () => 1000 });
  const first = await loader.load();
  assert.equal(first.items.length, 1);

  shouldFail = true;
  const stale = await loader.load({ force: true });
  assert.equal(stale.stale, true);
  assert.equal(stale.items.length, 1);
  assert.match(stale.warning, /ECONNREFUSED/u);
});

test("rejects when there is no snapshot to fall back to", async () => {
  const loader = createAmaneActorDirectoryLoader({
    client: { listActors: async () => { throw new Error("offline"); } },
    now: () => 1000,
  });
  await assert.rejects(() => loader.load(), /offline/u);
});
