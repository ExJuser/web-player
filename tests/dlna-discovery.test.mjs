import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";

import { discoverDlnaDevices, parseSsdpHeaders, parseSsdpMaxAge } from "../server/casting/dlnaDiscovery.mjs";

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

test("sends discovery from each local network interface", async () => {
  const boundAddresses = [];
  class FakeSocket extends EventEmitter {
    bind(_port, address, callback) {
      this.address = address;
      boundAddresses.push(address);
      callback();
    }

    setMulticastInterface(address) {
      assert.equal(address, this.address);
    }

    send(_message, _port, _address, callback) {
      callback(this.address === "10.0.0.2" ? new Error("unreachable") : null);
      if (this.address !== "192.168.5.3") return;
      queueMicrotask(() => this.emit("message", Buffer.from([
        "HTTP/1.1 200 OK",
        "LOCATION: http://192.168.5.5:1716/",
        "Cache-Control: max-age=1800",
        "USN: uuid:xgimi::urn:schemas-upnp-org:device:MediaRenderer:1",
        "",
      ].join("\r\n")), { address: "192.168.5.5" }));
    }

    close() {}
  }

  const devices = await discoverDlnaDevices({
    timeoutMs: 20,
    localAddresses: ["10.0.0.2", "192.168.5.3"],
    createSocket: () => new FakeSocket(),
    fetchDescription: async (location, responseAddress) => ({
      id: "uuid:xgimi",
      name: "极米投影仪",
      location,
      address: responseAddress,
    }),
  });

  assert.deepEqual(boundAddresses, ["10.0.0.2", "192.168.5.3"]);
  assert.equal(devices.length, 1);
  assert.equal(devices[0].address, "192.168.5.5");
});
