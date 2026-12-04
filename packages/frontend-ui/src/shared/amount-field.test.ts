import { describe, expect, it } from "vitest";

import { formatAmountText, formatGrouped } from "./amount-field.js";

describe("formatGrouped", () => {
  it("groups the digits of a whole amount", () => {
    expect(formatGrouped("1234567")).toBe("1,234,567");
    expect(formatGrouped("1,234")).toBe("1,234");
    expect(formatGrouped("")).toBe("");
  });

  it("does not regroup an amount that is not a whole number", () => {
    expect(formatGrouped("1.5")).toBe("1.5");
    expect(formatGrouped("-500")).toBe("-500");
  });
});

describe("signed amount text", () => {
  it("shows a negative 元入金 with △ and leaves other amounts unsigned", () => {
    expect(formatAmountText("-200000", true)).toBe("△200,000");
    expect(formatAmountText("△200,000", true)).toBe("△200,000");
    expect(formatAmountText("ー5000", true)).toBe("△5,000");
    expect(formatAmountText("▲5000", true)).toBe("△5,000");
    expect(formatAmountText("200000", true)).toBe("200,000");
    expect(formatAmountText("", true)).toBe("");
    expect(formatAmountText("-200000", false)).toBe("-200000");
  });
});
