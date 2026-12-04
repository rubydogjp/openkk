import { describe, expect, it } from "vitest";

import {
  BUSINESS_RATE_UNITS_PER_ONE,
  businessRateOnTheUnit,
  formatBusinessRatePercent,
  isWholeAmountText,
  normalizeAmountInput,
  parseAmount,
  formatIsoLocalDate,
  parseBusinessRate,
  parseIsoLocalDate,
} from "./parse-utils.js";

describe("parseAmount", () => {
  it("treats non-finite numeric amounts as zero", () => {
    expect(parseAmount(Infinity)).toBe(0);
    expect(parseAmount(-Infinity)).toBe(0);
  });
});

describe("normalizeAmountInput", () => {
  it("turns full-width digits into ASCII and drops digit-group commas", () => {
    expect(normalizeAmountInput("１２，３４５")).toBe("12345");
    expect(normalizeAmountInput("12,345")).toBe("12345");
    expect(normalizeAmountInput("１、０００")).toBe("1000");
  });

  it("keeps every other character so a wrong amount is not silently changed", () => {
    expect(normalizeAmountInput("12,345.00")).toBe("12345.00");
    expect(normalizeAmountInput("-500")).toBe("-500");
    expect(normalizeAmountInput("500円")).toBe("500円");
  });
});

describe("isWholeAmountText", () => {
  it("accepts digits, digit-group commas and an empty value", () => {
    expect(isWholeAmountText("")).toBe(true);
    expect(isWholeAmountText("1,234")).toBe(true);
    expect(isWholeAmountText(" 500 ")).toBe(true);
  });

  it("rejects decimals, signs, units and full-width digits", () => {
    expect(isWholeAmountText("12345.00")).toBe(false);
    expect(isWholeAmountText("-500")).toBe(false);
    expect(isWholeAmountText("500円")).toBe(false);
    expect(isWholeAmountText("１２３")).toBe(false);
    expect(isWholeAmountText("1 000")).toBe(false);
  });
});

describe("parseBusinessRate", () => {
  it("treats non-finite rates as the default full business rate", () => {
    expect(parseBusinessRate("Infinity")).toBe(1);
    expect(parseBusinessRate("-Infinity")).toBe(1);
  });

  it("reads a rate typed in full-width digits or with a percent sign as the same rate", () => {
    expect(parseBusinessRate("５０")).toBe(0.5);
    expect(parseBusinessRate("50%")).toBe(0.5);
    expect(parseBusinessRate(" １２．５％ ")).toBe(0.125);
    expect(parseBusinessRate("３３。３３")).toBe(0.3333);
  });

  it("formats fractional backend rates without rounding to a whole percent", () => {
    expect(formatBusinessRatePercent(0.3333)).toBe("33.33");
    expect(formatBusinessRatePercent(0.29)).toBe("29");
  });

  it("shows a rate to the unit of one millionth the shares are taken with, so a third shows as 33.3333", () => {
    expect(BUSINESS_RATE_UNITS_PER_ONE).toBe(1_000_000);
    expect(formatBusinessRatePercent(1 / 3)).toBe("33.3333");
    expect(formatBusinessRatePercent(businessRateOnTheUnit(2 / 3))).toBe(
      "66.6667",
    );
    expect(businessRateOnTheUnit(1 / 3)).toBe(0.333333);
  });
});

describe("parseIsoLocalDate", () => {
  it("parses YYYY-MM-DD as a local calendar date", () => {
    const date = parseIsoLocalDate("2026-01-01");

    expect(date?.getFullYear()).toBe(2026);
    expect(date?.getMonth()).toBe(0);
    expect(date?.getDate()).toBe(1);
    expect(date?.getDay()).toBe(4);
  });

  it("rejects non-ISO date strings", () => {
    expect(parseIsoLocalDate("2026/01/01")).toBeNull();
    expect(parseIsoLocalDate("")).toBeNull();
  });

  it("rejects invalid calendar dates", () => {
    expect(parseIsoLocalDate("2026-02-29")).toBeNull();
    expect(parseIsoLocalDate("2026-13-01")).toBeNull();
  });
});

describe("formatIsoLocalDate", () => {
  it("writes back the same text that was read, with the year in four digits", () => {
    for (const text of ["2026-12-31", "0202-01-01", "0999-02-28"]) {
      const date = parseIsoLocalDate(text);
      expect(date).not.toBeNull();
      expect(formatIsoLocalDate(date!)).toBe(text);
    }
  });
});
