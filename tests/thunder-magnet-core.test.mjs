import assert from "node:assert/strict";
import test from "node:test";

import {
  decodeThunderProtocolUrl,
  describeMagnetLink,
  extractMagnetLinksFromText,
  extractThunderProtocolLinksFromText,
  normalizeMagnetLink,
  parseMagnetLinks,
  parseThunderProtocolLink,
} from "../src/thunderMagnetCore.mjs";

const hashA = "0e211bd77975063677b872a89755dd98b793ae3d";
const hashB = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const magnetA = `magnet:?xt=urn:btih:${hashA}&dn=%5Bjavdb.com%5DOFTR-001.torrent&tr=udp%3A%2F%2Ftracker.example%3A80`;
const magnetB = `magnet:?xt=urn:btih:${hashB}&dn=plain-name`;

test("解析剪贴板里的磁力链接并保留 tracker / 展示名", () => {
  const [link] = extractMagnetLinksFromText(`复制这个：${magnetA} 谢谢`);
  assert.equal(link, magnetA);
  assert.deepEqual(describeMagnetLink(link), {
    magnetUrl: magnetA,
    infoHash: hashA,
    displayName: "[javdb.com]OFTR-001.torrent",
  });
});

test("多条链接按出现顺序保留，同一 info hash 只留第一条", () => {
  const links = extractMagnetLinksFromText(`${magnetA}\n${magnetB}\n${magnetA.toUpperCase()}`);
  assert.equal(links.length, 2);
  assert.equal(links[0], magnetA);
  assert.equal(links[1], magnetB);
});

test("兼容 HTML 转义、Markdown 尾部括号与大小写协议头", () => {
  const escaped = `[下载](${magnetB.replace("&", "&amp;")})`;
  assert.deepEqual(extractMagnetLinksFromText(escaped), [magnetB]);
  assert.equal(normalizeMagnetLink(`${magnetB})`), magnetB);
  assert.equal(normalizeMagnetLink(`MAGNET:?xt=urn:btih:${hashB}`), `magnet:?xt=urn:btih:${hashB}`);
});

test("拒绝没有 xt 或不是 magnet 的文本", () => {
  assert.equal(normalizeMagnetLink("magnet:?dn=only-name"), null);
  assert.equal(normalizeMagnetLink("magnet:?xt=urn:btih:"), null);
  assert.equal(normalizeMagnetLink("https://example.com/a.torrent"), null);
  assert.deepEqual(extractMagnetLinksFromText("没有链接 https://example.com"), []);
});

test("手动粘贴框的富解析给出去重后的任务摘要", () => {
  const parsed = parseMagnetLinks(`${magnetA}\n${magnetA}\n${magnetB}`);
  assert.deepEqual(parsed.map((item) => item.infoHash), [hashA, hashB]);
  assert.equal(parsed[1].displayName, "plain-name");
});

test("thunder:// 按 AA…ZZ 反向解码，并识别里面的磁力", () => {
  const encoded = `thunder://${Buffer.from(`AA${magnetA}ZZ`, "utf8").toString("base64")}`;
  const parsed = parseThunderProtocolLink(encoded);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.magnetUrl, magnetA);
  assert.equal(decodeThunderProtocolUrl(encoded), magnetA);
});

test("thunder:// 支持 URL-safe base64、缺 padding 与嵌套", () => {
  const standard = Buffer.from(`AA${magnetB}ZZ`, "utf8").toString("base64");
  const urlSafe = standard.replace(/\+/gu, "-").replace(/\//gu, "_").replace(/=+$/u, "");
  assert.equal(decodeThunderProtocolUrl(`thunder://${urlSafe}`), magnetB);

  const nestedPayload = Buffer.from(`AAthunder://${urlSafe}ZZ`, "utf8").toString("base64");
  assert.equal(decodeThunderProtocolUrl(`thunder://${nestedPayload}`), magnetB);
});

test("thunder:// 里不是磁力时解码成功但不冒充磁力", () => {
  const encoded = `thunder://${Buffer.from("AAhttps://example.com/a.mp4ZZ", "utf8").toString("base64")}`;
  const parsed = parseThunderProtocolLink(encoded);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.decodedUrl, "https://example.com/a.mp4");
  assert.equal(parsed.magnetUrl, null);
});

test("从整段文本里提取多条 thunder://", () => {
  const one = `thunder://${Buffer.from(`AA${magnetA}ZZ`, "utf8").toString("base64")}`;
  const two = `thunder://${Buffer.from(`AA${magnetB}ZZ`, "utf8").toString("base64")}`;
  const parsed = extractThunderProtocolLinksFromText(`分享：${one}\n${two}`);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].magnetUrl, magnetA);
  assert.equal(parsed[1].magnetUrl, magnetB);
});
