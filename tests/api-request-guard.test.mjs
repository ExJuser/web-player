import assert from "node:assert/strict";
import test from "node:test";

import {
  createAllowedApiHosts,
  evaluateApiRequestGuard,
  normalizeHostName,
  parseAllowedHostsExtra,
  splitHostHeader,
} from "../server/apiRequestGuard.mjs";

const allowedHosts = createAllowedApiHosts({
  hostname: "My-PC",
  interfaces: {
    Loopback: [{ address: "127.0.0.1", internal: true }, { address: "::1", internal: true }],
    Ethernet: [{ address: "192.168.1.20", internal: false }],
  },
  extraHosts: parseAllowedHostsExtra("media.local,  ,192.168.1.99"),
});

function guard(headers) {
  return evaluateApiRequestGuard({ headers, allowedHosts });
}

test("normalizes IPv6 host literals and case", () => {
  assert.equal(normalizeHostName("[::1]"), "::1");
  assert.equal(normalizeHostName("  LocalHost "), "localhost");
  assert.equal(normalizeHostName(null), "");
});

test("splits the Host header into hostname and port", () => {
  assert.deepEqual(splitHostHeader("127.0.0.1:3001"), { hostname: "127.0.0.1", port: "3001" });
  assert.deepEqual(splitHostHeader("[::1]:3001"), { hostname: "::1", port: "3001" });
  assert.deepEqual(splitHostHeader("my-pc"), { hostname: "my-pc", port: "" });
  assert.deepEqual(splitHostHeader(""), { hostname: "", port: "" });
});

test("trusts loopback, the machine hostname, interface addresses and explicit extras", () => {
  for (const host of ["localhost", "127.0.0.1", "::1", "my-pc", "my-pc.local", "192.168.1.20", "media.local", "192.168.1.99"]) {
    assert.equal(guard({ host: `${host}:3001` }).ok, true, host);
  }
});

test("rejects an untrusted Host (DNS rebinding)", () => {
  const result = guard({ host: "evil.example:3001" });
  assert.equal(result.ok, false);
  assert.equal(result.status, 403);
  assert.match(result.error, /evil\.example/);
});

test("rejects requests the browser marks as cross-site", () => {
  const result = guard({ host: "127.0.0.1:3001", origin: "http://127.0.0.1:3001", "sec-fetch-site": "cross-site" });
  assert.equal(result.ok, false);
  assert.match(result.error, /跨站/);
});

test("accepts same-origin browser requests", () => {
  assert.equal(guard({ host: "127.0.0.1:3001", origin: "http://127.0.0.1:3001", "sec-fetch-site": "same-origin" }).ok, true);
  assert.equal(guard({ host: "192.168.1.20:3001", origin: "http://192.168.1.20:3001", "sec-fetch-site": "same-origin" }).ok, true);
});

test("rejects another local port trying to drive the API", () => {
  const result = guard({ host: "127.0.0.1:3001", origin: "http://127.0.0.1:8080" });
  assert.equal(result.ok, false);
  assert.match(result.error, /跨源/);
});

test("rejects an Origin whose host differs from Host", () => {
  assert.equal(guard({ host: "127.0.0.1:3001", origin: "http://evil.example:3001" }).ok, false);
});

test("rejects opaque and unparsable origins", () => {
  assert.equal(guard({ host: "127.0.0.1:3001", origin: "null" }).ok, false);
  assert.equal(guard({ host: "127.0.0.1:3001", origin: "not a url" }).ok, false);
});

test("lets non-browser clients through when they send none of these headers", () => {
  assert.equal(guard({ "content-type": "application/json" }).ok, true);
  assert.equal(guard(undefined).ok, true);
  assert.equal(evaluateApiRequestGuard({ headers: {}, allowedHosts: [] }).ok, true);
});
