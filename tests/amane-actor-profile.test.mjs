import assert from "node:assert/strict";
import test from "node:test";

import {
  createAmaneActorProfileLoader,
  mapAmaneActorProfile,
} from "../server/amaneActorDirectory.mjs";

test("maps only the profile fields and keeps http(s) source links", () => {
  const profile = mapAmaneActorProfile({
    id: 18,
    name: "貞松大輔",
    overview: "  日本のAV男優。\n2005年デビュー。  ",
    tagline: "日本のAV男優",
    source_urls: {
      javdb: "https://javdb.com/actors/abc",
      wikipedia: "https://ja.wikipedia.org/wiki/x",
      broken: "javascript:alert(1)",
      empty: "   ",
    },
    raw: { huge: true },
    aliases: ["a", "b"],
  });
  assert.deepEqual(profile, {
    amaneId: 18,
    name: "貞松大輔",
    overview: "日本のAV男優。\n2005年デビュー。",
    tagline: "日本のAV男優",
    sourceUrls: {
      javdb: "https://javdb.com/actors/abc",
      wikipedia: "https://ja.wikipedia.org/wiki/x",
    },
    updatedAt: null,
  });
});

test("drops the record when there is no name and truncates long overviews", () => {
  assert.equal(mapAmaneActorProfile({ id: 1, name: "   " }), null);
  assert.equal(mapAmaneActorProfile(null), null);
  const profile = mapAmaneActorProfile({ id: 2, name: "x", overview: "あ".repeat(5000) });
  assert.equal(profile.overview.length, 4000);
});

test("caches per actor id and dedupes concurrent loads", async () => {
  const calls = [];
  let now = 1_000;
  const loader = createAmaneActorProfileLoader({
    client: {
      getActor: async (id) => {
        calls.push(id);
        return { id, name: `actor-${id}`, overview: "bio" };
      },
    },
    ttlMs: 50,
    now: () => now,
  });
  const [first, second] = await Promise.all([loader.load(7), loader.load(7)]);
  assert.equal(first.name, "actor-7");
  assert.equal(second.name, "actor-7");
  assert.deepEqual(calls, [7]);

  // 命中缓存期间不再请求；TTL 过期后重新拉。
  await loader.load(7);
  assert.deepEqual(calls, [7]);
  now += 100;
  await loader.load(7);
  assert.deepEqual(calls, [7, 7]);

  // 非法 id 直接返回 null，不去打 Amane。
  assert.equal(await loader.load(0), null);
  assert.deepEqual(calls, [7, 7]);
});
