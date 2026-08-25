// 打印本机所有非内部 IPv4 地址（每行一个），供 start.cmd 展示局域网访问地址。
import os from "node:os";

const addrs = [];
for (const [name, ifaces] of Object.entries(os.networkInterfaces())) {
  for (const iface of ifaces ?? []) {
    if (iface.family === "IPv4" && !iface.internal) {
      addrs.push(iface.address);
    }
  }
}

process.stdout.write(addrs.join("\n"));
