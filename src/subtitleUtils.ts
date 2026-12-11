import { formatTime as formatSubtitleTime } from "./playerFormatUtils";

export type SubtitleCue = {
  start: number;
  end: number;
  text: string;
};

export type SubtitleContextChunk = {
  start: string;
  end: string;
  text: string;
};

export function formatActiveCueText(rawText: string) {
  const withoutVttTags = rawText
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .replace(/<\/?(?:c(?:\.[^>\s]+)?|i|b|u|v(?:\.[^>\s]+)?|lang|ruby|rt)(?:\s+[^>]*)?>/gi, "")
    .replace(/<\d{1,2}:\d{2}(?::\d{2})?\.\d{3}>/g, "");
  const decoded = withoutVttTags
    .replace(/&nbsp;/gi, " ")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&amp;/gi, "&");
  return decoded
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .join("\n");
}

export function extractActiveCueLines(activeCues: ArrayLike<unknown> | null | undefined): string[] {
  if (!activeCues || !activeCues.length) return [];
  const lines: string[] = [];
  for (let index = 0; index < activeCues.length; index += 1) {
    const cue = activeCues[index] as { text?: unknown } | null | undefined;
    if (!cue || typeof cue.text !== "string") continue;
    const formatted = formatActiveCueText(cue.text);
    if (formatted) lines.push(formatted);
  }
  return lines;
}

export function normalizeSubtitleText(raw: string) {
  return raw.replace(/\r\n/g, "\n").replace(/\r/g, "\n").trim();
}

export function stripVttStyleBlocks(raw: string) {
  return raw.replace(/(?:^|\n)STYLE(?:[^\n]*)\n[\s\S]*?(?=\n{2,}(?:NOTE|STYLE|REGION|\d{0,6}\n?[^\n]*-->|$))/gi, "\n").trim();
}

function escapeVttText(text: string) {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function srtTimestampToVtt(value: string) {
  return value.replace(",", ".");
}

export function srtToVtt(raw: string) {
  const normalized = raw.replace(/\r\n/g, "\n").replace(/\r/g, "\n").trim();
  const blocks = normalized.split(/\n{2,}/);
  const cues = blocks
    .map((block) => {
      const lines = block.split("\n").filter(Boolean);
      if (!lines.length) return "";
      const timeLineIndex = lines.findIndex((line) => line.includes("-->"));
      if (timeLineIndex < 0) return "";
      const timeLine = lines[timeLineIndex].replace(
        /(\d{2}:\d{2}:\d{2}),(\d{3})/g,
        (_, time: string, millis: string) => srtTimestampToVtt(`${time},${millis}`),
      );
      const textLines = lines.slice(timeLineIndex + 1).map(escapeVttText);
      return [timeLine, ...textLines].join("\n");
    })
    .filter(Boolean);

  return `WEBVTT\n\n${cues.join("\n\n")}`;
}

const ASS_DEFAULT_FIELD_COUNT = 10;

function splitAssFields(value: string, fieldCount: number) {
  const parts: string[] = [];
  let rest = value;
  for (let index = 1; index < fieldCount; index += 1) {
    const separator = rest.indexOf(",");
    if (separator < 0) {
      parts.push(rest);
      return parts;
    }
    parts.push(rest.slice(0, separator));
    rest = rest.slice(separator + 1);
  }
  parts.push(rest);
  return parts;
}

function parseAssTimestamp(value: string) {
  const match = value.trim().match(/^(\d+):(\d{1,2}):(\d{1,2})[.,](\d{1,3})$/);
  if (!match) return Number.NaN;
  const fraction = Number(`0.${match[4]}`);
  return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]) + fraction;
}

