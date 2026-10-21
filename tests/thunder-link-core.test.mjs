import assert from "node:assert/strict";
import test from "node:test";

import {
  analyzeThunderLinks,
  decodeThunderProtocolUrl,
  describeThunderLink,
  extractThunderProtocolLinksFromText,
  parseThunderLinks,
  parseThunderProtocolLink,
} from "../src/thunderLinkCore.mjs";

const magnetHash = "0e211bd77975063677b872a89755dd98b793ae3d";
const ed2kHash = "5285c12b24139bcb89b45ff3acc46aff";
const magnetA = `magnet:?xt=urn:btih:${magnetHash}&dn=ABP-123.mp4`;
const magnetB = `magnet:?xt=urn:btih:${"b".repeat(40)}&dn=SSIS-456.mp4`;
const ed2kA = `ed2k://|file|www.98T.la@300MIUM-1457_restored.mp4|5080043638|${ed2kHash.toUpperCase()}|/`;

function thunderFor(url) {
  return `thunder://${Buffer.from(`AA${url}ZZ`, "utf8").toString("base64")}`;
}

test("describeThunderLink 统一磁力与 ed2k 的 kind / id / 展示名 / 体积", () => {
  assert.deepEqual(describeThunderLink(magnetA), {
    kind: "magnet",
    url: magnetA,
    id: magnetHash,
    displayName: "ABP-123.mp4",
    sizeBytes: null,
    source: "magnet",
  });
  assert.deepEqual(describeThunderLink(ed2kA), {
    kind: "ed2k",
    url: ed2kA,
    id: ed2kHash,
    displayName: "www.98T.la@300MIUM-1457_restored.mp4",
    sizeBytes: 5080043638,
    source: "ed2k",
  });
  assert.equal(describeThunderLink("not a download link"), null);
});

test("thunder:// 按 AA…ZZ 反向解码，并识别里面的磁力", () => {
  const parsed = parseThunderProtocolLink(thunderFor(magnetA));
  assert.equal(parsed.ok, true);
  assert.equal(parsed.magnetUrl, magnetA);
  assert.equal(parsed.ed2kUrl, null);
  assert.equal(decodeThunderProtocolUrl(thunderFor(magnetA)), magnetA);
});

test("thunder:// 里包 ed2k 也能识别", () => {
  const parsed = parseThunderProtocolLink(thunderFor(ed2kA));
  assert.equal(parsed.ok, true);
  assert.equal(parsed.magnetUrl, null);
  assert.equal(parsed.ed2kUrl, ed2kA);
  assert.equal(decodeThunderProtocolUrl(thunderFor(ed2kA)), ed2kA);
});

test("thunder:// 支持 URL-safe base64、缺 padding 与嵌套", () => {
  const standard = Buffer.from(`AA${magnetB}ZZ`, "utf8").toString("base64");
  const urlSafe = standard.replace(/\+/gu, "-").replace(/\//gu, "_").replace(/=+$/u, "");
  assert.equal(decodeThunderProtocolUrl(`thunder://${urlSafe}`), magnetB);

  const nestedPayload = Buffer.from(`AAthunder://${urlSafe}ZZ`, "utf8").toString("base64");
  assert.equal(decodeThunderProtocolUrl(`thunder://${nestedPayload}`), magnetB);
});

test("thunder:// 里不是下载地址时解码成功但不冒充链接", () => {
  const parsed = parseThunderProtocolLink(thunderFor("https://example.com/a.mp4"));
  assert.equal(parsed.ok, true);
  assert.equal(parsed.decodedUrl, "https://example.com/a.mp4");
  assert.equal(parsed.magnetUrl, null);
  assert.equal(parsed.ed2kUrl, null);
  assert.match(parsed.message ?? "", /不是磁力或 ed2k/);
});

test("无效 thunder:// 不静默当成关键词", () => {
  assert.equal(analyzeThunderLinks("thunder://not-valid-base64!!!").links.length, 0);
  assert.match(analyzeThunderLinks("thunder://not-valid-base64!!!").warnings[0] ?? "", /有效的迅雷链接/);
});

test("从整段文本里提取多条 thunder://", () => {
  const one = thunderFor(magnetA);
  const two = thunderFor(magnetB);
  const parsed = extractThunderProtocolLinksFromText(`分享：${one}\n${two}`);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].magnetUrl, magnetA);
  assert.equal(parsed[1].magnetUrl, magnetB);
});

test("混合文本保留出现顺序、按 kind + id 去重，thunder 解出的任务标记来源", () => {
  const result = analyzeThunderLinks(`${magnetA}\n${ed2kA}\n${thunderFor(magnetA)}\n${thunderFor(ed2kA)}`);
  assert.deepEqual(result.links.map((item) => `${item.kind}:${item.id}`), [
    `magnet:${magnetHash}`,
    `ed2k:${ed2kHash}`,
  ]);
  assert.deepEqual(result.links.map((item) => item.source), ["magnet", "ed2k"]);
  assert.deepEqual(result.warnings, []);
});

test("parseThunderLinks 是手动粘贴框用的纯候选列表", () => {
  const parsed = parseThunderLinks(`magnet 放在这里 ${magnetA}\n${ed2kA}`);
  assert.deepEqual(parsed.map((item) => item.kind), ["magnet", "ed2k"]);
});
