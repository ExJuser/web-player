import assert from "node:assert/strict";
import test from "node:test";

import { parseDlnaDeviceDescription } from "../server/casting/dlnaDeviceDescription.mjs";

const description = `<?xml version="1.0"?>
<root xmlns="urn:schemas-upnp-org:device-1-0">
  <device>
    <deviceType>urn:schemas-upnp-org:device:MediaRenderer:1</deviceType>
    <friendlyName>客厅电视</friendlyName>
    <modelName>Example TV</modelName>
    <UDN>uuid:example-tv</UDN>
    <serviceList>
      <service>
        <serviceType>urn:schemas-upnp-org:service:AVTransport:1</serviceType>
        <controlURL>/upnp/control/avtransport</controlURL>
      </service>
      <service>
        <serviceType>urn:schemas-upnp-org:service:RenderingControl:1</serviceType>
        <controlURL>/upnp/control/rendering</controlURL>
      </service>
    </serviceList>
  </device>
</root>`;

test("extracts renderer identity and resolves service URLs", () => {
  const device = parseDlnaDeviceDescription(description, "http://192.168.1.20:1400/device.xml", "192.168.1.20");
  assert.equal(device.id, "uuid:example-tv");
  assert.equal(device.name, "客厅电视");
  assert.equal(device.avTransport.controlUrl, "http://192.168.1.20:1400/upnp/control/avtransport");
  assert.equal(device.renderingControl.controlUrl, "http://192.168.1.20:1400/upnp/control/rendering");
});

test("rejects device descriptions that redirect control to another host", () => {
  const poisoned = description.replace("/upnp/control/avtransport", "http://192.168.1.99/control");
  assert.throws(
    () => parseDlnaDeviceDescription(poisoned, "http://192.168.1.20/device.xml", "192.168.1.20"),
    /不一致/,
  );
});
