export const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[contenteditable="true"]',
  '[tabindex]:not([tabindex="-1"])',
].join(",");

function isDisabled(element: HTMLElement) {
  return element.matches(":disabled") || ("disabled" in element && Boolean((element as HTMLButtonElement).disabled));
}

export function isElementVisible(element: HTMLElement | null): element is HTMLElement {
  if (!element || element.hidden || element.getAttribute("aria-hidden") === "true" || element.closest('[aria-hidden="true"]')) return false;
  const style = window.getComputedStyle(element);
  if (style.display === "none" || style.visibility === "hidden") return false;
  const rect = element.getBoundingClientRect();
  return element.getClientRects().length > 0 && rect.width > 0 && rect.height > 0;
}

export function isFocusableElement(element: HTMLElement | null): element is HTMLElement {
  return Boolean(element && !isDisabled(element) && isElementVisible(element) && element.matches(FOCUSABLE_SELECTOR));
}

export function getFocusableElements(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(isFocusableElement);
}
