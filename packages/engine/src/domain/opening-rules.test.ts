import { describe, expect, it } from "vitest";

import { assertOpeningMatchesRules } from "./opening-rules.js";
import {
  MAX_ENTRY_IMPORT_ITEMS,
  MAX_ENTRY_IMPORT_LINES,
  MAX_ENTRY_LINES,
} from "./validation.js";

const PERIOD = { startDate: "2026-01-01", endDate: "2026-12-31" };

function line(
  id: string,
  side: "debit" | "credit",
  amount: number,
): {
  id: string;
  side: "debit" | "credit";
  bookAccountId: string;
  amount: number;
  partnerName: string;
  taxCategoryId: string;
  businessCategoryId: string;
} {
  return {
    id,
    side,
    bookAccountId: side === "debit" ? "acct_cash" : "acct_sales",
    amount,
    partnerName: "",
    taxCategoryId: "",
    businessCategoryId: "",
  };
}

function reversal(overrides: Record<string, unknown>) {
  return {
    id: "oj-1",
    date: "2026-01-01",
    description: "再振替: 12月分",
    businessRate: 1,
    lines: [line("d", "debit", 1000), line("c", "credit", 1000)],
    ...overrides,
  };
}

function check(journals: unknown[], completed: boolean) {
  return () =>
    assertOpeningMatchesRules(
      { balanceLines: [], journals },
      PERIOD,
      "Opening",
      { completed },
    );
}

describe("assertOpeningMatchesRules for the carried reversals", () => {
  it("accepts a balanced reversal inside the period", () => {
    expect(check([reversal({})], true)).not.toThrow();
  });

  it("refuses an unbalanced reversal", () => {
    expect(
      check(
        [
          reversal({
            lines: [line("d", "debit", 1000), line("c", "credit", 900)],
          }),
        ],
        false,
      ),
    ).toThrow(/Opening journal debit total .* must equal credit total/);
  });

  it("keeps a zero-value draft from an older book only while the opening is incomplete", () => {
    const draft = reversal({
      description: "",
      lines: [line("d", "debit", 0), line("c", "credit", 0)],
    });

    expect(check([draft], false)).not.toThrow();
    expect(check([draft], true)).toThrow(
      /Opening journal description is required/,
    );
    expect(check([{ ...draft, description: "期首再振替" }], true)).toThrow(
      /positive debit and credit lines/,
    );
  });

  it("refuses two reversals with the same id", () => {
    expect(check([reversal({}), reversal({})], false)).toThrow(/duplicate id/);
  });

  it("refuses more reversals or lines than an import may hold", () => {
    expect(
      check(
        Array(MAX_ENTRY_IMPORT_ITEMS + 1).fill(reversal({ lines: [] })),
        false,
      ),
    ).toThrow(/Opening journals exceed the 10,000 item limit/);
    const lines = Array(MAX_ENTRY_LINES).fill(line("x", "debit", 0));
    expect(
      check(
        Array.from(
          { length: MAX_ENTRY_IMPORT_LINES / MAX_ENTRY_LINES + 1 },
          (_, index) => reversal({ id: `journal-${index}`, lines }),
        ),
        false,
      ),
    ).toThrow(/Opening journal lines exceed the 100,000 line limit/);
  });

  it("refuses a reversal that is not an object, without a runtime type error", () => {
    expect(check([null], false)).toThrow(/Opening journal must be an object/);
  });

  it("refuses a reversal dated outside the period", () => {
    expect(check([reversal({ date: "2027-01-01", lines: [] })], false)).toThrow(
      /Opening journal date .* must be within fiscal period/,
    );
  });
});
