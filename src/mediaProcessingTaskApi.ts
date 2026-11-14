import { fetchLocalJson } from "./localApiClient";
import type { MediaProcessingTaskState } from "./MediaProcessingTaskDialog";

/**
 * 影片处理任务的发起接口（审计文档 F-3 最后一处 App 直连）。
 *
 * 单独一个模块、不并进 `mediaProcessingTaskClient.ts`：那边是纯判定逻辑，被
 * `tests/media-processing-task-client.test.mjs` 直接 import 进 node 测试加载器，
 * 而该加载器不解析无扩展名的相对导入——加进 `localApiClient` 会让那份测试连模块都加载不了
 * （同一坑在 `subtitleClient` 上踩过一次）。
 */

/** 高能片段识别：走同一条任务队列，返回刚排上的那条。 */
export function startHighlightAnalysis(input: { videoId: string; videoName: string; mode: string }) {
  return fetchLocalJson<{ task: MediaProcessingTaskState }>("/api/highlights/analyze", {
    method: "POST",
    body: JSON.stringify(input),
  });
}
