import { parseAiJsonObject } from "./aiResponseUtils.mjs";
import { callDeepSeek } from "./deepSeekClient.mjs";

/**
 * 命令面板的自然语言意图解析。
 *
 * 只在候选命令集合内做选择：模型返回的 commandId 必须命中候选列表，否则一律丢弃
 * （与 AI 搜索同样的口径：没有有效匹配时不展示模型的自由文本解释）。
 */

const maxCandidates = 80;
const maxQueryLength = 200;
const maxReasonLength = 120;
const maxInputTextLength = 80;
const maxSeconds = 24 * 60 * 60;

export const commandInputKinds = ["none", "seconds", "text"];

function normalizeInputKind(value) {
  return commandInputKinds.includes(value) ? value : "none";
}

export function normalizeCommandIntentCandidates(source) {
  const list = Array.isArray(source) ? source : [];
  const seen = new Set();
  const candidates = [];
  for (const item of list) {
    const id = typeof item?.id === "string" ? item.id.trim().slice(0, 80) : "";
    const title = typeof item?.title === "string" ? item.title.trim().slice(0, 120) : "";
    if (!id || !title || seen.has(id)) continue;
    seen.add(id);
    const group = typeof item?.group === "string" ? item.group.trim().slice(0, 40) : "";
    const keywords = (Array.isArray(item?.keywords) ? item.keywords : [])
      .map((keyword) => (typeof keyword === "string" ? keyword.trim().slice(0, 40) : ""))
      .filter(Boolean)
      .slice(0, 6);
    candidates.push({ id, title, group, keywords, input: normalizeInputKind(item?.input) });
    if (candidates.length >= maxCandidates) break;
  }
  return candidates;
}

export function normalizeCommandIntentContext(source) {
  const source2 = source && typeof source === "object" ? source : {};
  const tags = (Array.isArray(source2.tags) ? source2.tags : [])
    .map((tag) => (typeof tag === "string" ? tag.trim().slice(0, 40) : ""))
    .filter(Boolean)
    .slice(0, 20);
  return {
    view: typeof source2.view === "string" ? source2.view.trim().slice(0, 40) : "",
    mediaMode: typeof source2.mediaMode === "string" ? source2.mediaMode.trim().slice(0, 40) : "",
    videoTitle: typeof source2.videoTitle === "string" ? source2.videoTitle.trim().slice(0, 200) : "",
    isFavorite: source2.isFavorite === true,
    tags,
  };
}

function describeInput(kind) {
  if (kind === "seconds") return "｜需要参数 seconds（整数秒）";
  if (kind === "text") return "｜需要参数 text（短文本）";
  return "";
}

export function buildCommandIntentMessages(query, candidates, context = {}) {
  const catalog = candidates
    .map((candidate, index) => {
      const keywords = Array.isArray(candidate.keywords) ? candidate.keywords : [];
      return `${index + 1}. id=${JSON.stringify(candidate.id)} | ${candidate.group ? `${candidate.group} / ` : ""}${candidate.title}${
        keywords.length ? ` | 关键词：${keywords.join("、")}` : ""
      }${describeInput(candidate.input)}`;
    })
    .join("\n");

  const contextLines = [];
  if (context.view) contextLines.push(`当前视图：${context.view}`);
  if (context.mediaMode) contextLines.push(`当前媒体模式：${context.mediaMode}`);
  if (context.videoTitle) contextLines.push(`当前影片：${context.videoTitle}`);
  if (context.videoTitle) contextLines.push(`当前影片已收藏：${context.isFavorite ? "是" : "否"}`);
  if (context.tags?.length) contextLines.push(`当前影片标签：${context.tags.join("、")}`);

  return [
    {
      role: "system",
      content:
        "你是本地媒体播放器的命令解析器。用户会用自然语言描述想做的事，你只能从给定候选命令中选择最匹配的一条，不能发明新命令。" +
        "返回严格 JSON：{\"commandId\":\"候选 id 或 null\",\"reason\":\"不超过 40 字的中文理由\",\"seconds\":整数秒,\"text\":\"短文本\"}。" +
        "只有在候选命令标注了“需要参数 seconds”时才返回 seconds，标注了“需要参数 text”时才返回 text；其余情况不要返回这两个字段。" +
        "匹配不到合适命令时返回 {\"commandId\":null}。不要解释，不要返回候选外的 id。",
    },
    {
      role: "user",
      content: `${contextLines.length ? `${contextLines.join("\n")}\n\n` : ""}候选命令：\n${catalog}\n\n用户说：${query}`,
    },
  ];
}

export async function resolveCommandIntentWithAi(env, payload, options = {}) {
  const callDeepSeekImpl = options.callDeepSeekImpl || callDeepSeek;
  const empty = { commandId: null, reason: "" };

  const query = typeof payload?.query === "string" ? payload.query.trim().slice(0, maxQueryLength) : "";
  const candidates = normalizeCommandIntentCandidates(payload?.commands);
  if (!query || !candidates.length || !env.DEEPSEEK_API_KEY) return empty;

  const context = normalizeCommandIntentContext(payload?.context);
  const raw = await callDeepSeekImpl(env, buildCommandIntentMessages(query, candidates, context), {
    responseFormat: { type: "json_object" },
  });
  const parsed = parseAiJsonObject(raw);
  const commandId = typeof parsed?.commandId === "string" ? parsed.commandId.trim() : "";
  const candidate = candidates.find((item) => item.id === commandId);
  if (!candidate) return empty;

  const reason = typeof parsed?.reason === "string" ? parsed.reason.trim().slice(0, maxReasonLength) : "";
  const result = { commandId: candidate.id, reason };

  if (candidate.input === "seconds") {
    const seconds = Number(parsed?.seconds);
    if (Number.isFinite(seconds) && seconds >= 0 && seconds <= maxSeconds) {
      result.seconds = Math.round(seconds);
    }
  } else if (candidate.input === "text") {
    const text = typeof parsed?.text === "string" ? parsed.text.trim().slice(0, maxInputTextLength) : "";
    if (text) result.text = text;
  }

  return result;
}
