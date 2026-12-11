/**
 * 首页那行"局域网地址"的口径：本机有哪些局域网 IPv4、服务实际监听在哪个端口、
 * 以及这次服务是不是只绑了回环（`--local` 就是这种）。
 *
 * 为什么要单独成模块：网址是给人抄的，抄错一次就成了"怎么连不上"。
 * 所以这里一律按实际监听的 socket 算，不按 config/app.json 里写的端口猜——
 * 端口被占用或换过时，配置里的 3001 会给出一个根本连不上的地址。
 * 地址过滤复用 server/casting/networkInterfaces.mjs 这一份网段判定，不另写一套。
 */
import { isLocalNetworkIpv4, selectDefaultLocalAddress } from "./casting/networkInterfaces.mjs";

const LOOPBACK_BIND_HOSTS = new Set(["localhost", "::1", "::ffff:127.0.0.1", "0:0:0:0:0:0:0:1", "[::1]"]);

/** 去掉 IPv4-mapped IPv6 前缀与首尾空白：`::ffff:192.168.1.7` 和 `192.168.1.7` 是同一台机器的同一张网卡。 */
export function normalizeHostAddress(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return "";
  return raw.startsWith("::ffff:") ? raw.slice("::ffff:".length) : raw;
}

/** 对端是不是本机（控制接口只认本机来源；与 standaloneServer 原来的私有实现同一口径）。 */
export function isLoopbackAddress(value) {
  const host = normalizeHostAddress(value);
  return host === "127.0.0.1" || host === "::1";
}

/**
 * 只绑了回环地址时，局域网里没有任何人能连上。
 * `0.0.0.0` / `::` / 空串都表示"所有网卡"，不算回环。
 */
export function isLoopbackBindAddress(value) {
  const host = normalizeHostAddress(value).toLowerCase();
  return LOOPBACK_BIND_HOSTS.has(host) || host === "127.0.0.1";
}

function normalizePort(value) {
  const port = Number(value);
  return Number.isInteger(port) && port > 0 && port < 65536 ? port : null;
}

function toUrl(host, port) {
  return port ? `http://${host}:${port}` : `http://${host}`;
}

/**
 * 所有局域网 IPv4，首选地址排最前：192.168 优先、其次 10、再次 172，
 * 排序口径直接借 selectDefaultLocalAddress，避免和投屏那边各排一套。
 */
export function listLanIpv4Addresses(interfaces = {}) {
  const preferred = selectDefaultLocalAddress(interfaces);
  const seen = new Set();
  const addresses = [];
  for (const [name, entries] of Object.entries(interfaces ?? {})) {
    for (const entry of entries ?? []) {
      if (!entry || entry.internal) continue;
      if (entry.family !== "IPv4" && entry.family !== 4) continue;
      const address = normalizeHostAddress(entry.address);
      if (!isLocalNetworkIpv4(address) || seen.has(address)) continue;
      // 169.254/16 是 DHCP 没拿到地址时的自动配置段，抄给别人也连不上；这行是给"能用"的地址。
      if (address.startsWith("169.254.")) continue;
      seen.add(address);
      addresses.push({ name, address });
    }
  }
  const isPreferred = (address) => address === preferred;
  addresses.sort((left, right) => Number(isPreferred(right.address)) - Number(isPreferred(left.address))
    || left.address.localeCompare(right.address));
  return addresses;
}

/**
 * 监听地址未知时的兜底：只能凭这一次连接自己的证据判断。
 * 来源地址不是回环 → 这台机器确实在对局域网服务，本端地址就是那个对外网卡。
 * 来源是回环 → 判断不了，返回空串（宁可乐观地列出地址，也不假装"仅本机"）。
 */
export function resolveBindAddress({ explicitBindHost = "", serverAddress = null, remoteAddress = "", localAddress = "" } = {}) {
  const explicit = normalizeHostAddress(explicitBindHost);
  if (explicit) return explicit;
  const fromServer = normalizeHostAddress(typeof serverAddress === "string" ? serverAddress : serverAddress?.address);
  if (fromServer) return fromServer;
  const peer = normalizeHostAddress(remoteAddress);
  if (peer && !isLoopbackAddress(peer)) return normalizeHostAddress(localAddress);
  return "";
}

/**
 * @param {object} input
 * @param {object} input.interfaces os.networkInterfaces() 的结果
 * @param {number|string|null} input.port 实际监听端口（request.socket.localPort）
 * @param {string} input.bindAddress 监听地址；空串表示未知
 */
export function buildLocalNetworkInfo({ interfaces = {}, port = null, bindAddress = "" } = {}) {
  const safePort = normalizePort(port);
  const bind = normalizeHostAddress(bindAddress);
  const bindKnown = bind !== "";
  // 监听地址未知时不做"仅本机"的断言：这一行是给人抄地址用的，
  // 谎称只有本机能访问比多列一个地址更容易造成"连不上"的困惑。
  const lanEnabled = bindKnown ? !isLoopbackBindAddress(bind) : true;
  const addresses = lanEnabled
    ? listLanIpv4Addresses(interfaces).map((entry) => ({ ...entry, url: toUrl(entry.address, safePort) }))
    : [];
  return {
    port: safePort,
    bindAddress: bind,
    bindKnown,
    lanEnabled,
    localUrl: toUrl("127.0.0.1", safePort),
    addresses,
    updatedAt: Date.now(),
  };
}
