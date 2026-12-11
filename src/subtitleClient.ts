import { fetchLocalJson } from "./localApiClient";
import type { SubtitleItem } from "./playerTypes";

/**
 * 字幕相关的接口调用（审计文档 F-3：App 原先自己 `fetchJson` 拼 body）。
 *
 * 单独一个模块而不是放进 `subtitleMedia.ts`：那边是纯媒体逻辑，被 `tests/subtitle-media.test.mjs`
 * 直接 import 进 node 测试加载器，而那个加载器不解析无扩展名的相对导入
 * （给它加 `./localApiClient` 会让测试连模块都加载不了）。接口形状收在这里。
 */
export async function fetchTranslatedSubtitle(input: { rootId: string; relativePath: string }) {
  const result = await fetchLocalJson<{ subtitle: SubtitleItem | null }>("/api/subtitles/translated", {
    method: "POST",
    body: JSON.stringify(input),
  });
  return result.subtitle;
}

export async function fetchMatchingSubtitles(input: { rootId: string; relativePath: string }) {
  const result = await fetchLocalJson<{ subtitles: SubtitleItem[] }>("/api/subtitles/matching", {
    method: "POST",
    body: JSON.stringify(input),
  });
  return Array.isArray(result.subtitles) ? result.subtitles : [];
}
