import type {
  PhotoAlbumReadingMode,
  PhotoAutoPlayInterval,
  PhotoContinuousPageGap,
  PhotoReaderBackground,
  PhotoSingleFitMode,
  PhotoSinglePageLayout,
  PhotoSpreadCoverMode,
  PhotoSpreadDirection,
} from "./playerTypes";

/**
 * 阅读器的口径只写在这里：选项表、缩放区间、沉浸常量、进度文案。
 *
 * 之前 `PhotoViewerHeader` 与 `PhotoViewerSection` 各抄了一份背景 / 间距选项，
 * 沉浸的边缘判定和 CSS 里的边缘高度也是三个数字各写各的。
 * 谁要展示或校验这些值，一律从这里 import，别再抄第二份。
 */

export type PhotoReaderSettingsGroupId =
  | "background"
  | "pageGap"
  | "fitMode"
  | "pageLayout"
  | "spreadDirection"
  | "spreadCover"
  | "autoPlay";

export type PhotoReaderSettingsOption<Value extends string = string> = {
  value: Value;
  label: string;
};

export type PhotoReaderSettingsGroup = {
  id: PhotoReaderSettingsGroupId;
  label: string;
  value: string;
  options: Array<PhotoReaderSettingsOption>;
};

export const photoReaderBackgroundOptions: Array<PhotoReaderSettingsOption<PhotoReaderBackground>> = [
  { value: "black", label: "纯黑" },
  { value: "dark", label: "深灰" },
  { value: "light", label: "浅灰" },
  { value: "white", label: "白色" },
  { value: "sepia", label: "护眼" },
];

export const photoContinuousPageGapOptions: Array<PhotoReaderSettingsOption<PhotoContinuousPageGap>> = [
  { value: "none", label: "无缝" },
  { value: "narrow", label: "窄缝" },
  { value: "normal", label: "普通" },
  { value: "wide", label: "宽松" },
];

/** 单页的三种显示方式。`custom` 是拧过缩放之后的内部状态，不作为可点选项出现。 */
export const photoSingleFitModeOptions: Array<PhotoReaderSettingsOption<PhotoSingleFitMode>> = [
  { value: "fit", label: "适应窗口" },
  { value: "width", label: "适应宽度" },
  { value: "original", label: "原始大小" },
];

export const photoSinglePageLayoutOptions: Array<PhotoReaderSettingsOption<PhotoSinglePageLayout>> = [
  { value: "single", label: "单页" },
  { value: "double", label: "双页对开" },
];

export const photoSpreadDirectionOptions: Array<PhotoReaderSettingsOption<PhotoSpreadDirection>> = [
  { value: "ltr", label: "左 → 右" },
  { value: "rtl", label: "右 → 左（日漫）" },
];

export const photoSpreadCoverOptions: Array<PhotoReaderSettingsOption<PhotoSpreadCoverMode>> = [
  { value: "alone", label: "首图单页" },
  { value: "paired", label: "首图成对" },
];

export const photoAutoPlayIntervalOptions: Array<PhotoReaderSettingsOption<PhotoAutoPlayInterval>> = [
  { value: "0", label: "关闭" },
  { value: "3", label: "3 秒" },
  { value: "5", label: "5 秒" },
  { value: "10", label: "10 秒" },
];

export type PhotoSpreadIndices = {
  primaryIndex: number;
  secondaryIndex: number | null;
  leftIndex: number;
  rightIndex: number | null;
  isSpread: boolean;
};

function clampPhotoIndex(index: number, imageCount: number): number {
  if (imageCount <= 0) return 0;
  const normalized = Number.isFinite(index) ? Math.floor(index) : 0;
  return Math.min(Math.max(normalized, 0), imageCount - 1);
}

/**
 * 计算当前页在单页 / 双页对开下的可见页码与左右槽位顺序。
 *
 * `coverMode === "alone"` 时第 1 张（index 0）单独居中显示，第 2-3、4-5… 成对；
 * 尾页落单时 `secondaryIndex` 为 null，同样居中单页展示，不留空白半屏。
 */
