import { useEffect, useState } from "react";

/**
 * 书架封面用的浏览器侧缩略图。
 *
 * 一本漫画/写真的封面原图往往有几千万像素，一页网格要同时挂几十张，浏览器会把
 * 每张都解码成整幅位图（单张几十 MB，几十张就是 GB 级），滚动时合成器一直在换页，
 * 于是掉帧。这里把封面在**挂上 DOM 之前**用 createImageBitmap 的 resize 选项解码到
 * 3:4 卡片够用的宽度，再编码成 webp，网格里只剩几十 KB 的小图。
 *
 * 三条纪律：
 * - 只做一次：按源地址缓存，重复挂载直接命中；
 * - 有上限：缓存满了按插入顺序回收对象 URL，不无限涨；
 * - 限并发：解码排队，最多同时 4 张，避免一次性把主线程压住。
 */

const THUMB_WIDTH = 360;
const MAX_ENTRIES = 480;
const MAX_CONCURRENT = 4;
/** 卡片宽高比（宽/高）的收敛范围：太高的竖图会让一张卡占满一屏，太宽的长图又只剩一条。 */
const RATIO_MIN = 0.5;
const RATIO_MAX = 1.8;

export type PhotoCoverThumb = {
  /** 可以画进 <img src> 的地址。 */
  url: string;
  /** 原图宽高比（宽/高）。瀑布流按它定卡片高度，横图不再被裁。 */
  ratio: number;
};

const thumbBySource = new Map<string, PhotoCoverThumb>();
const pendingBySource = new Map<string, Promise<PhotoCoverThumb | null>>();
const failedSources = new Set<string>();

let activeCount = 0;
const waiters: Array<() => void> = [];

function acquireSlot(): Promise<void> {
  if (activeCount < MAX_CONCURRENT) {
    activeCount += 1;
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    waiters.push(() => {
      activeCount += 1;
      resolve();
    });
  });
}

function releaseSlot() {
  activeCount = Math.max(0, activeCount - 1);
  const next = waiters.shift();
  if (next) next();
}

function rememberThumb(source: string, thumb: PhotoCoverThumb) {
  thumbBySource.set(source, thumb);
  while (thumbBySource.size > MAX_ENTRIES) {
    const oldest = thumbBySource.keys().next();
    if (oldest.done) break;
    const stale = thumbBySource.get(oldest.value);
    thumbBySource.delete(oldest.value);
    if (stale) URL.revokeObjectURL(stale.url);
  }
}

function clampRatio(width: number, height: number) {
  if (!(width > 0) || !(height > 0)) return 0.75;
  return Math.min(RATIO_MAX, Math.max(RATIO_MIN, width / height));
}

async function encodeThumb(source: string): Promise<PhotoCoverThumb | null> {
  if (typeof document === "undefined" || typeof createImageBitmap !== "function") return null;

  await acquireSlot();
  try {
    const response = await fetch(source);
    if (!response.ok) return null;
    const blob = await response.blob();
    if (!blob.type.startsWith("image/") && !source.toLowerCase().endsWith(".webp")) return null;

    let bitmap: ImageBitmap;
    try {
      bitmap = await createImageBitmap(blob, { resizeWidth: THUMB_WIDTH, resizeQuality: "medium" });
    } catch {
      bitmap = await createImageBitmap(blob);
    }

    const ratio = clampRatio(bitmap.width, bitmap.height);
    const width = Math.max(1, Math.min(bitmap.width, THUMB_WIDTH));
    const height = Math.max(1, Math.round((bitmap.height / Math.max(1, bitmap.width)) * width));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) {
      bitmap.close();
      return null;
    }
    context.drawImage(bitmap, 0, 0, width, height);
    bitmap.close();

    const encoded = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob(resolve, "image/webp", 0.82);
    });
    if (!encoded) return null;
    return { url: URL.createObjectURL(encoded), ratio };
  } catch {
    return null;
  } finally {
    releaseSlot();
  }
}

/** 已经做好的缩略图（同步命中，用来避免首帧闪一下原图）。 */
export function peekPhotoCoverThumb(source: string | null | undefined): PhotoCoverThumb | null {
  if (!source) return null;
  return thumbBySource.get(source) ?? null;
}

export function getPhotoCoverThumb(source: string): Promise<PhotoCoverThumb | null> {
  const cached = thumbBySource.get(source);
  if (cached) return Promise.resolve(cached);
  if (failedSources.has(source)) return Promise.resolve(null);
  const running = pendingBySource.get(source);
  if (running) return running;

  const task = encodeThumb(source).then((thumb) => {
    pendingBySource.delete(source);
    if (thumb) rememberThumb(source, thumb);
    else failedSources.add(source);
    return thumb;
  });
  pendingBySource.set(source, task);
  return task;
}

export type PhotoCoverThumbState = {
  /** 可以画进 <img src> 的地址；缩略图没好之前是 null。 */
  thumbUrl: string | null;
  /** 原图宽高比；没好之前是 null，卡片按默认 3:4 占位。 */
  ratio: number | null;
  /** 还在做，此时先画占位而不是原图，不然等于白优化。 */
  isPending: boolean;
};

type ThumbState = { source: string | null; thumb: PhotoCoverThumb | null; isPending: boolean };

export function usePhotoCoverThumb(source: string | null | undefined): PhotoCoverThumbState {
  const [state, setState] = useState<ThumbState>(() => ({
    source: source ?? null,
    thumb: peekPhotoCoverThumb(source),
    isPending: Boolean(source) && !peekPhotoCoverThumb(source) && !failedSources.has(source ?? ""),
  }));

  useEffect(() => {
    if (!source) {
      setState({ source: null, thumb: null, isPending: false });
      return;
    }
    const cached = peekPhotoCoverThumb(source);
    if (cached) {
      setState({ source, thumb: cached, isPending: false });
      return;
    }
    let cancelled = false;
    setState({ source, thumb: null, isPending: !failedSources.has(source) });
    void getPhotoCoverThumb(source).then((thumb) => {
      if (cancelled) return;
      setState({ source, thumb, isPending: false });
    });
    return () => {
      cancelled = true;
    };
  }, [source]);

  // 源地址换过、还没轮到 effect 跑之前，先别把上一张的缩略图贴到新卡上。
  if (state.source !== (source ?? null)) {
    return { thumbUrl: null, ratio: null, isPending: Boolean(source) };
  }
  return { thumbUrl: state.thumb?.url ?? null, ratio: state.thumb?.ratio ?? null, isPending: state.isPending };
}
