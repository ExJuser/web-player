import type {
  PhotoAlbumReadingMode,
  PhotoContinuousPageGap,
  PhotoReaderBackground,
  PhotoSingleFitMode,
} from "./playerTypes";

/**
 * 阅读器的口径只写在这里：选项表、缩放区间、沉浸常量、进度文案。
 *
 * 之前 `PhotoViewerHeader` 与 `PhotoViewerSection` 各抄了一份背景 / 间距选项，
 * 沉浸的边缘判定和 CSS 里的边缘高度也是三个数字各写各的。
 * 谁要展示或校验这些值，一律从这里 import，别再抄第二份。
 */

export type PhotoReaderSettingsGroupId = "background" | "pageGap" | "fitMode";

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
 * 判定只有这一处：连续阅读才有「图片间距」，单页才有「显示方式」。
 * 面板本身不判断模式，照着返回的数组渲染即可。
 */
export function getPhotoReaderSettingsGroups(input: {
  isContinuousReading: boolean;
  readerBackground: PhotoReaderBackground;
  pageGap: PhotoContinuousPageGap;
  singleFitMode: PhotoSingleFitMode;
}): PhotoReaderSettingsGroup[] {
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
      id: "fitMode",
      label: "单页显示",
      value: input.singleFitMode,
      options: photoSingleFitModeOptions,
    });
  }

  return groups;
}

/** 胶片条与沉浸进度共用的「137 / 180」。 */
export function formatPhotoReaderProgress(currentIndex: number, imageCount: number): string {
  const total = Math.max(0, imageCount);
  if (total === 0) return "0 / 0";
  const current = Math.min(Math.max(currentIndex + 1, 1), total);
  return `${current} / ${total}`;
}
