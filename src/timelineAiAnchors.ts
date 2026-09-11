import type { SubtitleCue } from "./subtitleUtils";

/**
 * 把 AI 摘要文本映射回字幕时间点，生成时间轴上的"AI 锚点"。
 *
 * 重要：服务端的摘要/问答/回顾都是自由文本，**不含可靠时间戳**。
 * 因此锚点时间是客户端用字幕文本反推出来的，`inferred` 恒为 true，
 * UI 必须标注"AI 推断"，不能让人误以为是模型给出的时间。
 */

export type AiSummaryAnchor = {
  id: string;
  text: string;
  start: number;
  end: number;
  matchedTokens: number;
  inferred: true;
};

export const aiAnchorMaxCount = 8;
export const aiAnchorMinMatchedTokens = 2;
export const aiAnchorMaxTextLength = 60;
/** 一个锚点最多横跨多少条字幕，避免把整集圈成一段 */
export const aiAnchorMaxCueSpan = 6;

export function splitSummarySentences(text: string): string[] {
  if (!text) return [];
  return text
    .replace(/\r\n?/g, "\n")
    .split(/(?<=[。！？!?；;])|\n+/)
    .map((line) => line.replace(/^[\s>*\-•·\d.、)）]+/, "").trim())
    .filter(Boolean);
}

/**
 * 中英混排分词：ASCII 取 2 字以上的词，中文取 2-gram。
 * 2-gram 让"客户端推断时间"这类匹配对摘要与字幕的细微改写更宽容。
 */
export function tokenizeForTimelineMatch(text: string): string[] {
  const normalized = text.normalize("NFKC").toLowerCase();
  const tokens = new Set<string>();
  for (const word of normalized.match(/[a-z0-9]{2,}/g) ?? []) tokens.add(word);
  for (const run of normalized.match(/[\u4e00-\u9fa5]+/g) ?? []) {
    const characters = Array.from(run);
    if (characters.length === 1) {
      tokens.add(characters[0]);
      continue;
    }
    for (let index = 0; index <= characters.length - 2; index += 1) {
      tokens.add(`${characters[index]}${characters[index + 1]}`);
    }
  }
  return Array.from(tokens);
}

/** token → 字幕下标倒排表，避免逐句扫描整集字幕 */
export function createSubtitleTokenIndex(cues: SubtitleCue[]) {
  const postings = new Map<string, number[]>();
  cues.forEach((cue, index) => {
    for (const token of tokenizeForTimelineMatch(cue.text)) {
      const list = postings.get(token);
      if (list) {
        if (list[list.length - 1] !== index) list.push(index);
      } else {
        postings.set(token, [index]);
      }
    }
  });
  return postings;
}

function expandCueWindow(hitsByCue: Map<number, Set<string>>, bestIndex: number) {
  let firstIndex = bestIndex;
  let lastIndex = bestIndex;
  while (firstIndex - 1 >= 0 && hitsByCue.has(firstIndex - 1) && lastIndex - firstIndex + 1 < aiAnchorMaxCueSpan) {
    firstIndex -= 1;
  }
  while (hitsByCue.has(lastIndex + 1) && lastIndex - firstIndex + 1 < aiAnchorMaxCueSpan) {
    lastIndex += 1;
  }
  return { firstIndex, lastIndex };
}

export function createAiSummaryAnchors(input: {
  summaryText: string;
  cues: SubtitleCue[];
  limit?: number;
  minMatchedTokens?: number;
  /** 预先构建的倒排表：摘要流式追加时可以复用，避免每个 delta 重建 */
  tokenIndex?: Map<string, number[]>;
}): AiSummaryAnchor[] {
  const { summaryText, cues } = input;
  if (!summaryText?.trim() || !cues?.length) return [];
  const limit = input.limit ?? aiAnchorMaxCount;
  const minMatchedTokens = input.minMatchedTokens ?? aiAnchorMinMatchedTokens;

  const index = input.tokenIndex ?? createSubtitleTokenIndex(cues);
  const anchors: AiSummaryAnchor[] = [];

  for (const sentence of splitSummarySentences(summaryText)) {
    if (sentence.length < 4) continue;
    const tokens = tokenizeForTimelineMatch(sentence);
    if (!tokens.length) continue;

    const hitsByCue = new Map<number, Set<string>>();
    for (const token of tokens) {
      for (const cueIndex of index.get(token) ?? []) {
        const hits = hitsByCue.get(cueIndex);
        if (hits) hits.add(token);
        else hitsByCue.set(cueIndex, new Set([token]));
      }
    }
    if (!hitsByCue.size) continue;

    let bestIndex = -1;
    let bestHits = 0;
    hitsByCue.forEach((hits, cueIndex) => {
      if (hits.size > bestHits || (hits.size === bestHits && bestIndex >= 0 && cueIndex < bestIndex)) {
        bestHits = hits.size;
        bestIndex = cueIndex;
      }
    });
    if (bestIndex < 0) continue;

    const { firstIndex, lastIndex } = expandCueWindow(hitsByCue, bestIndex);
    const matchedTokens = new Set<string>();
    for (let cueIndex = firstIndex; cueIndex <= lastIndex; cueIndex += 1) {
      hitsByCue.get(cueIndex)?.forEach((token) => matchedTokens.add(token));
    }
    if (matchedTokens.size < minMatchedTokens) continue;

    const firstCue = cues[firstIndex];
    const lastCue = cues[lastIndex];
    if (!firstCue || !lastCue || !Number.isFinite(firstCue.start) || !Number.isFinite(lastCue.end)) continue;

    anchors.push({
      id: `ai-anchor-${firstIndex}-${lastIndex}`,
      text: sentence.slice(0, aiAnchorMaxTextLength),
      start: Math.min(firstCue.start, lastCue.start),
      end: Math.max(firstCue.end, lastCue.end),
      matchedTokens: matchedTokens.size,
      inferred: true,
    });
  }

  // 同一段字幕被多句命中时只保留命中最强的一句，并按时间排序后截断
  const sorted = anchors.slice().sort((left, right) => right.matchedTokens - left.matchedTokens || left.start - right.start);
  const kept: AiSummaryAnchor[] = [];
  for (const anchor of sorted) {
    const overlaps = kept.some((item) => anchor.start < item.end && item.start < anchor.end);
    if (overlaps) continue;
    kept.push(anchor);
    if (kept.length >= limit) break;
  }
  return kept.sort((left, right) => left.start - right.start);
}

/** 转成时间轴标记；抽取时始终带上 inferred 标记 */
export function createAiAnchorMarkers(anchors: AiSummaryAnchor[]) {
  return anchors.map((anchor) => ({
    id: anchor.id,
    kind: "ai" as const,
    start: anchor.start,
    end: anchor.end,
    label: anchor.text,
    inferred: true as const,
  }));
}
