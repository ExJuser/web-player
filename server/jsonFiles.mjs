import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";

/**
 * config / index / 缓存这类小 JSON 文件的读写（审计文档 B-2 / D-B10）。
 *
 * 两个口径：
 * - 写：**先写临时文件再 rename**。就地覆盖在断电、并发写、进程被杀时会留下半个 JSON，
 *   而 `config/app.json` 一旦损坏就等于媒体库配置丢失。
 * - 读：只有"文件不存在"才静默回落成调用方给的默认值。权限/占用/IO 故障要抛出去，
 *   不能让调用方以为"本来就没有数据"；内容损坏则把坏文件挪到一边（`.corrupt-<时间戳>`）
 *   再回退，既不让界面炸掉，也不会被下一次写入静默覆盖掉现场。
 */

export async function readJsonFile(filePath, fallback) {
  let text;
  try {
    text = await readFile(filePath, "utf8");
  } catch (error) {
    // 首次运行时文件本来就不存在：这是正常路径。
    if (error?.code === "ENOENT") return fallback;
    throw error;
  }

  try {
    return JSON.parse(text);
  } catch {
    // 把损坏的现场留档：下一次写入会用新内容覆盖这个路径，现场否则就永远消失了。
    await rename(filePath, `${filePath}.corrupt-${Date.now()}`).catch(() => undefined);
    return fallback;
  }
}

export async function writeJsonFile(filePath, payload) {
  await mkdir(path.dirname(filePath), { recursive: true });
  // 临时文件与目标同目录：跨设备 rename 会退化成复制，同目录才能保证原子替换。
  const temporaryPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(temporaryPath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
  await rename(temporaryPath, filePath);
}
