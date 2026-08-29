export type ListboxNavigationKey = "ArrowUp" | "ArrowDown" | "Home" | "End";

export function moveListboxIndex(currentIndex: number, optionCount: number, key: ListboxNavigationKey) {
  if (optionCount <= 0) return -1;

  const normalizedIndex = currentIndex >= 0 && currentIndex < optionCount ? currentIndex : -1;

  switch (key) {
    case "ArrowDown":
      return normalizedIndex < 0 ? 0 : (normalizedIndex + 1) % optionCount;
    case "ArrowUp":
      return normalizedIndex < 0 ? optionCount - 1 : (normalizedIndex - 1 + optionCount) % optionCount;
    case "Home":
      return 0;
    case "End":
      return optionCount - 1;
  }
}
