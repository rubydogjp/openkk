export type MenuKey = "ArrowDown" | "ArrowUp" | "Home" | "End";

const MENU_KEYS: ReadonlySet<string> = new Set([
  "ArrowDown",
  "ArrowUp",
  "Home",
  "End",
]);

export const MENU_ITEM_SELECTOR = [
  '[role="menuitem"]',
  '[role="menuitemradio"]',
  '[role="menuitemcheckbox"]',
].join(",");

export function isMenuKey(key: string): key is MenuKey {
  return MENU_KEYS.has(key);
}

export function menuItemIndexAfter(
  key: MenuKey,
  currentIndex: number | null,
  itemCount: number,
): number | null {
  if (itemCount === 0) return null;
  const last = itemCount - 1;
  if (key === "Home") return 0;
  if (key === "End") return last;
  if (currentIndex == null) return key === "ArrowDown" ? 0 : last;
  if (key === "ArrowDown") return currentIndex === last ? 0 : currentIndex + 1;
  return currentIndex === 0 ? last : currentIndex - 1;
}
