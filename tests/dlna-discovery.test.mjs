import assert from "node:assert/strict";
import test from "node:test";

import { parseSsdpHeaders, parseSsdpMaxAge } from "../server/casting/dlnaDiscovery.mjs";

test("parses SSDP response headers case-insensitively", () => {
  const parsed = parseSsdpHeaders([
    "HTTP/1.1 200 OK",
    "LOCATION: http://192.168.1.20/device.xml",
    "Cache-Control: max-age=120",
    "USN: uuid:tv::urn:schemas-upnp-org:device:MediaRenderer:1",
    "",
  ].join("\r\n"));
  assert.equal(parsed.startLine, "HTTP/1.1 200 OK");
  assert.equal(parsed.headers.location, "http://192.168.1.20/device.xml");
  assert.equal(parsed.headers.usn.startsWith("uuid:tv"), true);
  assert.equal(parseSsdpMaxAge(parsed.headers["cache-control"]), 120);
  assert.equal(parseSsdpMaxAge("public"), 1800);
});
