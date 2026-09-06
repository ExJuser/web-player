import { isIP } from "node:net";
import { XMLParser } from "fast-xml-parser";
import { isLocalNetworkIpv4 } from "./networkInterfaces.mjs";

const parser = new XMLParser({
  ignoreAttributes: false,
  removeNSPrefix: true,
  processEntities: false,
  trimValues: true,
});

function asArray(value) {
  return value === undefined || value === null ? [] : Array.isArray(value) ? value : [value];
}

function findMediaRenderer(device) {
  if (!device || typeof device !== "object") return null;
  if (String(device.deviceType || "").includes(":device:MediaRenderer:")) return device;
  for (const child of asArray(device.deviceList?.device)) {
    const match = findMediaRenderer(child);
    if (match) return match;
  }
  return null;
}

function findService(device, name) {
  return asArray(device?.serviceList?.service).find((service) =>
    String(service?.serviceType || "").includes(`:service:${name}:`),
  ) ?? null;
}

function normalizeDiscoveredUrl(value, baseUrl, expectedAddress) {
  const url = new URL(String(value || ""), baseUrl);
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("设备地址协议不受支持。");
  if (isIP(url.hostname) !== 4 || !isLocalNetworkIpv4(url.hostname)) throw new Error("设备地址不在受支持的局域网内。");
  if (expectedAddress && url.hostname !== expectedAddress) throw new Error("设备描述地址与 SSDP 响应地址不一致。");
  return url;
}

export function parseDlnaDeviceDescription(xml, location, responseAddress) {
  const locationUrl = normalizeDiscoveredUrl(location, location, responseAddress);
  const document = parser.parse(xml);
  const renderer = findMediaRenderer(document?.root?.device);
  if (!renderer) throw new Error("设备描述中缺少 MediaRenderer。");
  const avTransport = findService(renderer, "AVTransport");
  if (!avTransport?.controlURL || !avTransport?.serviceType) throw new Error("设备不支持 AVTransport。");
  const renderingControl = findService(renderer, "RenderingControl");
  const connectionManager = findService(renderer, "ConnectionManager");
  const resolveControl = (service) => service
    ? {
        serviceType: String(service.serviceType),
        controlUrl: normalizeDiscoveredUrl(service.controlURL, locationUrl, responseAddress).href,
      }
    : null;

  return {
    id: String(renderer.UDN || "").trim(),
    name: String(renderer.friendlyName || "未命名设备").trim(),
    modelName: String(renderer.modelName || "").trim(),
    address: responseAddress,
    location: locationUrl.href,
    avTransport: resolveControl(avTransport),
    renderingControl: resolveControl(renderingControl),
    connectionManager: resolveControl(connectionManager),
  };
}

export async function fetchDlnaDeviceDescription(location, responseAddress, options = {}) {
  const maxBytes = options.maxBytes ?? 512 * 1024;
  const timeoutMs = options.timeoutMs ?? 3000;
  const safeUrl = normalizeDiscoveredUrl(location, location, responseAddress);
  const response = await (options.fetch ?? fetch)(safeUrl, {
    redirect: "error",
    signal: AbortSignal.timeout(timeoutMs),
    headers: { Accept: "application/xml, text/xml" },
  });
  if (!response.ok) throw new Error(`读取设备描述失败 (${response.status})。`);
  const declaredLength = Number(response.headers.get("content-length"));
  if (declaredLength > maxBytes) throw new Error("设备描述过大。");
  const buffer = await response.arrayBuffer();
  if (buffer.byteLength > maxBytes) throw new Error("设备描述过大。");
  return parseDlnaDeviceDescription(new TextDecoder().decode(buffer), safeUrl.href, responseAddress);
}
