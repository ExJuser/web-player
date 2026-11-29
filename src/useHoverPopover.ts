import type { PointerEvent as ReactPointerEvent, RefObject } from "react";
import { useCallback, useEffect, useRef, useState } from "react";

type HoverPopoverOptions = {
  /** 鼠标悬停就展开；触屏、手写笔永远只认点击——手指没有"悬停"这回事。 */
  openOnHover?: boolean;
  /** 指针离开触发键/面板后隔多久收起，留给用户把指针从按钮搬到面板里的时间。 */
  closeDelay?: number;
  /** 按钮不可用时连面板也不该开。 */
  disabled?: boolean;
};

type HoverPopoverHandlers = {
  onPointerEnter: (event: ReactPointerEvent<HTMLElement>) => void;
  onPointerLeave: (event: ReactPointerEvent<HTMLElement>) => void;
  onPointerMove: (event: ReactPointerEvent<HTMLElement>) => void;
};

type HoverPopoverApi = {
  isOpen: boolean;
  triggerRef: RefObject<HTMLButtonElement | null>;
  panelRef: RefObject<HTMLDivElement | null>;
  open: () => void;
  close: (options?: { restoreFocus?: boolean }) => void;
  toggle: () => void;
  scheduleClose: () => void;
  cancelClose: () => void;
  triggerHandlers: HoverPopoverHandlers;
  panelHandlers: HoverPopoverHandlers;
};

const DEFAULT_CLOSE_DELAY = 300;

/**
 * 悬停即开的小浮层（音量滑轨、倍速列表）的开关契约。
 *
 * 三件事写一份，避免每个浮层各写一套以后行为走样：
 * ①指针进触发键就开、离开触发键或面板后隔 closeDelay 收起——留一段延迟，
 *   否则从按钮搬到面板之间的那几像素缝隙足够把它关掉；
 * ②浮层挂在 DOM 尾部（portal），所以"点外面"、"焦点走了"、"按 Esc" 都用
 *   document 级监听判断，而不是靠父元素冒泡；
 * ③Esc 只关浮层本身，并就地拦停——播放器的 Esc 是"退出全屏/影院"，
 *   不该在关一个音量条的时候顺手把全屏也退掉。
 */
export function useHoverPopover({
  openOnHover = true,
  closeDelay = DEFAULT_CLOSE_DELAY,
  disabled = false,
}: HoverPopoverOptions = {}): HoverPopoverApi {
  const [isOpen, setIsOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const closeTimerRef = useRef<number | null>(null);

  const cancelClose = useCallback(() => {
    if (closeTimerRef.current === null) return;
    window.clearTimeout(closeTimerRef.current);
    closeTimerRef.current = null;
  }, []);

  const open = useCallback(() => {
    if (disabled) return;
    cancelClose();
    setIsOpen(true);
  }, [cancelClose, disabled]);

  const close = useCallback((options?: { restoreFocus?: boolean }) => {
    cancelClose();
    setIsOpen(false);
    if (options?.restoreFocus) triggerRef.current?.focus({ preventScroll: true });
  }, [cancelClose]);

  const scheduleClose = useCallback(() => {
    cancelClose();
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = null;
      setIsOpen(false);
    }, closeDelay);
  }, [cancelClose, closeDelay]);

  const toggle = useCallback(() => {
    if (disabled) return;
    cancelClose();
    setIsOpen((current) => !current);
  }, [cancelClose, disabled]);

  // 卸载时把人留的定时器收掉，卸载后 setState 会报警；按钮被禁用时也立刻收起。
  useEffect(() => () => cancelClose(), [cancelClose]);

  useEffect(() => {
    if (!disabled) return;
    cancelClose();
    setIsOpen(false);
  }, [cancelClose, disabled]);

  useEffect(() => {
    if (!isOpen) return;

    const isInside = (target: EventTarget | null) => target instanceof Node
      && Boolean(triggerRef.current?.contains(target) || panelRef.current?.contains(target));

    const closeOnPointerDown = (event: PointerEvent) => {
      if (isInside(event.target)) return;
      setIsOpen(false);
    };
    const closeOnFocusIn = (event: FocusEvent) => {
      if (isInside(event.target)) return;
      setIsOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      event.stopPropagation();
      close({ restoreFocus: true });
    };

    document.addEventListener("pointerdown", closeOnPointerDown, true);
    document.addEventListener("focusin", closeOnFocusIn);
    document.addEventListener("keydown", closeOnEscape, true);
    return () => {
      document.removeEventListener("pointerdown", closeOnPointerDown, true);
      document.removeEventListener("focusin", closeOnFocusIn);
      document.removeEventListener("keydown", closeOnEscape, true);
    };
  }, [close, isOpen]);

  const handleTriggerPointerEnter = (event: ReactPointerEvent<HTMLElement>) => {
    if (!openOnHover || event.pointerType !== "mouse") return;
    open();
  };
  const handlePointerLeave = (event: ReactPointerEvent<HTMLElement>) => {
    if (!openOnHover || event.pointerType !== "mouse") return;
    scheduleClose();
  };
  // 面板里拖着滑轨挪来挪去时，指针越出面板边缘不算"离开"。
  const handlePointerMove = () => cancelClose();

  const triggerHandlers: HoverPopoverHandlers = {
    onPointerEnter: handleTriggerPointerEnter,
    onPointerLeave: handlePointerLeave,
    onPointerMove: handlePointerMove,
  };
  const panelHandlers: HoverPopoverHandlers = {
    onPointerEnter: handlePointerMove,
    onPointerLeave: handlePointerLeave,
    onPointerMove: handlePointerMove,
  };

  return {
    isOpen,
    triggerRef,
    panelRef,
    open,
    close,
    toggle,
    scheduleClose,
    cancelClose,
    triggerHandlers,
    panelHandlers,
  };
}
