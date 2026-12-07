import { describe, expect, it } from "vitest";

import {
  entryRowProblems,
  validateBusinessRate,
  validateEntryAmounts,
  validateEntryDate,
  validateEntryLineCount,
} from "./entry-edit-validation.js";

const BUSINESS_RATE_MESSAGE =
  "事業割合は 0、または 1 から 100 までの数 (小数は 2 桁まで) で入力してください";

describe("validateBusinessRate", () => {
  it("accepts the default blank value, boundaries, and decimals", () => {
    expect(validateBusinessRate("", null)).toBeNull();
    expect(validateBusinessRate("0", null)).toBeNull();
    expect(validateBusinessRate("33.5", null)).toBeNull();
    expect(validateBusinessRate("100", null)).toBeNull();
  });

  it("accepts a rate typed in full-width digits or with a percent sign, as the CSV import does", () => {
    expect(validateBusinessRate("５０", null)).toBeNull();
    expect(validateBusinessRate("50%", null)).toBeNull();
    expect(validateBusinessRate("１２．５％", null)).toBeNull();
    expect(validateBusinessRate("１０１", null)).not.toBeNull();
  });

  it("rejects non-decimal and out-of-range values", () => {
    for (const value of ["abc", "1e2", "-1", "100.1"]) {
      expect(validateBusinessRate(value, null)).toBe(BUSINESS_RATE_MESSAGE);
    }
  });

  it("rejects a rate between 0% and 1%, which the CSV of the period could not take back", () => {
    expect(validateBusinessRate("0.5", null)).toBe(BUSINESS_RATE_MESSAGE);
    expect(validateBusinessRate("1", null)).toBeNull();
    expect(validateBusinessRate("0.5", "0.5")).toBeNull();
    expect(validateBusinessRate("33.33", null)).toBeNull();
    expect(validateBusinessRate("33.333", null)).not.toBeNull();
    expect(validateBusinessRate("33.333", "33.333")).toBeNull();
    expect(validateBusinessRate("0.4", "0.5")).toBe(BUSINESS_RATE_MESSAGE);
  });
});

describe("validateEntryDate", () => {
  it("accepts both inclusive fiscal-period boundaries", () => {
    expect(
      validateEntryDate("2026-01-01", "2026-01-01", "2026-12-31"),
    ).toBeNull();
    expect(
      validateEntryDate("2026-12-31", "2026-01-01", "2026-12-31"),
    ).toBeNull();
  });

  it("rejects invalid calendar dates", () => {
    expect(validateEntryDate("2026-02-29", "2026-01-01", "2026-12-31")).toBe(
      "正しい日付を選択してください",
    );
  });

  it("rejects dates before and after the fiscal period", () => {
    const expected =
      "日付は会計期間 (2026/01/01〜2026/12/31) の範囲内で選択してください";

    expect(validateEntryDate("2025-12-31", "2026-01-01", "2026-12-31")).toBe(
      expected,
    );
    expect(validateEntryDate("2027-01-01", "2026-01-01", "2026-12-31")).toBe(
      expected,
    );
  });
});

describe("validateEntryAmounts", () => {
  it("accepts safe line amounts and totals", () => {
    expect(validateEntryAmounts(["500", "500"], ["1,000"])).toBeNull();
  });

  it("asks for whole amounts instead of dropping decimals or signs", () => {
    expect(validateEntryAmounts(["12345.00"], ["12345"])).toBe(
      "金額は 1 以上の整数で入力してください",
    );
    expect(validateEntryAmounts(["500"], ["-500"])).toBe(
      "金額は 1 以上の整数で入力してください",
    );
  });

  it("takes amounts up to the limit the refusal names, so the message holds", () => {
    expect(
      validateEntryAmounts(["9007000000000000"], ["9007000000000000"]),
    ).toBeNull();
  });

  it("rejects an unsafe line amount", () => {
    expect(validateEntryAmounts(["9007199254740993"], ["1"])).toMatch(
      /大きすぎます。9,007 兆円以下/,
    );
  });

  it("rejects an unsafe total even when each line is safe", () => {
    const half = "4503599627370496";

    expect(validateEntryAmounts([half, half], [half, half])).toMatch(
      /大きすぎます。9,007 兆円以下/,
    );
  });
});

describe("entryRowProblems", () => {
  const row = (
    debitAccountName: string,
    debitAmount: string,
    creditAccountName: string,
    creditAmount: string,
  ) => ({ debitAccountName, debitAmount, creditAccountName, creditAmount });
  const NONE = {
    debitAccount: false,
    creditAccount: false,
    debitAmount: false,
    creditAmount: false,
  };

  it("finds nothing in rows that are filled in, also on one side only", () => {
    expect(
      entryRowProblems([
        row("消耗品費", "1,000", "現金", "1,000"),
        row("通信費", "500", "", ""),
        row("", "", "現金", "500"),
      ]),
    ).toEqual([NONE, NONE, NONE]);
  });

  it("points at every empty field of a row without an amount", () => {
    expect(entryRowProblems([row("", "", "", "")])).toEqual([
      {
        debitAccount: true,
        creditAccount: true,
        debitAmount: true,
        creditAmount: true,
      },
    ]);
    expect(entryRowProblems([row("消耗品費", "", "現金", "0")])).toEqual([
      { ...NONE, debitAmount: true, creditAmount: true },
    ]);
  });

  it("points at the account missing beside an amount", () => {
    expect(entryRowProblems([row(" ", "1000", "", "")])).toEqual([
      { ...NONE, debitAccount: true },
    ]);
    expect(entryRowProblems([row("消耗品費", "1000", "", "1000")])).toEqual([
      { ...NONE, creditAccount: true },
    ]);
  });

  it("points at the amount that is not a whole number or is too large, and at no other", () => {
    expect(
      entryRowProblems([
        row("消耗品費", "12345.00", "現金", "12345"),
        row("通信費", "500", "現金", "9007199254740993"),
      ]),
    ).toEqual([
      { ...NONE, debitAmount: true },
      { ...NONE, creditAmount: true },
    ]);
  });

  it("points at every amount of a side whose total is too large while each amount is not", () => {
    const half = "4503599627370496";

    expect(
      entryRowProblems([
        row("消耗品費", half, "現金", "1"),
        row("通信費", half, "", ""),
        row("", "", "現金", "1"),
      ]),
    ).toEqual([
      { ...NONE, debitAmount: true },
      { ...NONE, debitAmount: true },
      NONE,
    ]);
  });
});

describe("validateEntryLineCount", () => {
  it("accepts the limit and rejects additional compound lines", () => {
    expect(validateEntryLineCount(1_000)).toBeNull();
    expect(validateEntryLineCount(1_001)).toMatch(/1,000件まで/);
  });
});
