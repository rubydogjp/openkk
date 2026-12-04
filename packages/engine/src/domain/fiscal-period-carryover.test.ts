import { describe, expect, it } from "vitest";

import {
  assertFiscalPeriodCanCarryOver,
  buildCarryoverOpeningBalances,
  buildCarryoverOpeningJournals,
} from "./fiscal-period-carryover.js";

const CLOSED_2025 = {
  endDate: "2025-12-31",
  phase: "post_closing" as const,
  documentsReceivedCompleted: true,
  archiveStatus: "active" as const,
};

describe("assertFiscalPeriodCanCarryOver", () => {
  it("carries over into the period that starts the day after the source ends", () => {
    expect(() =>
      assertFiscalPeriodCanCarryOver(CLOSED_2025, "2026-01-01"),
    ).not.toThrow();
    expect(() =>
      assertFiscalPeriodCanCarryOver(
        { ...CLOSED_2025, endDate: "2024-02-29" },
        "2024-03-01",
      ),
    ).not.toThrow();
  });

  it.each(["2027-01-01", "2026-01-02", "2025-12-31"])(
    "refuses a target starting %s, which does not follow the source directly",
    (startDate) => {
      expect(() =>
        assertFiscalPeriodCanCarryOver(CLOSED_2025, startDate),
      ).toThrow(
        "Carryover target must start the day after the source period ends",
      );
    },
  );
});

describe("buildCarryoverOpeningBalances", () => {
  it("folds the income row of the opening into 元入金, so no income row opens the next year", () => {
    const opening = buildCarryoverOpeningBalances({
      masterSetId: "jp-2026",
      openingBalanceLines: [
        { id: "a:現金", accountId: "a:現金", amount: 600_000 },
        { id: "l:元入金", accountId: "l:元入金", amount: 500_000 },
        {
          id: "l:青色申告特別控除前の所得金額",
          accountId: "l:青色申告特別控除前の所得金額",
          amount: 100_000,
        },
      ],
      entries: [],
    });

    expect(
      Object.fromEntries(opening.map((line) => [line.accountId, line.amount])),
    ).toEqual({ "a:現金": 600_000, "l:元入金": 600_000 });
  });
});

describe("buildCarryoverOpeningJournals", () => {
  it("keeps the description of a reversal within 400 characters, however long the entry's was", () => {
    const line = (
      id: string,
      side: "debit" | "credit",
      bookAccountId: string,
    ) => ({
      id,
      side,
      bookAccountId,
      amount: 3_300,
      partnerName: "",
      taxCategoryId: "tax_out_of_scope",
      businessCategoryId: "biz_none",
    });
    const [journal] = buildCarryoverOpeningJournals({
      masterSetId: "jp-2026",
      startDate: "2027-01-01",
      entries: [
        {
          id: "entry-accrual",
          date: "2026-12-31",
          description: "通".repeat(400),
          localId: null,
          businessRate: 1,
          lines: [
            line("line-expense", "debit", "acct_communication"),
            line("line-accrued", "credit", "acct_liability_未払費用"),
          ],
        },
      ],
    });

    expect(journal?.description).toHaveLength(400);
    expect(journal?.description.startsWith("再振替: 通")).toBe(true);
  });

  it("numbers the reversals in order, so every store gives them the same ids whatever the ids of the entries", () => {
    const accrual = (id: string, amount: number) => ({
      id,
      date: "2026-12-31",
      description: "通信費の未払",
      localId: null,
      businessRate: 1,
      lines: [
        {
          id: `${id}-expense`,
          side: "debit" as const,
          bookAccountId: "acct_communication",
          amount,
          partnerName: "",
          taxCategoryId: "tax_out_of_scope",
          businessCategoryId: "biz_none",
        },
        {
          id: `${id}-accrued`,
          side: "credit" as const,
          bookAccountId: "acct_liability_未払費用",
          amount,
          partnerName: "",
          taxCategoryId: "tax_out_of_scope",
          businessCategoryId: "biz_none",
        },
      ],
    });

    const journals = buildCarryoverOpeningJournals({
      masterSetId: "jp-2026",
      startDate: "2027-01-01",
      entries: [
        accrual("archive-source-entry-7", 100),
        accrual("entry_x", 200),
      ],
    });

    expect(
      journals.map((journal) => [
        journal.id,
        journal.lines.map((line) => line.id),
      ]),
    ).toEqual([
      ["oc-1", ["oc-1-b", "oc-1-p"]],
      ["oc-2", ["oc-2-b", "oc-2-p"]],
    ]);
  });
});
