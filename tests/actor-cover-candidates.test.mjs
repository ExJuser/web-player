import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import {
  createAmaneActorImageCacheKey,
  createAmaneActorImageService,
} from "../server/amaneActorImageService.mjs";
import {
  createGfriendsActorImageSource,
  decodeGfriendsImageId,
  encodeGfriendsImageId,
  flattenGfriendsFiletree,
  normalizeGfriendsActorKey,
} from "../server/gfriendsActorImageSource.mjs";

async function createTempRoot(prefix) {
  return mkdtemp(path.join(tmpdir(), prefix));
}

test("候选图与主图各用一份缓存，互不覆盖", async () => {
  const root = await createTempRoot("amane-actor-image-candidate-");
  try {
    const requested = [];
    const client = {
      fetchActorImage: async (actorId, options = {}) => {
        requested.push(options.index ?? "primary");
        return { buffer: Buffer.from([options.index ?? 0]), contentType: "image/jpeg" };
      },
    };
    const service = createAmaneActorImageService({ client, cacheRoot: root, now: () => 1000 });

    assert.equal(createAmaneActorImageCacheKey(583), "583");
    assert.equal(createAmaneActorImageCacheKey(583, 2), "583.c2");
    assert.notEqual(service.cachePath(583), service.cachePath(583, 2));

    const primary = await service.load(583);
    const candidate = await service.loadCandidate(583, 2);
    assert.deepEqual([...primary.buffer], [0]);
    assert.deepEqual([...candidate.buffer], [2]);
    assert.deepEqual(requested, ["primary", 2]);

    // 二次读取都走磁盘，不再回源
    const cachedCandidate = await service.loadCandidate(583, 2);
    assert.equal(cachedCandidate.cached, true);
    assert.deepEqual(requested, ["primary", 2]);
    assert.equal(await readFile(service.cachePath(583, 2)).then((buffer) => buffer.length), 1);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("候选下标越界或客户端不支持时不抛错", async () => {
  const root = await createTempRoot("amane-actor-image-candidate-empty-");
  try {
    const client = { fetchActorImage: async () => null };
    const service = createAmaneActorImageService({ client, cacheRoot: root, now: () => 1000 });
    assert.equal(await service.loadCandidate(1, 9), null);
    // 客户端没有 listActorImageCandidateIndexes：候选列表退化成空数组
    assert.deepEqual(await service.listCandidates(1), []);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("候选列表原样透出客户端给出的下标", async () => {
  const root = await createTempRoot("amane-actor-image-candidate-list-");
  try {
    const client = {
      fetchActorImage: async () => null,
      listActorImageCandidateIndexes: async (actorId) => (actorId === 5 ? [0, 3] : []),
    };
    const service = createAmaneActorImageService({ client, cacheRoot: root, now: () => 1000 });
    assert.deepEqual(await service.listCandidates(5), [0, 3]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("Gfriends 目录树摊平成演员名与相对路径", () => {
  // 真实结构：片商 → 别名文件名 → 目标文件（带 ?t= 时间戳），同图多别名只留一条。
  const entries = flattenGfriendsFiletree({
    Content: {
      S1: {
        "葵つかさ.jpg": "葵つかさ.jpg?t=1714521600",
        "Tsukasa Aoi.jpg": "葵つかさ.jpg?t=1714521600",
      },
      Moodyz: { "葵つかさ.jpg": "Moodyz-葵つかさ.jpg?t=1677628800" },
    },
    Information: { Author: "gfriends" },
  });
  assert.deepEqual(
    entries.map((entry) => entry.relativePath).sort(),
    ["Content/Moodyz/Moodyz-葵つかさ.jpg", "Content/S1/葵つかさ.jpg"],
  );
  assert.ok(entries.every((entry) => entry.name === "葵つかさ"));
  // ?t= 换算成 ISO，用来按新旧排序
  assert.equal(entries.find((entry) => entry.studio === "Moodyz").time, new Date(1677628800000).toISOString());
});

test("Gfriends 取图 id 只接受 Content/ 下的安全相对路径", () => {
  const id = encodeGfriendsImageId("Content/S1/葵つかさ/a.jpg");
  assert.equal(decodeGfriendsImageId(id), "Content/S1/葵つかさ/a.jpg");
  ["../../etc/passwd", "/Content/x.jpg", "Content/../../secret", "Content\\S1\\a.jpg", ""].forEach((bad) => {
    const badId = Buffer.from(bad, "utf8").toString("base64url");
    assert.equal(decodeGfriendsImageId(badId), "", `${bad} 应被拒绝`);
  });
});

test("Gfriends 候选按时间倒序，取图命中磁盘缓存后不再回源", async () => {
  const root = await createTempRoot("gfriends-actor-image-");
  try {
    const fetched = [];
    const fetchImpl = async (url) => {
      fetched.push(url);
      if (String(url).endsWith("Filetree.json")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            Content: {
              // 跨片商移籍：同一演员在两个片商各有一张不同时期的官图，候选应新的在前
              S1: { "葵つかさ.jpg": `葵つかさ.jpg?t=${Date.parse("2020-01-01T00:00:00Z") / 1000}` },
              Moodyz: { "葵つかさ.jpg": `Moodyz-葵つかさ.jpg?t=${Date.parse("2024-01-01T00:00:00Z") / 1000}` },
            },
          }),
        };
      }
      return {
        ok: true,
        status: 200,
        headers: new Map([["content-type", "image/jpeg"]]),
        arrayBuffer: async () => new Uint8Array([7, 7]).buffer,
      };
    };
    const source = createGfriendsActorImageSource({ cacheRoot: root, fetchImpl, now: () => 1000 });

    const candidates = await source.listCandidates({ name: " 葵 つかさ ", aliases: ["葵司"] });
    assert.equal(candidates.length, 2);
    assert.equal(candidates[0].time, new Date(Date.parse("2024-01-01T00:00:00Z")).toISOString());
    assert.equal(normalizeGfriendsActorKey(" 葵 つかさ "), normalizeGfriendsActorKey("葵つかさ"));

    const image = await source.loadImage(candidates[0].id);
    assert.equal(image.contentType, "image/jpeg");
    assert.deepEqual([...image.buffer], [7, 7]);

    const cached = await source.loadImage(candidates[0].id);
    assert.deepEqual([...cached.buffer], [7, 7]);
    assert.equal(fetched.length, 2, "索引一次 + 图片一次，二次取图不应再回源");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
