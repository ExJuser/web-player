import type { CSSProperties, RefObject } from "react";
import { useCallback, useEffect, useLayoutEffect, useState } from "react";

export type AnchoredPanelBox = { top: number; left: number; width: number };

/** 面板横向怎么贴触发键：右对齐（老面板都是贴着齿轮向右收）、居中（音量那种窄条）、左对齐。 */
export type AnchoredPanelAlign = "start" | "center" | "end";

type AnchoredPanelOptions = {
  isOpen: boolean;
  triggerRef: RefObject<HTMLElement | null>;
  panelRef: RefObject<HTMLElement | null>;
  /** 桌面档的面板宽度；窄屏自动吃满视口两侧各留 gutter。 */
  width: number;
  /** 面板与视口四边的最小气口。 */
  gutter?: number;
  /** 面板与触发键之间的气口。 */
  gap?: number;
  /** 低于这个宽度改成贴底整宽浮层，否则桌面宽度会横跨整个小窗；传 0 表示永不整宽。 */
  sheetThreshold?: number;
  /** 水平对齐方式，默认 end 保持既有面板的贴右行为。 */
  align?: AnchoredPanelAlign;
};

const DEFAULT_GUTTER = 12;
const DEFAULT_GAP = 10;
const DEFAULT_SHEET_THRESHOLD = 720;
const DEFAULT_ALIGN: AnchoredPanelAlign = "end";

function anchorAlignedLeft(anchor: DOMRect, panelWidth: number, align: AnchoredPanelAlign): number {
  if (align === "center") return anchor.left + anchor.width / 2 - panelWidth / 2;
  if (align === "start") return anchor.left;
  return anchor.right - panelWidth;
}

/**
 * 挂在控制条上的弹出面板的定位与挂载点。
 *
 * 两件事写一份：①面板只能挂到 app-shell（或全屏元素）下——控制条有 overflow 收起动画、
 * 坞本身还有 backdrop-filter 的层叠上下文，留在里面既会被裁也压不住别的浮层；
 * ②盒子自己算——面板永远贴着触发键向上长，上方放不下才翻到下方，四边夹在 gutter 里，
 * 窄屏改成整宽，且绝不压住触发它的那条控制栏。
 */
export function useAnchoredPanel({
  isOpen,
  triggerRef,
  panelRef,
  width,
  gutter = DEFAULT_GUTTER,
  gap = DEFAULT_GAP,
  sheetThreshold = DEFAULT_SHEET_THRESHOLD,
  align = DEFAULT_ALIGN,
}: AnchoredPanelOptions): { portalTarget: HTMLElement | null; panelStyle: CSSProperties } {
  const [portalTarget, setPortalTarget] = useState<HTMLElement | null>(null);
  const [panelBox, setPanelBox] = useState<AnchoredPanelBox | null>(null);

  useEffect(() => {
    const resolvePortalTarget = () => {
      const fullscreenElement = document.fullscreenElement;
      if (fullscreenElement instanceof HTMLElement) {
        setPortalTarget(fullscreenElement);
        return;
      }
      setPortalTarget(document.querySelector<HTMLElement>(".app-shell") ?? document.body);
    };

    resolvePortalTarget();
    document.addEventListener("fullscreenchange", resolvePortalTarget);
    return () => document.removeEventListener("fullscreenchange", resolvePortalTarget);
  }, []);

  // 关了就把盒子清掉，下次开面板重新量一遍，不沿用上次的坐标。
  useEffect(() => {
    if (!isOpen) setPanelBox(null);
  }, [isOpen]);

  const positionPanel = useCallback(() => {
    const trigger = triggerRef.current;
    const panel = panelRef.current;
    if (!trigger || !panel) return;

    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;
    const isSheet = viewportWidth < sheetThreshold;
    const clampedWidth = Math.max(0, Math.min(isSheet ? viewportWidth - gutter * 2 : width, viewportWidth - gutter * 2));

    // 先把宽度写死再量高度：换行会改变高度，量两次会让面板在第一帧跳一下。
    panel.style.width = `${clampedWidth}px`;
    const panelHeight = panel.getBoundingClientRect().height;

    const anchor = trigger.getBoundingClientRect();
    const above = anchor.top - gap - panelHeight;
    const below = anchor.bottom + gap;
    const top = above >= gutter
      ? above
      : Math.min(below, Math.max(gutter, viewportHeight - gutter - panelHeight));
    const left = isSheet
      ? gutter
      : Math.min(
        Math.max(gutter, anchorAlignedLeft(anchor, clampedWidth, align)),
        Math.max(gutter, viewportWidth - gutter - clampedWidth),
      );

    setPanelBox({ left, top: Math.max(gutter, top), width: clampedWidth });
  }, [align, gap, gutter, panelRef, sheetThreshold, triggerRef, width]);

  useLayoutEffect(() => {
    if (!isOpen || !portalTarget) return;

    positionPanel();

    // 内容变了（多出一行、说明卡展开）高度就变，跟着重量一次。
    const panel = panelRef.current;
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => positionPanel());
    if (panel && observer) observer.observe(panel);
    // 面板自己滚的时候别重定位（否则一边滚一边量高度，位置会抖）。
    const handleScroll = (event: Event) => {
      const target = event.target;
      if (target instanceof Node && panelRef.current?.contains(target)) return;
      positionPanel();
    };
    window.addEventListener("resize", positionPanel);
    document.addEventListener("scroll", handleScroll, true);
    document.addEventListener("fullscreenchange", positionPanel);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", positionPanel);
      document.removeEventListener("scroll", handleScroll, true);
      document.removeEventListener("fullscreenchange", positionPanel);
    };
  }, [isOpen, panelRef, portalTarget, positionPanel]);

  const panelStyle: CSSProperties = panelBox
    ? { top: panelBox.top, left: panelBox.left, width: panelBox.width }
    : { top: 0, left: 0, width, visibility: "hidden" };

  return { portalTarget, panelStyle };
}
