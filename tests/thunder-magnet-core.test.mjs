import assert from "node:assert/strict";
import test from "node:test";

import {
  describeMagnetLink,
  normalizeMagnetLink,
} from "../src/thunderMagnetCore.mjs";

const hashA = "0e211bd77975063677b872a89755dd98b793ae3d";
const hashB = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const magnetA = `magnet:?xt=urn:btih:${hashA}&dn=%5Bjavdb.com%5DOFTR-001.torrent&tr=udp%3A%2F%2Ftracker.example%3A80`;
const magnetB = `magnet:?xt=urn:btih:${hashB}&dn=plain-name`;

test("解析剪贴板里的磁力链接并保留 tracker / 展示名", () => {
  assert.deepEqual(describeMagnetLink(magnetA), {
    magnetUrl: magnetA,
    infoHash: hashA,
    displayName: "[javdb.com]OFTR-001.torrent",
  });
});

test("兼容 Markdown 尾部括号与大小写协议头", () => {
  assert.equal(normalizeMagnetLink(`${magnetB})`), magnetB);
  assert.equal(normalizeMagnetLink(`MAGNET:?xt=urn:btih:${hashB}`), `magnet:?xt=urn:btih:${hashB}`);
});

test("拒绝没有 xt 或不是 magnet 的文本", () => {
  assert.equal(normalizeMagnetLink("magnet:?dn=only-name"), null);
  assert.equal(normalizeMagnetLink("magnet:?xt=urn:btih:"), null);
  assert.equal(normalizeMagnetLink("https://example.com/a.torrent"), null);
});