export function resolvePhotoSpreadIndices(input: {
  imageCount: number;
  currentIndex: number;
  layout: PhotoSinglePageLayout;
  direction: PhotoSpreadDirection;
  coverMode: PhotoSpreadCoverMode;
}): PhotoSpreadIndices {
  const imageCount = Math.max(0, Math.floor(input.imageCount));
  const safeIndex = clampPhotoIndex(input.currentIndex, imageCount);
  if (input.layout !== "double" || imageCount <= 1) {
    return {
      primaryIndex: safeIndex,
      secondaryIndex: null,
      leftIndex: safeIndex,
      rightIndex: null,
      isSpread: false,
    };
  }

  if (input.coverMode === "alone" && safeIndex === 0) {
    return {
      primaryIndex: 0,
      secondaryIndex: null,
      leftIndex: 0,
      rightIndex: null,
      isSpread: false,
    };
  }

  const firstPairOffset = input.coverMode === "alone" ? 1 : 0;
  const pairStart = safeIndex - ((safeIndex - firstPairOffset) % 2);
  const pairEnd = pairStart + 1 < imageCount ? pairStart + 1 : null;
  if (pairEnd === null) {
    return {
      primaryIndex: pairStart,
      secondaryIndex: null,
      leftIndex: pairStart,
      rightIndex: null,
      isSpread: false,
    };
  }

  return {
    primaryIndex: pairStart,
    secondaryIndex: pairEnd,
    leftIndex: input.direction === "rtl" ? pairEnd : pairStart,
    rightIndex: input.direction === "rtl" ? pairStart : pairEnd,
    isSpread: true,
  };
}

/**
 * 计算逻辑翻页后的目标索引（`logicalDelta > 0` 为下一页，`< 0` 为上一页）。
 *
 * 在双页模式下直接按「跨页锚点」步进，避免最后一跨 `[6, 7]` 再点下一页被拆成单页 `[7]`。
 */
export function resolveNextPhotoSpreadIndex(input: {
  imageCount: number;
  currentIndex: number;
  logicalDelta: number;
  layout: PhotoSinglePageLayout;
  coverMode: PhotoSpreadCoverMode;
}): number {
  const imageCount = Math.max(0, Math.floor(input.imageCount));
  if (imageCount <= 0) return 0;
  const safeIndex = clampPhotoIndex(input.currentIndex, imageCount);
  const delta = Math.trunc(input.logicalDelta);
  if (delta === 0) return safeIndex;
  if (input.layout !== "double" || imageCount === 1) {
    return clampPhotoIndex(safeIndex + delta, imageCount);
  }

  const lastIndex = imageCount - 1;
  if (input.coverMode === "alone") {
    const currentAnchorIndex = safeIndex === 0 ? 0 : 1 + Math.floor((safeIndex - 1) / 2);
    const maxAnchorIndex = lastIndex === 0 ? 0 : 1 + Math.floor((lastIndex - 1) / 2);
    const nextAnchorIndex = Math.min(Math.max(currentAnchorIndex + delta, 0), maxAnchorIndex);
    return nextAnchorIndex === 0 ? 0 : 1 + (nextAnchorIndex - 1) * 2;
  }

  const currentAnchorIndex = Math.floor(safeIndex / 2);
  const maxAnchorIndex = Math.floor(lastIndex / 2);
  const nextAnchorIndex = Math.min(Math.max(currentAnchorIndex + delta, 0), maxAnchorIndex);
  return nextAnchorIndex * 2;
}

export type PhotoReaderZoomRange = {
  min: number;
  max: number;
  step: number;
  /** 滚轮 / 双击之外的定点缩放保留几位小数。 */
  precision: number;
};

export const photoReaderZoomRange: Record<PhotoAlbumReadingMode, PhotoReaderZoomRange> = {
  single: { min: 1, max: 5, step: 0.25, precision: 2 },
  continuous: { min: 0.5, max: 2, step: 0.1, precision: 1 },
};

/** 单页双击在「原始」与「2 倍」之间来回。 */
export const photoSingleDoubleClickZoom = 2;

/** 沉浸控件：多久没动静就自己藏起来。 */
export const photoReaderImmersiveRevealDelayMs = 1800;
/** 上下边缘的感应带高度，必须与 `.photo-immersive-edge` 的 CSS 高度一致。 */
export const photoReaderImmersiveEdgeHeightPx = 18;
/** 指针进入顶部这么多像素就算「想用控件」。 */
export const photoReaderImmersiveTopRevealPx = 72;
/** 指针进入底部这么多像素就算了。含胶片条 + 边缘带。 */
export const photoReaderImmersiveBottomRevealPx = 96;

