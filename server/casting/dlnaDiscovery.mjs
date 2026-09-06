import dgram from "node:dgram";
import { fetchDlnaDeviceDescription } from "./dlnaDeviceDescription.mjs";

const multicastAddress = "239.255.255.250";
const multicastPort = 1900;
const searchTarget = "urn:schemas-upnp-org:device:MediaRenderer:1";

export function parseSsdpHeaders(message) {
  const lines = String(message || "").split(/\r?\n/);
  const startLine = lines.shift()?.trim() ?? "";
  const headers = {};
  for (const line of lines) {
    const separator = line.indexOf(":");
    if (separator <= 0) continue;
    headers[line.slice(0, separator).trim().toLowerCase()] = line.slice(separator + 1).trim();
  }
  return { startLine, headers };
}

export function parseSsdpMaxAge(value, fallbackSeconds = 1800) {
  const match = /(?:^|,)\s*max-age\s*=\s*(\d+)/i.exec(String(value || ""));
  return match ? Math.max(1, Number(match[1])) : fallbackSeconds;
}

function createSearchMessage() {
  return Buffer.from([
    "M-SEARCH * HTTP/1.1",
    `HOST: ${multicastAddress}:${multicastPort}`,
    'MAN: "ssdp:discover"',
    "MX: 2",
    `ST: ${searchTarget}`,
    "",
    "",
  ].join("\r\n"));
}

export async function discoverDlnaDevices(options = {}) {
  const timeoutMs = options.timeoutMs ?? 2500;
  const maxDevices = options.maxDevices ?? 32;
  const socket = (options.createSocket ?? dgram.createSocket)("udp4");
  const responses = new Map();

  await new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, timeoutMs);
    const finishWithError = (error) => {
      clearTimeout(timer);
      reject(error);
    };
    socket.once("error", finishWithError);
    socket.on("message", (message, remote) => {
      if (message.length > 64 * 1024 || responses.size >= maxDevices) return;
      const { startLine, headers } = parseSsdpHeaders(message.toString("utf8"));
      if (!/^HTTP\/1\.[01]\s+200\b/i.test(startLine) || !headers.location) return;
      const key = headers.usn || `${remote.address}|${headers.location}`;
      responses.set(key, {
        location: headers.location,
        responseAddress: remote.address,
        expiresAt: Date.now() + parseSsdpMaxAge(headers["cache-control"]) * 1000,
      });
    });
    socket.bind(0, () => {
      socket.send(createSearchMessage(), multicastPort, multicastAddress, (error) => {
        if (error) finishWithError(error);
      });
    });
  }).finally(() => socket.close());

  const fetchDescription = options.fetchDescription ?? fetchDlnaDeviceDescription;
  const settled = await Promise.allSettled(Array.from(responses.values()).map(async (candidate) => ({
    ...(await fetchDescription(candidate.location, candidate.responseAddress)),
    expiresAt: candidate.expiresAt,
  })));
  const devices = new Map();
  for (const result of settled) {
    if (result.status !== "fulfilled" || !result.value.id) continue;
    devices.set(result.value.id, result.value);
  }
  return Array.from(devices.values());
}
