import { fetchLocalJson } from "./localApiClient";
import type { LadaCapabilities } from "./ladaPreferences";

/**
 * lada 能力探测（设备 / 预设 / 默认值）。
 *
 * 单独一个模块而不是塞进 `ladaPreferences.ts`：那边是纯偏好逻辑，被 `tests/lada-restoration.test.mjs`
 * 直接 import 进 node 测试加载器——给它加上 `localApiClient` 依赖会让那个测试连模块都解析不了。
 * 接口形状收在这里，App 不再自己 `fetchJson`（审计文档 F-3）。
 */
export function loadLadaCapabilities() {
  return fetchLocalJson<LadaCapabilities>("/api/media/lada/options");
}
