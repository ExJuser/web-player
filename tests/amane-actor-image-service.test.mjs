import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { createAmaneActorImageService } from "../server/amaneActorImageService.mjs";

async function createTempRoot() {
  return mkdtemp(path.join(tmpdir(), "amane-actor-image-"));
}

test("downloads an actor image once and serves later reads from the disk cache", async () => {
  const root = await createTempRoot();
  try {
    let calls = 0;
    const client = {
      fetchActorImage: async () => {
        calls += 1;
        return { buffer: Buffer.from([1, 2, 3]), contentType: "image/jpeg" };
      },
    };
    const service = createAmaneActorImageService({ client, cacheRoot: root, now: () => 1000 });

    const first = await service.load(583);
    assert.equal(first.cached, false);
    assert.deepEqual([...first.buffer], [1, 2, 3]);
    assert.equal(await readFile(service.cachePath(583)).then((buffer) => buffer.length), 3);

    const second = await service.load(583);
    assert.equal(second.cached, true);
    assert.equal(calls, 1);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("negative-caches actors without an image so page reloads do not re-query Amane", async () => {
  const root = await createTempRoot();
  try {
    let calls = 0;
    const client = {
      fetchActorImage: async () => {
        calls += 1;
        return null;
      },
    };
    const service = createAmaneActorImageService({ client, cacheRoot: root, now: () => 1000 });
    assert.equal(await service.load(7), null);
    assert.equal(await service.load(7), null);
    assert.equal(calls, 1);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("rejects non-image and oversized payloads instead of caching them", async () => {
  const root = await createTempRoot();
  try {
    const service = createAmaneActorImageService({
      client: { fetchActorImage: async () => ({ buffer: Buffer.from("<html>"), contentType: "text/html" }) },
      cacheRoot: root,
      now: () => 1000,
    });
    assert.equal(await service.load(1), null);
    assert.equal(await readFile(service.cachePath(1)).catch(() => null), null);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("coalesces concurrent requests for the same actor", async () => {
  const root = await createTempRoot();
  try {
    let calls = 0;
    let resolveImage;
    let markStarted;
    const started = new Promise((resolve) => {
      markStarted = resolve;
    });
    const client = {
      fetchActorImage: () => {
        calls += 1;
        markStarted();
        return new Promise((resolve) => {
          resolveImage = resolve;
        });
      },
    };
    const service = createAmaneActorImageService({ client, cacheRoot: root, now: () => 1000 });
    const first = service.load(9);
    const second = service.load(9);
    await started;
    resolveImage({ buffer: Buffer.from([9]), contentType: "image/png" });
    const [a, b] = await Promise.all([first, second]);
    assert.equal(a.buffer.length, 1);
    assert.equal(b.buffer.length, 1);
    assert.equal(calls, 1);
    assert.equal(a.contentType, "image/png");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
