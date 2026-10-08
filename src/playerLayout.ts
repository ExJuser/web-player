/**
 * 播放器双栏布局的纯口径（审计文档 E-5）。
 *
 * 这些数字以前散在 `App.tsx` 的两个地方各算一遍：
 * - 「自适应列宽」effect（读一堆计算样式后算播放器/侧边列表宽度）
 * - 「拖拽侧边列表」指针处理（同一套 min/max/clamp 又写一遍）
 *
 * 两处的列间距兜底还不一样（12 与 16），并且都写成 `parseFloat(...) || 兜底`——
 * 计算样式里 `gap: 0`（影院/全屏变体）是**合法值**，被当成「没读到」后会多减 12~16px。
 * 现在统一走 `parseCssNumber`：只有真读不到（NaN）才用兜底。
 */

export const playlistResizeMinWidth = 400;
export const playlistResizeDefaultWidth = 460;
export const playlistResizeMaxWidth = 560;
/** 自适应分配时允许的侧边列表最小宽度：比手动可拖的最小值更小，窄屏也能先把画面放下。 */
export const playlistAutoFitMinWidth = 280;
/** 播放器列的硬下限：低于它画面实在太小，宁可让侧边列表更窄。 */
export const minPlayerWidth = 420;
/** 窄于此视口宽度不启用双栏自适应（单栏布局由 CSS 负责）。 */
export const adaptiveColumnsMinViewportWidth = 980;
/** 自适应列宽的容差：差异小于它就不重排，避免 1px 抖动反复触发布局。 */
export const adaptiveColumnsTolerance = 2;
/** 播放器列的竖向最小可用高度与画面最小高度。 */
export const adaptiveMinFrameHeight = 240;
export const adaptiveMinVideoHeight = 180;

export type AdaptivePlayerColumns = {
  playerWidth: number;
  playerHeight: number;
  playlistWidth: number;
};

/** 计算样式里的数值：`0px` 是合法值，不能写成 `|| 兜底`（会把 0 当成"没读到"）。 */
export function parseCssNumber(value: string | undefined | null, fallback: number) {
  const parsed = Number.parseFloat(String(value ?? ""));
  return Number.isFinite(parsed) ? parsed : fallback;
}

/**
 * 侧边列表在当前可用宽度下能取到的最大值。
 * 手动拖拽与自适应分配共用这一份：两处各写一遍时，改了一处另一处就会漂。
 */
export function resolvePlaylistMaxWidth({
  availableWidth,
  columnGap,
  minPlayer = minPlayerWidth,
}: {
  availableWidth: number;
  columnGap: number;
  minPlayer?: number;
}) {
  return Math.max(
    playlistResizeMinWidth,
    Math.min(playlistResizeMaxWidth, availableWidth - columnGap - minPlayer),
  );
}

/**
 * 自适应列宽：给定实测尺寸算出播放器列 / 画面 / 侧边列表的宽度。
 *
 * 返回 null 表示"不该由自适应接管"（视口太窄），调用方保持 `adaptiveColumns = null`。
 */
export function resolveAdaptivePlayerColumns({
  availableWidth,
  playerColumnHeight,
  topBarHeight,
  playerColumnGap,
  columnGap,
  frameBorderX,
  frameBorderY,
  playlistWidthOverride,
  videoAspectRatio,
  isVideoSideways,
  viewportWidth,
}: {
  /** 应用外壳内容宽度（已扣左右内边距）。 */
  availableWidth: number;
  /** 播放器列可用高度（顶栏之上整列）。 */
  playerColumnHeight: number;
  topBarHeight: number;
  /** 播放器列内部的行间距（顶栏与画面之间）。 */
  playerColumnGap: number;
  columnGap: number;
  frameBorderX: number;
  frameBorderY: number;
  /** 用户手动拖过的侧边列表宽度；null = 交给自适应。 */
  playlistWidthOverride: number | null;
  videoAspectRatio: number;
  isVideoSideways: boolean;
  viewportWidth: number;
}): AdaptivePlayerColumns | null {
  if (viewportWidth <= adaptiveColumnsMinViewportWidth) return null;

  const maxFrameHeight = Math.max(
    adaptiveMinFrameHeight,
    Math.floor(playerColumnHeight - topBarHeight - playerColumnGap),
  );
  const maxVideoHeight = Math.max(adaptiveMinVideoHeight, Math.floor(maxFrameHeight - frameBorderY));
  const minPlaylistWidth = playlistWidthOverride == null ? playlistAutoFitMinWidth : playlistResizeMinWidth;
  const sourceAspectRatio = Number.isFinite(videoAspectRatio) && videoAspectRatio > 0 ? videoAspectRatio : 16 / 9;
  const activeAspectRatio = isVideoSideways ? 1 / sourceAspectRatio : sourceAspectRatio;
  const maxVideoWidth = Math.max(1, Math.floor(availableWidth - columnGap - minPlaylistWidth - frameBorderX));

  let videoHeight = maxVideoHeight;
  let videoWidth = Math.round(videoHeight * activeAspectRatio);
  if (videoWidth > maxVideoWidth) {
    videoWidth = maxVideoWidth;
    videoHeight = Math.round(videoWidth / activeAspectRatio);
  }

  const remainingPlaylistWidth = Math.round(
    availableWidth - columnGap - Math.max(minPlayerWidth, videoWidth + frameBorderX),
  );
  /**
   * 自适应分配同样给侧边列表封顶，上限就是手动能拖到的最大值。
   * 竖屏影片铺满列高只需要很窄的播放器列（列高 × 视频宽高比），不封顶时剩余宽度全塞给列表，
   * 列表会被撑到 1500px 以上、条目卡片整片留白。封顶腾出来的宽度交给播放器列，
   * 播放器边框与顶部信息轨保持整列宽——不要去收窄或居中它们（那样顶栏和画面会缩成屏幕中间一条浮岛）。
   */
  const maxPlaylistWidth = Math.max(
    minPlaylistWidth,
    Math.min(playlistResizeMaxWidth, availableWidth - columnGap - minPlayerWidth),
  );
  const targetPlaylistWidth = playlistWidthOverride ?? remainingPlaylistWidth;
  const playlistWidth = Math.round(Math.min(Math.max(targetPlaylistWidth, minPlaylistWidth), maxPlaylistWidth));

  return {
    playerWidth: Math.max(minPlayerWidth, Math.round(availableWidth - columnGap - playlistWidth)),
    playerHeight: maxFrameHeight,
    playlistWidth,
  };
}

/** 两次自适应结果是否"基本没变"：差异都在容差内就沿用旧值，避免无意义重排。 */
export function isSameAdaptivePlayerColumns(
  previous: AdaptivePlayerColumns | null,
  next: AdaptivePlayerColumns,
  tolerance = adaptiveColumnsTolerance,
) {
  if (!previous) return false;
  return Math.abs(previous.playerWidth - next.playerWidth) < tolerance
    && Math.abs(previous.playerHeight - next.playerHeight) < tolerance
    && Math.abs(previous.playlistWidth - next.playlistWidth) < tolerance;
}
