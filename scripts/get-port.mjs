// 读取 config/app.json 里的 server.port 并打印到 stdout（供 start.cmd 使用）。
// 独立成脚本是为了避免在批处理 for /f 中内嵌含单引号的 node 表达式导致解析错误。
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const cfgPath = path.join(root, "config", "app.json");

let port = "3001";
try {
  const cfg = JSON.parse(await readFile(cfgPath, "utf8"));
  const p = cfg?.server?.port;
  if (Number.isInteger(p) && p > 0 && p < 65536) {
    port = String(p);
  }
} catch {
  // 读取/解析失败时回退默认端口 3001
}

process.stdout.write(port);
