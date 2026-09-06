import assert from "node:assert/strict";
import test from "node:test";

import { isLocalNetworkIpv4, selectDefaultLocalAddress, selectLocalAddressForRemote } from "../server/casting/networkInterfaces.mjs";

test("recognizes supported local IPv4 ranges", () => {
  assert.equal(isLocalNetworkIpv4("192.168.1.20"), true);
  assert.equal(isLocalNetworkIpv4("10.0.0.4"), true);
  assert.equal(isLocalNetworkIpv4("172.16.4.2"), true);
  assert.equal(isLocalNetworkIpv4("169.254.2.3"), true);
  assert.equal(isLocalNetworkIpv4("8.8.8.8"), false);
});

test("selects a default private interface for browser-native casting", () => {
  const interfaces = {
    vpn: [{ family: "IPv4", internal: false, address: "172.20.0.2", netmask: "255.255.0.0" }],
    lan: [{ family: "IPv4", internal: false, address: "192.168.1.9", netmask: "255.255.255.0" }],
  };
  assert.equal(selectDefaultLocalAddress(interfaces), "192.168.1.9");
});

test("selects the most specific local interface on the receiver subnet", () => {
  const interfaces = {
    broad: [{ family: "IPv4", internal: false, address: "192.168.0.2", netmask: "255.255.0.0" }],
    narrow: [{ family: "IPv4", internal: false, address: "192.168.1.9", netmask: "255.255.255.0" }],
    loopback: [{ family: "IPv4", internal: true, address: "127.0.0.1", netmask: "255.0.0.0" }],
  };
  assert.equal(selectLocalAddressForRemote("192.168.1.25", interfaces), "192.168.1.9");
  assert.equal(selectLocalAddressForRemote("10.0.0.2", interfaces), null);
});
