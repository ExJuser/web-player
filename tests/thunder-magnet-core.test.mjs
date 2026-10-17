import assert from "node:assert/strict";
import test from "node:test";

import {
  describeMagnetLink,
  extractMagnetLinksFromText,
  normalizeMagnetLink,
  parseMagnetLinks,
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
