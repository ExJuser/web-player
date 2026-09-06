import { isIP } from "node:net";
import { networkInterfaces } from "node:os";

function ipv4ToInteger(address) {
  return address.split(".").reduce((value, part) => ((value << 8) | Number(part)) >>> 0, 0);
}

export function isLocalNetworkIpv4(address) {
  if (isIP(address) !== 4) return false;
  const [first, second] = address.split(".").map(Number);
  return (
    first === 10
    || (first === 172 && second >= 16 && second <= 31)
    || (first === 192 && second === 168)
    || (first === 169 && second === 254)
  );
}

function prefixLength(netmask) {
  return netmask.split(".").reduce((total, part) => {
    let value = Number(part);
    let bits = 0;
    while (value) {
      bits += value & 1;
      value >>>= 1;
    }
    return total + bits;
  }, 0);
}

export function selectLocalAddressForRemote(remoteAddress, interfaces = networkInterfaces()) {
  if (!isLocalNetworkIpv4(remoteAddress)) return null;
  const remote = ipv4ToInteger(remoteAddress);
  const candidates = Object.values(interfaces)
    .flatMap((entries) => entries ?? [])
    .filter((entry) => entry.family === "IPv4" && !entry.internal && isLocalNetworkIpv4(entry.address))
    .filter((entry) => {
      const mask = ipv4ToInteger(entry.netmask);
      return (ipv4ToInteger(entry.address) & mask) === (remote & mask);
    })
    .sort((left, right) => prefixLength(right.netmask) - prefixLength(left.netmask));
  return candidates[0]?.address ?? null;
}

export function selectDefaultLocalAddress(interfaces = networkInterfaces()) {
  const candidates = Object.values(interfaces)
    .flatMap((entries) => entries ?? [])
    .filter((entry) => entry.family === "IPv4" && !entry.internal && isLocalNetworkIpv4(entry.address));
  candidates.sort((left, right) => {
    const score = (address) => address.startsWith("192.168.") ? 3 : address.startsWith("10.") ? 2 : address.startsWith("172.") ? 1 : 0;
    return score(right.address) - score(left.address);
  });
  return candidates[0]?.address ?? null;
}
