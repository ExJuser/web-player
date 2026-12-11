/**
 * 首页那行局域网地址的数据口：`GET /api/local-network`。
 *
 * 地址与端口都由服务端按真实监听算（见 server/localNetworkInfo.mjs），
 * 前端不自己拼 `location.host`——用 localhost 打开页面时那是回环地址，
 * 用局域网地址打开时才勉强对，而这里要的恰恰是"给别的设备用哪个地址"。
 */
import { fetchLocalJson } from "./localApiClient";

export const localNetworkEndpoint = "/api/local-network";

export type LocalNetworkAddress = {
  /** 网卡名（"以太网" / "WLAN"），只用于说明这是哪张卡。 */
  name: string;
  address: string;
  /** 带端口的完整地址；端口未知时是空串。 */
  url: string;
};

export type LocalNetworkInfo = {
  port: number | null;
  bindAddress: string;
  /** 服务端能否确定自己的监听地址；确定不了时不会断言"仅本机"。 */
  bindKnown: boolean;
  /** false 表示只绑了回环（`--local`），局域网里没人连得上。 */
  lanEnabled: boolean;
  localUrl: string;
  addresses: LocalNetworkAddress[];
  updatedAt: number;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function parseAddress(value: unknown): LocalNetworkAddress | null {
  if (!isRecord(value)) return null;
  const address = typeof value.address === "string" ? value.address : "";
  if (!address) return null;
  return {
    name: typeof value.name === "string" ? value.name : "",
    address,
    url: typeof value.url === "string" ? value.url : "",
  };
}

export function parseLocalNetworkInfo(value: unknown): LocalNetworkInfo | null {
  if (!isRecord(value)) return null;
  if (typeof value.lanEnabled !== "boolean") return null;
  const port = typeof value.port === "number" && Number.isInteger(value.port) ? value.port : null;
  const addresses = Array.isArray(value.addresses)
    ? value.addresses.map(parseAddress).filter((entry): entry is LocalNetworkAddress => entry !== null)
    : [];
  return {
    port,
    bindAddress: typeof value.bindAddress === "string" ? value.bindAddress : "",
    bindKnown: value.bindKnown === true,
    lanEnabled: value.lanEnabled,
    localUrl: typeof value.localUrl === "string" ? value.localUrl : "",
    addresses,
    updatedAt: typeof value.updatedAt === "number" ? value.updatedAt : 0,
  };
}

export async function fetchLocalNetworkInfo(signal?: AbortSignal): Promise<LocalNetworkInfo> {
  const payload = await fetchLocalJson<unknown>(localNetworkEndpoint, { signal });
  const info = parseLocalNetworkInfo(payload);
  if (!info) throw new Error("本地服务返回的局域网地址格式不认识。");
  return info;
}

/** 这行要显示的地址：有端口就带端口，一条一行；没有局域网地址时为空数组。 */
export function localNetworkUrls(info: LocalNetworkInfo): string[] {
  return info.addresses
    .map((entry) => entry.url || entry.address)
    .filter((url) => Boolean(url));
}
