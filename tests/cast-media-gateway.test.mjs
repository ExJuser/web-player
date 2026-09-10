import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { calculateCastPacingRate, createCastMediaGateway } from "../server/casting/castMediaGateway.mjs";

test("paces casting above the media bitrate without saturating the LAN", () => {
  assert.equal(calculateCastPacingRate(120 * 1024 * 1024, 60), 5 * 1024 * 1024);
  assert.equal(calculateCastPacingRate(1024, 0), null);
  assert.equal(calculateCastPacingRate(1024 * 1024 * 1024, 10), 16 * 1024 * 1024);
});

test("serves tokenized media with HEAD and byte ranges, then revokes it", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "cast-gateway-"));
  const filePath = path.join(directory, "sample.mp4");
  await writeFile(filePath, Buffer.from("0123456789"));
  const gateway = createCastMediaGateway({ host: "127.0.0.1", port: 0 });
  try {
    const port = await gateway.start();
    const token = gateway.register({ filePath, contentType: "video/mp4" });
    const url = `http://127.0.0.1:${port}${token.path}`;

    const head = await fetch(url, { method: "HEAD" });
    assert.equal(head.status, 200);
    assert.equal(head.headers.get("content-length"), "10");
    assert.equal(head.headers.get("access-control-allow-origin"), "*");
    assert.equal(await head.text(), "");

    const preflight = await fetch(url, { method: "OPTIONS" });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get("access-control-allow-methods"), "GET, HEAD, OPTIONS");

    const range = await fetch(url, { headers: { Range: "bytes=-4", "getcontentFeatures.dlna.org": "1" } });
    assert.equal(range.status, 206);
    assert.equal(range.headers.get("content-range"), "bytes 6-9/10");
    assert.equal(range.headers.get("contentfeatures.dlna.org")?.startsWith("DLNA.ORG_OP=01"), true);
    assert.equal(await range.text(), "6789");

    assert.equal(typeof gateway.extend(token.id, 60_000), "number");
    gateway.revoke(token.id);
    assert.equal(gateway.extend(token.id), null);
    assert.equal((await fetch(url)).status, 404);
  } finally {
    await gateway.close();
    await rm(directory, { recursive: true, force: true });
  }
});
