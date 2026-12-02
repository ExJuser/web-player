import type { PhotoAlbum, PhotoAlbumProgress } from "./playerTypes";

/**
 * 书架筛选的五个分面：三个读状态 + 收藏 + 全部。
 * 收藏是正交维度 —— 一本「已读」的书同样可以「收藏」，所以它不参与读状态判定。
 */
export type PhotoShelfStatus = "all" | "unread" | "reading" | "done" | "favorite";

/** 一本书（单本或系列）的读状态。 */
export type PhotoReadState = "unread" | "reading" | "done";

export type PhotoShelfStatusOption = {
  value: PhotoShelfStatus;
  label: string;
};

export const photoShelfStatusOptions: readonly PhotoShelfStatusOption[] = [
  { value: "all", label: "全部" },
  { value: "unread", label: "未读" },
  { value: "reading", label: "在读" },
  { value: "done", label: "已读" },
  { value: "favorite", label: "收藏" },
];

const photoShelfStatusValues: ReadonlySet<string> = new Set(
  photoShelfStatusOptions.map((option) => option.value),
);

/** URL / 偏好里的任意值收敛成合法分面，未知值按「全部」。 */
export function parsePhotoShelfStatus(value: string | null | undefined): PhotoShelfStatus {
  const normalized = (value ?? "").trim();
  return photoShelfStatusValues.has(normalized) ? (normalized as PhotoShelfStatus) : "all";
}

/**
 * 单本口径：completed 优先，其次看有没有真的翻过页。
 * 与 `buildPhotoResumeItems` 的入选条件互为补集 —— 停在第一页的书算「未读」，
 * 不该同时出现在「继续读」里。
 */
export function describePhotoReadState(
  progress: PhotoAlbumProgress | undefined,
  imageCount: number,
): PhotoReadState {
  // 空目录 / 坏包不给读状态，也不给「继续读」。
  if (!Number.isFinite(imageCount) || imageCount <= 0) {
    return "unread";
  }
  if (progress?.completed) {
    return "done";
  }
  if (progress && progress.imageIndex > 0) {
    return "reading";
  }
  return "unread";
}

export type PhotoSeriesReadState = {
  state: PhotoReadState;
  readChapters: number;
  totalChapters: number;
};

/**
 * 系列口径：全部读完 → done；有一章留下过进度 → reading；一章都没翻过 → unread。
 * 章节的取法必须由调用方按 `shared/photoBookModel.mjs` 的口径整理好，这里不重排。
 */
export function describePhotoSeriesReadState(
  chapters: readonly PhotoAlbum[],
  progressById: Readonly<Record<string, PhotoAlbumProgress | undefined>>,
): PhotoSeriesReadState {
  let readChapters = 0;
  let touchedChapters = 0;
  for (const chapter of chapters) {
    const state = describePhotoReadState(progressById[chapter.id], chapter.imageCount);
    if (state === "done") {
      readChapters += 1;
      touchedChapters += 1;
    } else if (state === "reading") {
      touchedChapters += 1;
    }
  }
  const totalChapters = chapters.length;
  let state: PhotoReadState = "unread";
  if (totalChapters > 0 && readChapters === totalChapters) {
    state = "done";
  } else if (touchedChapters > 0) {
    state = "reading";
  }
  return { state, readChapters, totalChapters };
}

/** 分面匹配。收藏与读状态互不干扰。 */
export function matchesPhotoShelfStatus(
  state: PhotoReadState,
  isFavorite: boolean,
  status: PhotoShelfStatus,
): boolean {
  switch (status) {
    case "all":
      return true;
    case "favorite":
      return isFavorite;
    default:
      return state === status;
  }
}

/** 已读进度的百分数（1 基，第 1 页即 1 页）。卡片状态角标与系列进度条共用。 */
export function getPhotoReadPercent(
  progress: PhotoAlbumProgress | undefined,
  imageCount: number,
): number {
  if (!progress) {
    return 0;
  }
  if (progress.completed) {
    return 100;
  }
  const total = Math.max(imageCount, 1);
  return Math.min(100, ((progress.imageIndex + 1) / total) * 100);
}

/** 卡片上那一行进度文案：系列「第 6 话 · 看到 37 / 180 页」/ 单本「看到 37 / 180 页」。 */
export function formatPhotoBookLine(input: {
  state: PhotoReadState;
  imageCount: number;
  chapterLabel?: string | null;
  progress?: PhotoAlbumProgress;
}): string {
  const imageCount = Math.max(0, Math.trunc(input.imageCount) || 0);
  const chapterLabel = (input.chapterLabel ?? "").trim();
  let body: string;
  if (input.state === "done") {
    body = chapterLabel ? "已读" : `已读 · ${imageCount} 张`;
  } else if (input.state === "unread") {
    body = chapterLabel ? "未读" : `未读 · ${imageCount} 张`;
  } else if (imageCount > 0) {
    const page = Math.min((input.progress?.imageIndex ?? 0) + 1, imageCount);
    body = `看到 ${page} / ${imageCount} 页`;
  } else {
    body = "在读";
  }
  return chapterLabel ? `${chapterLabel} · ${body}` : body;
}

/** 状态角标文案：在读显示百分数，已读打勾，未读不显示。 */
export function formatPhotoBookStateBadge(
  state: PhotoReadState,
  progress: PhotoAlbumProgress | undefined,
  imageCount: number,
): string {
  if (state === "done") {
    return "✓ 已读";
  }
  if (state === "reading") {
    return `${Math.round(getPhotoReadPercent(progress, imageCount))}%`;
  }
  return "";
}

export type PhotoShelfStatusCounts = Record<PhotoShelfStatus, number>;

/**
 * 状态分面的计数。输入应当是**全量**书架条目（不含来源 / 标签 / 搜索的过滤），
 * 「未读 21」说的是「库里还有 21 本没读」，不是「当前搜索结果里 21 本」。
 */
export function createPhotoShelfStatusCounts(
  entries: readonly { state: PhotoReadState; isFavorite: boolean }[],
): PhotoShelfStatusCounts {
  const counts: PhotoShelfStatusCounts = { all: 0, unread: 0, reading: 0, done: 0, favorite: 0 };
  for (const entry of entries) {
    counts.all += 1;
    counts[entry.state] += 1;
    if (entry.isFavorite) {
      counts.favorite += 1;
    }
  }
  return counts;
}

/**
 * 来源 / 标签分面的计数：跑在「其余分面已生效」的条目上，
 * 显示的是当前组合下真实还能选到多少，而不是永远的全量。
 */
export function countPhotoShelfFacet<T>(
  entries: readonly T[],
  readKeys: (entry: T) => readonly string[],
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const entry of entries) {
    for (const key of readKeys(entry)) {
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  return counts;
}