function formatVttTimestamp(seconds: number) {
  const totalMs = Math.max(0, Math.round(seconds * 1000));
  const hours = Math.floor(totalMs / 3_600_000);
  const minutes = Math.floor((totalMs % 3_600_000) / 60_000);
  const secs = Math.floor((totalMs % 60_000) / 1000);
  const millis = totalMs % 1000;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(secs).padStart(2, "0")}.${String(millis).padStart(3, "0")}`;
}

/**
 * ASS/SSA 的排版（样式、定位、卡拉OK、矢量绘图）WebVTT 表达不了，这里只保留文字与时间轴：
 * 丢弃 `{...}` 覆盖块（同时跟踪 `\pN` 绘图态，绘图指令本身不是字幕文字）、把 `\N`/`\n` 换成换行、
 * `\h` 换成空格。返回的 VTT 与 `srtToVtt` 输出同构，可直接复用现有 `<track>` 管线。
 */
export function assToVtt(raw: string) {
  const lines = normalizeSubtitleText(raw).split("\n");
  let inEvents = false;
  let fields: string[] = [];
  const cues: Array<{ start: number; end: number; text: string; order: number }> = [];

  const plainTextFromAss = (value: string) => {
    let text = "";
    let drawing = false;
    let index = 0;
    while (index < value.length) {
      const char = value[index];
      if (char === "{") {
        const end = value.indexOf("}", index + 1);
        if (end < 0) {
          text += char;
          index += 1;
          continue;
        }
        for (const match of value.slice(index + 1, end).matchAll(/\\p(\d+)/gi)) {
          drawing = Number(match[1]) > 0;
        }
        index = end + 1;
        continue;
      }
      if (!drawing) {
        if (char === "\\") {
          const next = value[index + 1];
          if (next === "N" || next === "n") {
            text += "\n";
            index += 2;
            continue;
          }
          if (next === "h") {
            text += " ";
            index += 2;
            continue;
          }
        }
        text += char;
      }
      index += 1;
    }
    return text;
  };

  lines.forEach((line, order) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith(";")) return;
    if (trimmed.startsWith("[")) {
      inEvents = /^\[events\]$/i.test(trimmed);
      return;
    }
    if (!inEvents) return;
    const separator = trimmed.indexOf(":");
    if (separator < 0) return;
    const kind = trimmed.slice(0, separator).trim().toLowerCase();
    const value = trimmed.slice(separator + 1).trim();
    if (kind === "format") {
      fields = value.split(",").map((field) => field.trim().toLowerCase());
      return;
    }
    if (kind !== "dialogue") return;

    const fieldCount = fields.length || ASS_DEFAULT_FIELD_COUNT;
    const parts = splitAssFields(value, fieldCount);
    if (parts.length < fieldCount) return;
    const fieldIndex = (name: string, fallback: number) => {
      const index = fields.indexOf(name);
      return index >= 0 ? index : fallback;
    };
    const start = parseAssTimestamp(parts[fieldIndex("start", 1)] ?? "");
    const end = parseAssTimestamp(parts[fieldIndex("end", 2)] ?? "");
    const text = plainTextFromAss(parts[fieldIndex("text", fieldCount - 1)] ?? "")
      .split("\n")
      .map((part) => part.replace(/[ \t]+/g, " ").trim())
      .filter(Boolean)
      .join("\n");
    if (!text || !Number.isFinite(start) || !Number.isFinite(end) || end <= start) return;
    cues.push({ start, end, text: escapeVttText(text), order });
  });

  cues.sort((a, b) => a.start - b.start || a.order - b.order);
  const blocks = cues.map(
    (cue) => `${formatVttTimestamp(cue.start)} --> ${formatVttTimestamp(cue.end)}\n${cue.text}`,
  );
  return `WEBVTT\n\n${blocks.join("\n\n")}`;
}

export function parseSubtitleTimestamp(value: string) {
  const normalized = value.trim().replace(",", ".");
  const parts = normalized.split(":");
  if (parts.length < 2) return 0;
  const seconds = Number(parts.pop());
  const minutes = Number(parts.pop());
  const hours = parts.length ? Number(parts.pop()) : 0;
  return (Number.isFinite(hours) ? hours : 0) * 3600 + (Number.isFinite(minutes) ? minutes : 0) * 60 + (Number.isFinite(seconds) ? seconds : 0);
}

export function stripSubtitleMarkup(value: string) {
  return value
    .replace(/<[^>]+>/g, "")
    .replace(/\{\\[^}]+}/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim();
}

export function parseSubtitleCues(rawText: string): SubtitleCue[] {
  const normalized = normalizeSubtitleText(rawText).replace(/^WEBVTT[^\n]*\n+/i, "");
  const blocks = normalized.split(/\n{2,}/);
  return blocks
    .map((block) => {
      const lines = block.split("\n").map((line) => line.trim()).filter(Boolean);
      const timeLineIndex = lines.findIndex((line) => line.includes("-->"));
      if (timeLineIndex < 0) return null;
      const [startValue, endValue] = lines[timeLineIndex].split("-->").map((part) => part.trim().split(/\s+/)[0]);
      const text = stripSubtitleMarkup(lines.slice(timeLineIndex + 1).join(" "));
      if (!text) return null;
      return {
        start: parseSubtitleTimestamp(startValue),
        end: parseSubtitleTimestamp(endValue),
        text,
      };
    })
    .filter((cue): cue is SubtitleCue => Boolean(cue));
}

export function createSubtitleContextChunks(cues: SubtitleCue[]) {
  const chunks: SubtitleContextChunk[] = [];
  let pending: SubtitleCue[] = [];
  let pendingStart = 0;

  cues.forEach((cue) => {
    if (!pending.length) {
      pending = [cue];
      pendingStart = cue.start;
      return;
    }
    const nextText = [...pending.map((item) => item.text), cue.text].join(" ");
    if (cue.end - pendingStart > 90 || nextText.length > 1200) {
      const last = pending[pending.length - 1];
      chunks.push({
        start: formatSubtitleTime(pending[0].start),
        end: formatSubtitleTime(last.end),
        text: pending.map((item) => item.text).join(" "),
      });
      pending = [cue];
      pendingStart = cue.start;
      return;
    }
    pending.push(cue);
  });

  if (pending.length) {
    const last = pending[pending.length - 1];
    chunks.push({
      start: formatSubtitleTime(pending[0].start),
      end: formatSubtitleTime(last.end),
      text: pending.map((item) => item.text).join(" "),
    });
  }
  return chunks;
}

export function createViewedSubtitleText(cues: SubtitleCue[], currentTime: number) {
  if (!Number.isFinite(currentTime) || currentTime <= 0) return "";
  return cues
    .filter((cue) => cue.start <= currentTime)
    .map((cue) => `[${formatSubtitleTime(cue.start)} - ${formatSubtitleTime(cue.end)}] ${cue.text}`)
    .join("\n");
}

function tokenizeQuestion(question: string) {
  const words = question.toLowerCase().match(/[a-z0-9_\u4e00-\u9fa5]{2,}/g) ?? [];
  return words.length ? words : [question.toLowerCase()].filter(Boolean);
}

export function selectRelevantSubtitleChunks(question: string, cues: SubtitleCue[], currentTime: number) {
  const chunks = createSubtitleContextChunks(cues);
  const tokens = tokenizeQuestion(question);
  const scored = chunks.map((chunk, index) => {
    const haystack = chunk.text.toLowerCase();
    const keywordScore = tokens.reduce((score, token) => score + (haystack.includes(token) ? 2 : 0), 0);
    const start = parseSubtitleTimestamp(chunk.start);
    const currentTimeScore = currentTime > 0 ? Math.max(0, 1 - Math.abs(start - currentTime) / 1800) : 0;
    return { chunk, index, score: keywordScore + currentTimeScore };
  });
  const matches = scored
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, 8)
    .sort((a, b) => a.index - b.index)
    .map((item) => item.chunk);
  return matches.length ? matches : chunks.slice(0, 8);
}