export function clampPhotoReaderZoom(isContinuousReading: boolean, zoom: number): number {
  const range = photoReaderZoomRange[isContinuousReading ? "continuous" : "single"];
  const candidate = Number.isFinite(zoom) ? zoom : range.min;
  const clamped = Math.min(range.max, Math.max(range.min, candidate));
  return Number(clamped.toFixed(range.precision));
}

export function resolvePhotoReaderBackground(input: {
  readingMode: PhotoAlbumReadingMode;
  singleReaderBackground: PhotoReaderBackground;
  continuousReaderBackground: PhotoReaderBackground;
}): PhotoReaderBackground {
  return input.readingMode === "continuous" ? input.continuousReaderBackground : input.singleReaderBackground;
}

export function resolvePhotoReaderZoom(input: {
  readingMode: PhotoAlbumReadingMode;
  singleZoom: number;
  continuousZoom: number;
}): number {
  const isContinuousReading = input.readingMode === "continuous";
  return clampPhotoReaderZoom(isContinuousReading, isContinuousReading ? input.continuousZoom : input.singleZoom);
}

/**
 * 设置面板要显示哪几组。
 *
 * 判定只有这一处：连续阅读才有「图片间距」，单页才有「排版 / 显示 / 自动翻页」，
 * 双页时进一步展示「翻页方向」与「封面排版」。面板本身不判断模式，照着返回的数组渲染即可。
 */
export function getPhotoReaderSettingsGroups(input: {
  isContinuousReading: boolean;
  readerBackground: PhotoReaderBackground;
  pageGap: PhotoContinuousPageGap;
  singleFitMode: PhotoSingleFitMode;
  singlePageLayout?: PhotoSinglePageLayout;
  spreadDirection?: PhotoSpreadDirection;
  spreadCoverMode?: PhotoSpreadCoverMode;
  autoPlayInterval?: PhotoAutoPlayInterval;
}): PhotoReaderSettingsGroup[] {
  const pageLayout = input.singlePageLayout ?? "single";
  const spreadDirection = input.spreadDirection ?? "ltr";
  const spreadCoverMode = input.spreadCoverMode ?? "alone";
  const autoPlayInterval = input.autoPlayInterval ?? "0";

  const groups: PhotoReaderSettingsGroup[] = [
    {
      id: "background",
      label: "阅读背景",
      value: input.readerBackground,
      options: photoReaderBackgroundOptions,
    },
  ];

  if (input.isContinuousReading) {
    groups.push({
      id: "pageGap",
      label: "图片间距",
      value: input.pageGap,
      options: photoContinuousPageGapOptions,
    });
  } else {
    groups.push({
      id: "pageLayout",
      label: "页数排版",
      value: pageLayout,
      options: photoSinglePageLayoutOptions,
    });

    if (pageLayout === "double") {
      groups.push(
        {
          id: "spreadDirection",
          label: "翻页方向",
          value: spreadDirection,
          options: photoSpreadDirectionOptions,
        },
        {
          id: "spreadCover",
          label: "封面排版",
          value: spreadCoverMode,
          options: photoSpreadCoverOptions,
        },
      );
    } else {
      groups.push({
        id: "fitMode",
        label: "单页显示",
        value: input.singleFitMode,
        options: photoSingleFitModeOptions,
      });
    }

    groups.push({
      id: "autoPlay",
      label: "自动翻页",
      value: autoPlayInterval,
      options: photoAutoPlayIntervalOptions,
    });
  }

  return groups;
}

/** 胶片条与沉浸进度共用的「137 / 180」（双页对开时展示「137-138 / 180」）。 */
export function formatPhotoReaderProgress(
  currentIndex: number,
  imageCount: number,
  secondaryIndex?: number | null,
): string {
  const total = Math.max(0, imageCount);
  if (total === 0) return "0 / 0";
  const current = Math.min(Math.max(currentIndex + 1, 1), total);
  if (typeof secondaryIndex === "number" && secondaryIndex > currentIndex) {
    const second = Math.min(Math.max(secondaryIndex + 1, 1), total);
    return `${current}-${second} / ${total}`;
  }
  return `${current} / ${total}`;
}
