import { describe, expect, it } from "vitest";

import { isMenuKey, menuItemIndexAfter } from "./menu-keys.js";

describe("moving between the items of a menu with the keys", () => {
  it("goes down and up one item, and round from the last to the first and back", () => {
    expect(menuItemIndexAfter("ArrowDown", 0, 3)).toBe(1);
    expect(menuItemIndexAfter("ArrowDown", 2, 3)).toBe(0);
    expect(menuItemIndexAfter("ArrowUp", 1, 3)).toBe(0);
    expect(menuItemIndexAfter("ArrowUp", 0, 3)).toBe(2);
  });

  it("goes to the first or the last item with Home and End", () => {
    expect(menuItemIndexAfter("Home", 2, 3)).toBe(0);
    expect(menuItemIndexAfter("End", 0, 3)).toBe(2);
  });

  it("starts from the first item going down and from the last going up when no item has the focus", () => {
    expect(menuItemIndexAfter("ArrowDown", null, 3)).toBe(0);
    expect(menuItemIndexAfter("ArrowUp", null, 3)).toBe(2);
  });

  it("moves nowhere in a menu without items, and takes only the menu keys", () => {
    expect(menuItemIndexAfter("ArrowDown", null, 0)).toBeNull();
    expect(isMenuKey("ArrowDown")).toBe(true);
    expect(isMenuKey("Tab")).toBe(false);
  });
});
