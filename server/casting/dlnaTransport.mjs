import { XMLParser } from "fast-xml-parser";

const parser = new XMLParser({ ignoreAttributes: false, removeNSPrefix: true, processEntities: false, trimValues: true });

export function escapeXml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

export function formatDlnaTime(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const remaining = total % 60;
  return [hours, minutes, remaining].map((value) => String(value).padStart(2, "0")).join(":");
}

export function parseDlnaTime(value) {
  const match = /^(\d+):(\d{2}):(\d{2})(?:\.\d+)?$/.exec(String(value || "").trim());
  if (!match) return 0;
  return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
}

export function formatDlnaPlaybackRate(value) {
  const playbackRate = Number(value);
  if (!Number.isFinite(playbackRate) || playbackRate <= 0) return "1";
  if (Number.isInteger(playbackRate)) return String(playbackRate);
  const decimal = playbackRate.toFixed(3).replace(/0+$/, "");
  const decimalPlaces = decimal.length - decimal.indexOf(".") - 1;
  let numerator = Math.round(playbackRate * (10 ** decimalPlaces));
  let denominator = 10 ** decimalPlaces;
  let left = numerator;
  let right = denominator;
  while (right) [left, right] = [right, left % right];
  numerator /= left;
  denominator /= left;
  return `${numerator}/${denominator}`;
}

export function parseDlnaPlaybackRate(value) {
  const text = String(value ?? "").trim();
  const match = /^(\d+)(?:\/(\d+))?$/.exec(text);
  if (!match) return null;
  const denominator = Number(match[2] ?? 1);
  if (!denominator) return null;
  const playbackRate = Number(match[1]) / denominator;
  return Number.isFinite(playbackRate) && playbackRate > 0 ? playbackRate : null;
}

function createEnvelope(serviceType, action, args) {
  const argumentsXml = Object.entries(args).map(([name, value]) => `<${name}>${escapeXml(value)}</${name}>`).join("");
  return `<?xml version="1.0" encoding="utf-8"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body><u:${action} xmlns:u="${escapeXml(serviceType)}">${argumentsXml}</u:${action}></s:Body></s:Envelope>`;
}

function findObjectByKey(value, key) {
  if (!value || typeof value !== "object") return null;
  if (Object.hasOwn(value, key)) return value[key];
  for (const child of Object.values(value)) {
    const match = findObjectByKey(child, key);
    if (match !== null) return match;
  }
  return null;
}

export async function callDlnaAction(service, action, args, options = {}) {
  const maxBytes = options.maxBytes ?? 512 * 1024;
  const response = await (options.fetch ?? fetch)(service.controlUrl, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(options.timeoutMs ?? 3500),
    headers: {
      "Content-Type": 'text/xml; charset="utf-8"',
      SOAPAction: `"${service.serviceType}#${action}"`,
    },
    body: createEnvelope(service.serviceType, action, args),
  });
  const declaredLength = Number(response.headers.get("content-length"));
  if (declaredLength > maxBytes) throw new Error("DLNA 响应过大。");
  const buffer = await response.arrayBuffer();
  if (buffer.byteLength > maxBytes) throw new Error("DLNA 响应过大。");
  const text = new TextDecoder().decode(buffer);
  const document = text ? parser.parse(text) : {};
  if (!response.ok) {
    const code = findObjectByKey(document, "errorCode");
    const description = findObjectByKey(document, "errorDescription");
    const error = new Error(description ? `${description} (${code || response.status})` : `DLNA 命令失败 (${code || response.status})。`);
    error.code = String(code || response.status);
    throw error;
  }
  return findObjectByKey(document, `${action}Response`) ?? {};
}

export function createDidlLite({ title, url, contentType, durationSeconds }) {
  const duration = Number.isFinite(durationSeconds) && durationSeconds > 0 ? ` duration="${formatDlnaTime(durationSeconds)}"` : "";
  return `<DIDL-Lite xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/"><item id="0" parentID="0" restricted="1"><dc:title>${escapeXml(title)}</dc:title><upnp:class>object.item.videoItem</upnp:class><res protocolInfo="http-get:*:${escapeXml(contentType)}:*"${duration}>${escapeXml(url)}</res></item></DIDL-Lite>`;
}

export function createDlnaTransport(device, options = {}) {
  const action = (name, args) => callDlnaAction(device.avTransport, name, { InstanceID: 0, ...args }, options);
  return {
    setMedia: ({ title, url, contentType, durationSeconds }) => action("SetAVTransportURI", {
      CurrentURI: url,
      CurrentURIMetaData: createDidlLite({ title, url, contentType, durationSeconds }),
    }),
    play: (playbackRate = 1) => action("Play", { Speed: formatDlnaPlaybackRate(playbackRate) }),
    pause: () => action("Pause", {}),
    stop: () => action("Stop", {}),
    seek: (time) => action("Seek", { Unit: "REL_TIME", Target: formatDlnaTime(time) }),
    async getStatus() {
      const response = await action("GetTransportInfo", {});
      return String(response.CurrentTransportState || "UNKNOWN");
    },
    async getPlaybackRate() {
      const response = await action("GetTransportInfo", {});
      return parseDlnaPlaybackRate(response.CurrentSpeed);
    },
    async getPosition() {
      const response = await action("GetPositionInfo", {});
      return {
        currentTime: parseDlnaTime(response.RelTime || response.AbsTime),
        duration: parseDlnaTime(response.TrackDuration),
      };
    },
    async getVolume() {
      if (!device.renderingControl) return null;
      const response = await callDlnaAction(device.renderingControl, "GetVolume", { InstanceID: 0, Channel: "Master" }, options);
      const value = Number(response.CurrentVolume);
      return Number.isFinite(value) ? Math.max(0, Math.min(1, value / 100)) : null;
    },
    async setVolume(volume) {
      if (!device.renderingControl) throw new Error("设备不支持音量控制。");
      return callDlnaAction(device.renderingControl, "SetVolume", {
        InstanceID: 0,
        Channel: "Master",
        DesiredVolume: Math.round(Math.max(0, Math.min(1, volume)) * 100),
      }, options);
    },
  };
}
