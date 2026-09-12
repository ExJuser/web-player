import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { createCastMediaGateway } from "../server/casting/castMediaGateway.mjs";

test("serves a segment from its start position when the URL carries it", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "cast-start-"));
  const filePath = path.join(directory, "movie.mp4");
  await writeFile(filePath, Buffer.from("0123456789"));
  const asked = [];
  const gateway = createCastMediaGateway({
    host: "127.0.0.1",
    port: 0,
    readByteOffset: async (file, size, seconds) => { asked.push([file, size, seconds]); return 4; },
  });
  try {
    const port = await gateway.start();
    const token = gateway.register({ filePath, contentType: "video/mp4", segmentIndex: 3, seekableSeconds: 12.5 });
    const url = `http://127.0.0.1:${port}${token.path}`;

    const started = await fetch(`${url}?seg=3&t=12.500`, { headers: { "getcontentFeatures.dlna.org": "1" } });
    assert.equal(started.status, 206, "换段起点应直接以字节区间供给");
    assert.equal(started.headers.get("content-range"), "bytes 4-9/10");
    assert.equal(started.headers.get("content-length"), "6");
    assert.match(started.headers.get("contentfeatures.dlna.org"), /DLNA\.ORG_OP=11/);
    assert.equal(await started.text(), "456789");
    assert.deepEqual(asked, [[filePath, 10, 12.5]]);
    gateway.revoke(token.id);

    // 电视换段时常常直接要 `Range: bytes=0-`：服务端认定的起点不能被这个 0 覆盖回片头。
    const zeroRange = gateway.register({ filePath, contentType: "video/mp4", segmentIndex: 3, seekableSeconds: 12.5 });
    const overridden = await fetch(`http://127.0.0.1:${port}${zeroRange.path}?seg=3&t=12.500`, { headers: { Range: "bytes=0-" } });
    assert.equal(overridden.status, 206);
    assert.equal(overridden.headers.get("content-range"), "bytes 4-9/10");
    assert.equal(await overridden.text(), "456789");
    gateway.revoke(zeroRange.id);

    // 电视自己要的范围更靠后时，取交集，不退回起点之前。
    const lateRange = gateway.register({ filePath, contentType: "video/mp4", segmentIndex: 3, seekableSeconds: 12.5 });
    const intersected = await fetch(`http://127.0.0.1:${port}${lateRange.path}?seg=3&t=12.500`, { headers: { Range: "bytes=6-" } });
    assert.equal(intersected.headers.get("content-range"), "bytes 6-9/10");
    assert.equal(await intersected.text(), "6789");
    gateway.revoke(lateRange.id);

    // 没有起点参数时维持整段供给，不额外声明按时间定位。
    const plain = gateway.register({ filePath, contentType: "video/mp4" });
    const full = await fetch(`http://127.0.0.1:${port}${plain.path}`, { headers: { "getcontentFeatures.dlna.org": "1" } });
    assert.equal(full.status, 200);
    assert.equal(full.headers.get("content-length"), "10");
    assert.match(full.headers.get("contentfeatures.dlna.org"), /DLNA\.ORG_OP=01/);
    assert.equal(full.headers.get("timeseekrange.dlna.org"), null);
    gateway.revoke(plain.id);
    // 段号对不上（重放旧链接）时不按起点出流，避免把上一段的偏移套到新链接上。
    const other = gateway.register({ filePath, contentType: "video/mp4", segmentIndex: 5, seekableSeconds: 12.5 });
    const mismatched = await fetch(`http://127.0.0.1:${port}${other.path}?seg=3&t=12.500`);
    assert.equal(mismatched.status, 200);
    assert.equal(asked.length, 3, "段号不匹配时不查索引");
    gateway.revoke(other.id);
  } finally {
    await gateway.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test("honours a DLNA time seek header from the device", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "cast-seek-"));
  const filePath = path.join(directory, "movie.mp4");
  await writeFile(filePath, Buffer.from("0123456789"));
  const gateway = createCastMediaGateway({
    host: "127.0.0.1",
    port: 0,
    readByteOffset: async () => 2,
  });
  try {
    const port = await gateway.start();
    const token = gateway.register({ filePath, contentType: "video/mp4" });
    const response = await fetch(`http://127.0.0.1:${port}${token.path}`, {
      headers: { "TimeSeekRange.dlna.org": "npt=00:00:03.000-" },
    });
    assert.equal(response.status, 206);
    assert.equal(response.headers.get("content-range"), "bytes 2-9/10");
    assert.equal(await response.text(), "23456789");
  } finally {
    await gateway.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test("keeps the full stream when the container has no index", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "cast-noidx-"));
  const filePath = path.join(directory, "movie.mkv");
  await writeFile(filePath, Buffer.from("0123456789"));
  // 真实实现解析不了的容器：起点参数必须退化成整段供给，不能让设备拿不到数据。
  const gateway = createCastMediaGateway({ host: "127.0.0.1", port: 0 });
  try {
    const port = await gateway.start();
    const token = gateway.register({ filePath, contentType: "video/x-matroska", segmentIndex: 0, seekableSeconds: 30 });
    const response = await fetch(`http://127.0.0.1:${port}${token.path}?seg=0&t=30.000`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-length"), "10");
    assert.equal(await response.text(), "0123456789");
  } finally {
    await gateway.close();
    await rm(directory, { recursive: true, force: true });
  }
});
