import type { VideoDirectorStore, VideoItem, VideoLabelStore, VideoStudioStore } from "./playerTypes";

/**
 * 厂牌与导演的唯一口径：Amane 刮削写进 NFO 的 `<studio>`（缺失时回落 `<maker>`）与 `<director>`。
 *
 * - 原值由 `actorNfoCore.mjs` 解析、`playerStorage` 校验后随影片走，前端不另存、不落库；
 * - 厂牌身份走 `normalizeStudioKey`，导演身份走 `normalizeDirectorKey`，与标签/演员一样
 *   "显示名可重复，身份必须归一化"（见 AGENTS.md 的硬约束）；
 * - 一部片通常只有一位导演，所以筛选里导演是 OR（任一命中），厂牌是单选，与标签的 AND 不同。
 */

/** 厂牌别名的分隔符：Amane 会把多站写法写成 `PRESTIGE,プレステージ`。 */
const studioAliasSeparators = /[,，、\/|]+/u;

/**
 * 厂牌归一化 key。
 *
 * 实测 NFO 里的脏写法要归到一起，否则筛选项会裂成一堆只有 1 部片的厂牌：
 * - `PRESTIGE,プレステージ` → 取首段 `prestige`（逗号后是同一厂牌的日文写法）
 * - `S1 NO.1 STYLE` → 保留点号前后的整体，只去空白与标点 → `s1no1style`
 * - `マドンナ(Madonna)` → 括号是别名，取括号外主体 → `マドンナ`
 */
export function normalizeStudioKey(value: string | undefined): string {
  const raw = String(value ?? "").normalize("NFKC").trim();
  if (!raw) return "";
  const primary = raw.split(studioAliasSeparators)[0] ?? "";
  const withoutAlias = primary.replace(/[(（][^)）]*[)）]/gu, "");
  return normalizeIdentityKey(withoutAlias || primary);
}

/** 导演归一化 key：`肉尊`、`肉尊 `、`肉尊(にくそん)` 都算同一位。 */
export function normalizeDirectorKey(value: string | undefined): string {
  const raw = String(value ?? "").normalize("NFKC").trim();
  if (!raw) return "";
  return normalizeIdentityKey(raw.replace(/[(（][^)）]*[)）]/gu, "") || raw);
}

function normalizeIdentityKey(value: string) {
  return value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, "")
    .trim();
}

/** 子品牌归一化 key：与厂牌共用同一份别名/括号清洗口径。 */
export function normalizeLabelKey(value: string | undefined): string {
  return normalizeStudioKey(value);
}

/** 影片 id → 厂牌显示名；没有厂牌的影片不进表（不冒充"未知厂牌"）。 */
export function buildVideoStudioStore(videos: readonly VideoItem[]): VideoStudioStore {
  const store: VideoStudioStore = {};
  videos.forEach((video) => {
    const studio = video.nfoMetadata?.studio?.trim();
    if (studio) store[video.id] = studio;
  });
  return store;
}

/** 影片 id → 子品牌显示名；没有 `<label>` 的影片不进表。 */
export function buildVideoLabelStore(videos: readonly VideoItem[]): VideoLabelStore {
  const store: VideoLabelStore = {};
  videos.forEach((video) => {
    const label = video.nfoMetadata?.label?.trim();
    if (label) store[video.id] = label;
  });
  return store;
}

/** 影片 id → 导演显示名数组；同一部片里重复的导演按归一化 key 去重。 */
export function buildVideoDirectorStore(videos: readonly VideoItem[]): VideoDirectorStore {
  const store: VideoDirectorStore = {};
  videos.forEach((video) => {
    const directors = video.nfoMetadata?.directors;
    if (!directors?.length) return;
    const seen = new Set<string>();
    const names: string[] = [];
    directors.forEach((director) => {
      const name = director.trim();
      const key = normalizeDirectorKey(name);
      if (!key || seen.has(key)) return;
      seen.add(key);
      names.push(name);
    });
    if (names.length) store[video.id] = names;
  });
  return store;
}

/** 详情抽屉里一行文案：多位导演用顿号连接，没有就返回 null（调用方不渲染该行）。 */
export function formatDirectorNames(directors: readonly string[] | undefined): string | null {
  if (!directors?.length) return null;
  return directors.join("、");
}

/**
 * 反查键值：`#/library?director=<key>` 里只带归一化 key，界面上的名字要回到 NFO 原值里找。
 *
 * 同一个 key 可能对应多种写法（`肉尊` / `肉尊(にくそん)`），取出现次数最多的那个，
 * 次数相同取更短的名字——与 `summarizeActorDirectorCollaborations` 的口径一致。
 */
export function resolveDirectorName(
  directorsByVideoId: Readonly<Record<string, readonly string[] | undefined>>,
  directorKey: string,
): string | null {
  const key = directorKey.trim();
  if (!key) return null;
  const nameCounts = new Map<string, number>();
  Object.values(directorsByVideoId).forEach((names) => {
    (names ?? []).forEach((name) => {
      if (normalizeDirectorKey(name) !== key) return;
      const trimmed = name.trim();
      if (!trimmed) return;
      nameCounts.set(trimmed, (nameCounts.get(trimmed) ?? 0) + 1);
    });
  });
  let best: string | null = null;
  let bestCount = 0;
  nameCounts.forEach((count, name) => {
    if (count > bestCount || (count === bestCount && best !== null && name.length < best.length)) {
      best = name;
      bestCount = count;
    }
  });
  return best;
}
