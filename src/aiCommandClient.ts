import { fetchLocalJson } from "./localApiClient";
import type { CommandIntent, CommandIntentCandidate, CommandIntentContext } from "./commandTypes";

/** 本地服务代理的自然语言命令解析（失败时返回空意图，由面板降级为普通搜索）。 */
export async function requestCommandIntent(input: {
  query: string;
  commands: CommandIntentCandidate[];
  context?: CommandIntentContext;
}): Promise<CommandIntent> {
  const payload = await fetchLocalJson<CommandIntent>("/api/ai/command/intent", {
    method: "POST",
    body: JSON.stringify(input),
  });
  const commandId = typeof payload?.commandId === "string" && payload.commandId ? payload.commandId : null;
  if (!commandId) return { commandId: null, reason: "" };
  return {
    commandId,
    reason: typeof payload.reason === "string" ? payload.reason : "",
    ...(Number.isFinite(payload.seconds) ? { seconds: payload.seconds } : {}),
    ...(typeof payload.text === "string" && payload.text ? { text: payload.text } : {}),
  };
}

/** 把秒数格式化为 mm:ss / h:mm:ss，用于面板中的意图预览。 */
export function formatCommandSeconds(seconds: number) {
  const total = Math.max(0, Math.round(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const remainSeconds = total % 60;
  const pad = (value: number) => String(value).padStart(2, "0");
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(remainSeconds)}` : `${minutes}:${pad(remainSeconds)}`;
}
