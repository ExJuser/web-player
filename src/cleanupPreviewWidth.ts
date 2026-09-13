/**
 * 库外文件清理页「清单 / 预览」两列的宽度（方案 A：可拖拽分栏）。
 *
 * 纯逻辑集中在这里：夹取范围、localStorage 读写、拖动位移换算。
 * 只放 UI 便利数据（宽度偏好），不进 playerDataStoreVersion。
 */
export const cleanupPreviewWidthMin = 260;
export const cleanupPreviewWidthMax = 760;
export const cleanupPreviewWidthDefault = 380;
/** 中间那条拖拽列占的宽度，算「清单最少留多少」时要扣掉它。 */
export const cleanupPreviewResizerWidth = 12;
/** 清单列至少留这么宽，否则拖到极限时清单会被挤没。 */
export const cleanupListMinWidth = 360;
export const cleanupPreviewWidthStorageKey = "web-player.cleanup.preview-width";

export function clampCleanupPreviewWidth(value: number, max: number = cleanupPreviewWidthMax): number {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return cleanupPreviewWidthDefault;
  const upper = Math.max(cleanupPreviewWidthMin, Number.isFinite(max) ? max : cleanupPreviewWidthMax);
  return Math.round(Math.min(upper, Math.max(cleanupPreviewWidthMin, numeric)));
}

/** 当前容器宽度下预览列最多能有多宽（给清单留够最小宽度）。 */
export function cleanupPreviewWidthLimit(containerWidth: number): number {
  const width = Number(containerWidth);
  if (!Number.isFinite(width) || width <= 0) return cleanupPreviewWidthMin;
  return clampCleanupPreviewWidth(width - cleanupListMinWidth - cleanupPreviewResizerWidth);
}

/** 拖动：指针向左移（deltaX 为负）预览变宽，向右移变窄。 */
export function cleanupPreviewWidthFromDrag(startWidth: number, deltaX: number, max?: number): number {
  return clampCleanupPreviewWidth(startWidth - (Number(deltaX) || 0), max);
}

type StorageLike = Pick<Storage, "getItem" | "setItem"> | null | undefined;

/** 读上次拖出来的宽度；没存过或存的是垃圾就返回 null，由调用方用默认值。 */
export function readCleanupPreviewWidth(storage: StorageLike): number | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(cleanupPreviewWidthStorageKey);
    if (raw === null || raw === "") return null;
    const numeric = Number(raw);
    if (!Number.isFinite(numeric)) return null;
    return clampCleanupPreviewWidth(numeric);
  } catch {
    // 隐私模式等场景下 localStorage 会抛异常：读不到就当没存过。
    return null;
  }
}

export function writeCleanupPreviewWidth(storage: StorageLike, width: number): void {
  if (!storage) return;
  try {
    storage.setItem(cleanupPreviewWidthStorageKey, String(clampCleanupPreviewWidth(width)));
  } catch {
    // 写不进去不影响本次拖拽，只是下次打开回到默认宽度。
  }
}
