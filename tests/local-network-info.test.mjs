// server/localNetworkInfo.mjs 的单测：首页那行局域网地址的口径。
// 全部用假的 networkInterfaces() 结果驱动，不依赖跑测试这台机器的网卡。
import assert from "node:assert/strict";
import test from "node:test";

import {
  buildLocalNetworkInfo,
  isLoopbackAddress,
  isLoopbackBindAddress,
  listLanIpv4Addresses,
  normalizeHostAddress,
  resolveBindAddress,
} from "../server/localNetworkInfo.mjs";

const interfaces = {
  "以太网": [
    { address: "192.168.1.24", netmask: "255.255.255.0", family: "IPv4", internal: false },
    { address: "fe80::1234", netmask: "ffff:ffff:ffff:ffff::", family: "IPv6", internal: false },
  ],
  WLAN: [
    { address: "10.0.0.7", netmask: "255.0.0.0", family: "IPv4", internal: false },
    // 同一张卡重复上报同一个地址时只列一次。
    { address: "10.0.0.7", netmask: "255.0.0.0", family: "IPv4", internal: false },
  ],
  "vEthernet (WSL)": [
    { address: "172.20.16.1", netmask: "255.255.240.0", family: "IPv4", internal: false },
    { address: "127.0.0.1", netmask: "255.0.0.0", family: "IPv4", internal: true },
    { address: "::1", netmask: "ffff:ffff:ffff:ffff::", family: "IPv6", internal: true },
    { address: "203.0.113.9", netmask: "255.255.255.0", family: "IPv4", internal: false },
  ],
  "本地连接* 3": [
    { address: "169.254.10.3", netmask: "255.255.0.0", family: "IPv4", internal: false },
  ],
};

test("normalizeHostAddress strips the IPv4-mapped IPv6 prefix", () => {
  assert.equal(normalizeHostAddress("::ffff:192.168.1.24"), "192.168.1.24");
  assert.equal(normalizeHostAddress("  192.168.1.24 "), "192.168.1.24");
  assert.equal(normalizeHostAddress(null), "");
});

test("listLanIpv4Addresses keeps LAN IPv4 only, deduped, preferred first", () => {
  const addresses = listLanIpv4Addresses(interfaces);
  assert.deepEqual(addresses.map((entry) => entry.address), ["192.168.1.24", "10.0.0.7", "172.20.16.1"]);
  assert.equal(addresses[0].name, "以太网");
  // 回环、公网地址、IPv6、DHCP 失败时的 169.254 段一律不出现在这行要抄的地址里。
  const listed = new Set(addresses.map((entry) => entry.address));
  for (const excluded of ["127.0.0.1", "::1", "fe80::1234", "203.0.113.9", "169.254.10.3"]) {
    assert.equal(listed.has(excluded), false, `${excluded} 不该出现在局域网地址里`);
  }
});

test("isLoopbackBindAddress tells 0.0.0.0 apart from loopback hosts", () => {
  for (const host of ["127.0.0.1", "::1", "::ffff:127.0.0.1", "localhost"]) {
    assert.equal(isLoopbackBindAddress(host), true, host);
  }
  for (const host of ["0.0.0.0", "::", "", "192.168.1.24"]) {
    assert.equal(isLoopbackBindAddress(host), false, host);
  }
});

test("isLoopbackAddress treats mapped loopback as local", () => {
  assert.equal(isLoopbackAddress("::ffff:127.0.0.1"), true);
  assert.equal(isLoopbackAddress("127.0.0.1"), true);
  assert.equal(isLoopbackAddress("192.168.1.24"), false);
});

test("buildLocalNetworkInfo lists LAN urls with the real port when bound to all interfaces", () => {
  const info = buildLocalNetworkInfo({ interfaces, port: 3001, bindAddress: "0.0.0.0" });
  assert.equal(info.port, 3001);
  assert.equal(info.lanEnabled, true);
  assert.equal(info.bindKnown, true);
  assert.equal(info.localUrl, "http://127.0.0.1:3001");
  assert.deepEqual(info.addresses.map((entry) => entry.url), [
    "http://192.168.1.24:3001",
    "http://10.0.0.7:3001",
    "http://172.20.16.1:3001",
  ]);
});

test("buildLocalNetworkInfo says 仅本机 when bound to loopback (--local)", () => {
  const info = buildLocalNetworkInfo({ interfaces, port: 3001, bindAddress: "127.0.0.1" });
  assert.equal(info.lanEnabled, false);
  assert.equal(info.bindKnown, true);
  assert.deepEqual(info.addresses, []);
  // 一行都连不上还列地址只会误导：只留本机可用地址。
  assert.equal(info.localUrl, "http://127.0.0.1:3001");
});

test("buildLocalNetworkInfo does not claim 仅本机 when the bind address is unknown", () => {
  const info = buildLocalNetworkInfo({ interfaces, port: 5173, bindAddress: "" });
  assert.equal(info.bindKnown, false);
  assert.equal(info.lanEnabled, true);
  assert.equal(info.addresses.length, 3);
});

test("buildLocalNetworkInfo normalizes ports and refuses nonsense ones", () => {
  const fromString = buildLocalNetworkInfo({ interfaces, port: "3001", bindAddress: "0.0.0.0" });
  assert.equal(fromString.port, 3001);
  assert.equal(fromString.addresses[0].url, "http://192.168.1.24:3001");

  for (const port of [0, -1, 70000, "abc", null, undefined]) {
    const info = buildLocalNetworkInfo({ interfaces, port, bindAddress: "0.0.0.0" });
    assert.equal(info.port, null, String(port));
    // 端口未知时宁可不给 URL：抄一个少端口的地址一样连不上。
    assert.equal(info.addresses[0].url, "http://192.168.1.24");
    assert.equal(info.localUrl, "http://127.0.0.1");
  }
});

test("resolveBindAddress prefers explicit bind host, then the listening socket", () => {
  assert.equal(resolveBindAddress({ explicitBindHost: "0.0.0.0", serverAddress: { address: "127.0.0.1" } }), "0.0.0.0");
  assert.equal(resolveBindAddress({ serverAddress: { address: "::", family: "IPv6", port: 3001 } }), "::");
  assert.equal(resolveBindAddress({ serverAddress: { address: "::ffff:127.0.0.1" } }), "127.0.0.1");
  // 两者都没有时只能凭连接证据：来源不是回环说明确实在对局域网服务。
  assert.equal(
    resolveBindAddress({ remoteAddress: "192.168.1.30", localAddress: "192.168.1.24" }),
    "192.168.1.24",
  );
  // 来源是回环时判断不了，不瞎猜成"仅本机"。
  assert.equal(resolveBindAddress({ remoteAddress: "127.0.0.1", localAddress: "127.0.0.1" }), "");
  assert.equal(resolveBindAddress({}), "");
});
