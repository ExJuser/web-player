import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type HTMLAttributes,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
} from "react";

import { createPortal } from "react-dom";

import { getFocusableElements, isFocusableElement } from "./dialogFocus";

export type DialogRegistration = {
  id: string;
  dialogRef: RefObject<HTMLElement | null>;
  onEscape: () => void;
  closeOnEscape: boolean;
  focusInitial: () => void;
};

type DialogStackContextValue = {
  getTopmost: () => DialogRegistration | null;
  ignoreNextFocusIn: () => void;
  isTopmost: (id: string) => boolean;
  registerDialog: (registration: DialogRegistration) => () => void;
};

const DialogStackContext = createContext<DialogStackContextValue | null>(null);

export function DialogStackProvider({ children }: { children: ReactNode }) {
  const registryRef = useRef<DialogRegistration[]>([]);
  const [activeDialogCount, setActiveDialogCount] = useState(0);
  const ignoredFocusInRef = useRef(false);
  const ignoredFocusInResetFrameRef = useRef<number | null>(null);

  const registerDialog = useCallback((registration: DialogRegistration) => {
    const nextRegistry = registryRef.current.filter((item) => item.id !== registration.id);
    nextRegistry.push(registration);
    registryRef.current = nextRegistry;
    setActiveDialogCount(nextRegistry.length);

    let isUnregistered = false;
    return () => {
      if (isUnregistered) return;
      isUnregistered = true;
      const remaining = registryRef.current.filter((item) => item.id !== registration.id);
      registryRef.current = remaining;
      setActiveDialogCount(remaining.length);
    };
  }, []);

  const getTopmost = useCallback(() => registryRef.current.at(-1) ?? null, []);
  const ignoreNextFocusIn = useCallback(() => {
    ignoredFocusInRef.current = true;
    if (ignoredFocusInResetFrameRef.current !== null) {
      window.cancelAnimationFrame(ignoredFocusInResetFrameRef.current);
    }
    ignoredFocusInResetFrameRef.current = window.requestAnimationFrame(() => {
      ignoredFocusInRef.current = false;
      ignoredFocusInResetFrameRef.current = null;
    });
  }, []);
  const isTopmost = useCallback((id: string) => registryRef.current.at(-1)?.id === id, []);

  useEffect(() => {
    if (!activeDialogCount) return undefined;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      const topmost = getTopmost();
      if (!topmost) return;
      event.preventDefault();
      event.stopPropagation();
      if (topmost.closeOnEscape) topmost.onEscape();
    };

    const handleFocusIn = (event: FocusEvent) => {
      if (ignoredFocusInRef.current) {
        ignoredFocusInRef.current = false;
        if (ignoredFocusInResetFrameRef.current !== null) {
          window.cancelAnimationFrame(ignoredFocusInResetFrameRef.current);
          ignoredFocusInResetFrameRef.current = null;
        }
        return;
      }
      const topmost = getTopmost();
      const target = event.target;
      const dialog = topmost?.dialogRef.current;
      if (!topmost || !dialog || (target instanceof Node && dialog.contains(target))) return;
      event.preventDefault();
      event.stopPropagation();
      topmost.focusInitial();
    };

    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("focusin", handleFocusIn);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("focusin", handleFocusIn);
    };
  }, [activeDialogCount, getTopmost]);

  const contextValue = useMemo(
    () => ({ getTopmost, ignoreNextFocusIn, isTopmost, registerDialog }),
    [getTopmost, ignoreNextFocusIn, isTopmost, registerDialog],
  );

  return (
    <DialogStackContext.Provider value={contextValue}>
      {children}
    </DialogStackContext.Provider>
  );
}

function useDialogStack() {
  const context = useContext(DialogStackContext);
  if (!context) throw new Error("ModalDialog must be rendered inside DialogStackProvider");
  return context;
}

export type ModalDialogSurfaceProps = Omit<
  HTMLAttributes<HTMLElement>,
  "aria-modal" | "className" | "children" | "onKeyDown" | "onMouseDown" | "role" | "tabIndex"
>;

export type ModalDialogProps = {
  open: boolean;
  labelledBy?: string;
  describedBy?: string;
  ariaLabel?: string;
  onClose: () => void;
  closeOnBackdrop?: boolean;
  closeOnEscape?: boolean;
  busy?: boolean;
  nested?: boolean;
  initialFocusRef?: RefObject<HTMLElement | null>;
  restoreFocusRef?: RefObject<HTMLElement | null>;
  dialogRef?: RefObject<HTMLElement | null>;
  className?: string;
  backdropClassName?: string;
  as?: "section" | "form" | "div";
  /**
   * 把遮罩挂到应用外壳 `.app-shell` 下，而不是就地渲染。
   * 就地渲染时，只要任一祖先带 transform / filter / contain，`position: fixed`
   * 的遮罩就会被困在那个祖先里（弹窗跑到超长容器的中下部，要滚动才能看见）。
   * 挂到 `.app-shell` 既能脱离这类包含块，又能继承外壳上的 `--archive-*` 主题变量。
   */
  portal?: boolean;
  surfaceProps?: ModalDialogSurfaceProps;
  children: ReactNode;
};

