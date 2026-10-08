import { readLocalApiStream } from "./localApiClient";
import type { AiStreamEvent } from "./appTypes";

type AiTextStreamHandlers = {
  onMessage: (text: string) => void;
  onResult: (text: string) => void;
  onDelta: (text: string) => void;
};

/**
 * 读一次 AI 文本流。
 * `signal` 必须一路透到 fetch：断开会同时中止服务端的 DeepSeek 调用（否则页面关了还在烧 token），
 * 也是"取消生成"唯一的落地方式。
 */
export async function readAiTextStream(url: string, body: unknown, handlers: AiTextStreamHandlers, signal?: AbortSignal) {
  await readLocalApiStream<AiStreamEvent>(
    url,
    {
      method: "POST",
      body: JSON.stringify(body),
      ...(signal ? { signal } : {}),
    },
    (event) => {
      if (event.type === "message") {
        handlers.onMessage(event.text);
        return;
      }
      if (event.type === "result") {
        handlers.onResult(event.text);
        return;
      }
      if (event.type === "delta") {
        handlers.onMessage("");
        handlers.onDelta(event.text);
      }
    },
  );
}
