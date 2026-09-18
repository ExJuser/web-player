import assert from "node:assert/strict";
import { setTimeout } from "node:timers/promises";

/** 创建接口允许先返回 connecting；只在真实起播后检查媒体与增强结果。 */
export async function waitForCastSession(service, initial, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs;
  let session = initial;
  while (session.state === "connecting" && Date.now() < deadline) {
    await setTimeout(25);
    session = await service.getSession(initial.id);
  }
  assert.equal(session.state, "casting", `投屏未就绪：${JSON.stringify(session)}`);
  return session;
}
