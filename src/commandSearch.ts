/**
 * 命令面板的纯逻辑层：归一化、拼音变体、打分与排序。
 *
 * 这里不直接依赖 pinyin-pro（约 550KB，按需加载），拼音文本通过 resolvePinyin 注入，
 * 未加载完成时拼音匹配自动降级为空，标题/关键词匹配不受影响。
 */

export type CommandSearchEntry = {
  id: string;
  title: string;
  /** 别名、英文名、缩写等额外可搜索文本 */
  keywords?: string[];
  group: string;
};

export type CommandSearchText = {
  fullPinyin: string;
  initials: string;
};

export type CommandSearchDocument = CommandSearchEntry & {
  normalizedTitle: string;
  normalizedKeywords: string[];
  /** 所有可搜索文本（标题 + 关键词）归一化后拼接，用于子序列匹配 */
  normalizedHaystack: string;
  fullPinyin: string;
  initials: string;
};

export type CommandMatchKind =
  | "title-exact"
  | "title-prefix"
  | "title-contains"
  | "keyword-exact"
  | "keyword-prefix"
  | "keyword-contains"
  | "pinyin-initials"
  | "pinyin-full"
  | "subsequence";

export type CommandMatch = {
  kind: CommandMatchKind;
  score: number;
};

export const commandMatchScores: Record<CommandMatchKind, number> = {
  "title-exact": 1000,
  "title-prefix": 900,
  "title-contains": 800,
  "keyword-exact": 760,
  "keyword-prefix": 720,
  "keyword-contains": 680,
  "pinyin-initials": 620,
  "pinyin-full": 560,
  subsequence: 320,
};

/** 与标签/搜索一致的宽松归一化：小写、去空白与常见分隔符/全角差异 */
export function normalizeCommandText(value: string) {
  if (!value) return "";
  return value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s\u3000]+/g, "")
    .replace(/[·・、,，.。/\\|_\-—+()[\]{}<>《》"'`~!！?？:：;；*#$%^&@=]/g, "");
}

function isSubsequence(needle: string, haystack: string) {
  if (!needle) return false;
  if (needle.length > haystack.length) return false;
  let cursor = 0;
  for (const character of haystack) {
    if (character === needle[cursor]) {
      cursor += 1;
      if (cursor === needle.length) return true;
    }
  }
  return false;
}

export function createCommandSearchDocument(
  entry: CommandSearchEntry,
  resolvePinyin?: (label: string) => CommandSearchText | null,
): CommandSearchDocument {
  const normalizedTitle = normalizeCommandText(entry.title);
  const normalizedKeywords = (entry.keywords ?? [])
    .map((keyword) => normalizeCommandText(keyword))
    .filter(Boolean);
  const pinyinText = resolvePinyin?.(entry.title) ?? null;
  const fullPinyin = normalizeCommandText(pinyinText?.fullPinyin ?? "");
  const initials = normalizeCommandText(pinyinText?.initials ?? "");
  return {
    ...entry,
    keywords: entry.keywords ?? [],
    normalizedTitle,
    normalizedKeywords,
    normalizedHaystack: [normalizedTitle, ...normalizedKeywords].join(""),
    fullPinyin,
    initials,
  };
}

export function createCommandSearchDocuments(
  entries: CommandSearchEntry[],
  resolvePinyin?: (label: string) => CommandSearchText | null,
) {
  return entries.map((entry) => createCommandSearchDocument(entry, resolvePinyin));
}

function matchSingleToken(token: string, document: CommandSearchDocument): CommandMatch | null {
  if (!token) return null;
  if (document.normalizedTitle === token) return { kind: "title-exact", score: commandMatchScores["title-exact"] };
  if (document.normalizedTitle.startsWith(token)) return { kind: "title-prefix", score: commandMatchScores["title-prefix"] };
  if (document.normalizedTitle.includes(token)) return { kind: "title-contains", score: commandMatchScores["title-contains"] };

  for (const keyword of document.normalizedKeywords) {
    if (keyword === token) return { kind: "keyword-exact", score: commandMatchScores["keyword-exact"] };
  }
  for (const keyword of document.normalizedKeywords) {
    if (keyword.startsWith(token)) return { kind: "keyword-prefix", score: commandMatchScores["keyword-prefix"] };
  }
  for (const keyword of document.normalizedKeywords) {
    if (keyword.includes(token)) return { kind: "keyword-contains", score: commandMatchScores["keyword-contains"] };
  }

  if (document.initials && isSubsequence(token, document.initials)) {
    return { kind: "pinyin-initials", score: commandMatchScores["pinyin-initials"] };
  }
  if (document.fullPinyin && isSubsequence(token, document.fullPinyin)) {
    return { kind: "pinyin-full", score: commandMatchScores["pinyin-full"] };
  }
  if (isSubsequence(token, document.normalizedHaystack)) {
    return { kind: "subsequence", score: commandMatchScores.subsequence };
  }
  return null;
}

/**
 * 多词查询按"全部命中"处理，返回各词得分的平均值（略降权以低于单词精确命中）。
 */
export function scoreCommandMatch(query: string, document: CommandSearchDocument): CommandMatch | null {
  const normalizedQuery = normalizeCommandText(query);
  if (!normalizedQuery) return null;
  const rawTokens = query.normalize("NFKC").toLowerCase().split(/[\s\u3000]+/).filter(Boolean);
  const tokens = rawTokens.map((token) => normalizeCommandText(token)).filter(Boolean);
  if (!tokens.length) return null;

  if (tokens.length === 1) return matchSingleToken(tokens[0], document);

  let total = 0;
  let best: CommandMatch | null = null;
  for (const token of tokens) {
    const match = matchSingleToken(token, document);
    if (!match) return null;
    total += match.score;
    if (!best || match.score > best.score) best = match;
  }
  return { kind: best?.kind ?? "subsequence", score: Math.round(total / tokens.length) - 20 };
}

export type RankCommandsOptions = {
  recentIds?: string[];
  limit?: number;
};

/**
 * 打分排序：分数降序 → 最近使用优先 → 原始顺序。
 * 空查询时直接按"最近使用 → 原始顺序"返回，作为命令面板的默认视图。
 */
export function rankCommands(
  query: string,
  documents: CommandSearchDocument[],
  options: RankCommandsOptions = {},
) {
  const { recentIds = [], limit } = options;
  const recentIndexById = new Map(recentIds.map((id, index) => [id, index]));
  const orderIndexById = new Map(documents.map((document, index) => [document.id, index]));
  const normalizedQuery = normalizeCommandText(query);
  const scored: Array<{ document: CommandSearchDocument; score: number }> = [];

  documents.forEach((document) => {
    const match = normalizedQuery ? scoreCommandMatch(query, document) : null;
    if (normalizedQuery && !match) return;
    scored.push({ document, score: match?.score ?? 0 });
  });

  scored.sort((left, right) => {
    if (right.score !== left.score) return right.score - left.score;
    const leftRecent = recentIndexById.get(left.document.id);
    const rightRecent = recentIndexById.get(right.document.id);
    if (leftRecent !== undefined || rightRecent !== undefined) {
      if (leftRecent === undefined) return 1;
      if (rightRecent === undefined) return -1;
      if (leftRecent !== rightRecent) return leftRecent - rightRecent;
    }
    return (orderIndexById.get(left.document.id) ?? 0) - (orderIndexById.get(right.document.id) ?? 0);
  });

  const ranked = scored.map((item) => item.document);
  return typeof limit === "number" ? ranked.slice(0, limit) : ranked;
}