export function ModalDialog({
  open,
  labelledBy,
  describedBy,
  ariaLabel,
  onClose,
  closeOnBackdrop = true,
  closeOnEscape = true,
  busy = false,
  nested = false,
  initialFocusRef,
  restoreFocusRef,
  dialogRef,
  className,
  backdropClassName,
  as = "section",
  portal = false,
  surfaceProps,
  children,
}: ModalDialogProps) {
  const stack = useDialogStack();
  const registrationId = useId();
  const surfaceRef = useRef<HTMLElement | null>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const unregisterRef = useRef<(() => void) | null>(null);
  const isOpenRef = useRef(open);
  const onCloseRef = useRef(onClose);
  const busyRef = useRef(busy);
  const closeOnEscapeRef = useRef(closeOnEscape);
  const previousOpenRef = useRef(false);

  useLayoutEffect(() => {
    onCloseRef.current = onClose;
    busyRef.current = busy;
    closeOnEscapeRef.current = closeOnEscape;
    isOpenRef.current = open;
  }, [busy, closeOnEscape, onClose, open]);

  const setSurfaceRef = useCallback((element: HTMLElement | null) => {
    surfaceRef.current = element;
    if (dialogRef) dialogRef.current = element;
  }, [dialogRef]);

  const focusInitial = useCallback(() => {
    const surface = surfaceRef.current;
    if (!surface) return;
    const requested = initialFocusRef?.current ?? null;
    const marked = surface.querySelector<HTMLElement>('[data-dialog-initial-focus="true"], [data-dialog-initial-focus]');
    const target = isFocusableElement(requested) && surface.contains(requested)
      ? requested
      : isFocusableElement(marked)
        ? marked
        : getFocusableElements(surface)[0] ?? surface;
    target.focus({ preventScroll: true });
  }, [initialFocusRef]);

  const requestClose = useCallback(() => {
    if (busyRef.current) return;
    unregisterRef.current?.();
    unregisterRef.current = null;
    onCloseRef.current();
  }, []);

  useEffect(() => {
    if (!open) return undefined;
    const unregister = stack.registerDialog({
      id: registrationId,
      dialogRef: surfaceRef,
      onEscape: requestClose,
      closeOnEscape: closeOnEscapeRef.current,
      focusInitial,
    });
    unregisterRef.current = unregister;
    return () => {
      unregister();
      if (unregisterRef.current === unregister) unregisterRef.current = null;
    };
  }, [focusInitial, open, registrationId, requestClose, stack]);

  useLayoutEffect(() => {
    if (open && !previousOpenRef.current) {
      const restoreTarget = restoreFocusRef?.current ?? null;
      const activeElement = document.activeElement;
      openerRef.current = isFocusableElement(restoreTarget) && restoreTarget !== document.body
        ? restoreTarget
        : activeElement instanceof HTMLElement && activeElement !== document.body && isFocusableElement(activeElement)
          ? activeElement
          : null;
      previousOpenRef.current = true;
      window.requestAnimationFrame(() => {
        if (isOpenRef.current) focusInitial();
      });
      return;
    }
    if (!open && previousOpenRef.current) {
      previousOpenRef.current = false;
      const opener = openerRef.current;
      openerRef.current = null;
      window.requestAnimationFrame(() => {
        if (isFocusableElement(opener) && opener !== document.body) {
          stack.ignoreNextFocusIn();
          opener.focus({ preventScroll: true });
          return;
        }
        const topmost = stack.getTopmost();
        if (topmost) {
          stack.ignoreNextFocusIn();
          topmost.focusInitial();
          return;
        }
        stack.ignoreNextFocusIn();
        document.body.focus({ preventScroll: true });
      });
    }
  }, [focusInitial, open, restoreFocusRef, stack]);

  const handleBackdropPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget) return;
    event.preventDefault();
    event.stopPropagation();
    if (closeOnBackdrop && !busy) requestClose();
  };

  const handleSurfacePointerDown = (event: ReactPointerEvent<HTMLElement>) => {
    surfaceProps?.onPointerDown?.(event);
    event.stopPropagation();
  };

  const handleSurfaceKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.key !== "Tab" || event.defaultPrevented || !stack.isTopmost(registrationId)) return;
    const surface = surfaceRef.current;
    if (!surface) return;
    const focusableElements = getFocusableElements(surface);
    if (!focusableElements.length) {
      event.preventDefault();
      surface.focus({ preventScroll: true });
      return;
    }
    const activeElement = document.activeElement;
    const first = focusableElements[0];
    const last = focusableElements.at(-1)!;
    if (event.shiftKey ? activeElement === first || !surface.contains(activeElement) : activeElement === last) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus({ preventScroll: true });
    }
  };

  if (!open) return null;

  const Surface = as;
  const surfaceClassName = ["modal-dialog-surface", className].filter(Boolean).join(" ");
  const backdropClasses = ["modal-backdrop", nested ? "nested" : "", backdropClassName].filter(Boolean).join(" ");
  const portalHost = portal && typeof document !== "undefined"
    ? document.querySelector<HTMLElement>(".app-shell") ?? document.body
    : null;

  const dialog = (
    <div className={backdropClasses} role="presentation" onPointerDown={handleBackdropPointerDown}>
      <Surface
        {...surfaceProps}
        ref={setSurfaceRef}
        aria-label={ariaLabel}
        aria-labelledby={labelledBy}
        aria-describedby={describedBy}
        aria-modal="true"
        className={surfaceClassName}
        role="dialog"
        tabIndex={-1}
        onKeyDown={handleSurfaceKeyDown}
        onPointerDown={handleSurfacePointerDown}
      >
        {children}
      </Surface>
    </div>
  );

  return portalHost ? createPortal(dialog, portalHost) : dialog;
}
