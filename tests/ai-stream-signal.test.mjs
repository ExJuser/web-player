import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";
import { callDeepSeek, streamDeepSeek } from "../server/deepSeekClient.mjs";

const aiStreamClient = await importTsModule(new URL("../src/aiStreamClient.ts", import.meta.url));

// 审计文档 T-2：AI 生成没有 signal / runId / 取消。这一组断言锁住"中断真的透到 fetch"——
// 少了它，页面关掉或用户点取消之后服务端还会把 DeepSeek 调用跑完，token 白烧。

test("客户端的 AI 文本流把 signal 透给 fetch", async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url, init });
    // 只要 fetch 被调用到就够了；随后按"浏览器不支持流式响应"报错，避免真的读流。
    return { ok: true, body: null };
  };
  try {
    const controller = new AbortController();
    await assert.rejects(
      aiStreamClient.readAiTextStream("/api/ai/subtitles/summarize", { videoName: "A" }, {
        onMessage: () => {},
        onResult: () => {},
        onDelta: () => {},
      }, controller.signal),
      /流式响应/,
    );
    assert.equal(calls.length, 1);
    assert.equal(calls[0].init.signal, controller.signal);
    assert.equal(calls[0].init.method, "POST");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("服务端的 callDeepSeek 把 signal 透给 fetch", async () => {
  const calls = [];
  const controller = new AbortController();
  await callDeepSeek({ DEEPSEEK_API_KEY: "k" }, [{ role: "user", content: "hi" }], {
    signal: controller.signal,
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return { ok: true, json: async () => ({ choices: [{ message: { content: "ok" } }] }) };
    },
  });
  assert.equal(calls[0].init.signal, controller.signal);
});

test("服务端的 streamDeepSeek 把 signal 透给 fetch", async () => {
  const calls = [];
  const controller = new AbortController();
  const encoder = new TextEncoder();
  const body = new ReadableStream({
    start(streamController) {
      streamController.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"你好"}}]}\n\n'));
      streamController.enqueue(encoder.encode("data: [DONE]\n\n"));
      streamController.close();
    },
  });
  const text = await streamDeepSeek({ DEEPSEEK_API_KEY: "k" }, [{ role: "user", content: "hi" }], () => {}, {
    signal: controller.signal,
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return { ok: true, body };
    },
  });
  assert.equal(calls[0].init.signal, controller.signal);
  assert.equal(text, "你好");
});

test("没有传 signal 时不额外塞一个 signal 字段", async () => {
  const calls = [];
  await callDeepSeek({ DEEPSEEK_API_KEY: "k" }, [], {
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return { ok: true, json: async () => ({ choices: [] }) };
    },
  });
  assert.equal("signal" in calls[0].init, false);
});
