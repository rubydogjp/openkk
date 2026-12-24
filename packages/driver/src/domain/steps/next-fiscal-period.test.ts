import { describe, expect, it } from "vitest";

import {
  entryRecord,
  type EntryRecordOverrides,
} from "../../../test-support/entry-record.js";
import {
  buildNextFiscalPeriodSuggestion,
  findCreatedNextFiscalPeriod,
  isOpeningCarryoverCandidate,
  isReadyForCarryover,
  suggestNewFiscalPeriodDates,
} from "./next-fiscal-period.js";

describe("buildNextFiscalPeriodSuggestion", () => {
  it("suggests the next calendar year for a calendar-year period", () => {
    expect(buildNextFiscalPeriodSuggestion("2026-12-31")).toEqual({
      name: "2027年分",
      startDate: "2027-01-01",
      endDate: "2027-12-31",
    });
  });

  it("preserves non-calendar fiscal period month and day boundaries", () => {
    expect(buildNextFiscalPeriodSuggestion("2026-03-31")).toEqual({
      name: "2027年分",
      startDate: "2026-04-01",
      endDate: "2027-03-31",
    });
  });

  it("ends the next period on the last day of February, also in a leap year", () => {
    expect(buildNextFiscalPeriodSuggestion("2027-02-28")).toMatchObject({
      startDate: "2027-03-01",
      endDate: "2028-02-29",
    });
    expect(buildNextFiscalPeriodSuggestion("2028-02-29")).toMatchObject({
      startDate: "2028-03-01",
      endDate: "2029-02-28",
    });
  });

  it("gives a period that starts on a leap day the longest year it may have", () => {
    expect(buildNextFiscalPeriodSuggestion("2028-02-28")).toEqual({
      name: "2029年分",
      startDate: "2028-02-29",
      endDate: "2029-02-28",
    });
  });
});

describe("suggestNewFiscalPeriodDates", () => {
  const period = (
    id: string,
    startDate: string,
    endDate: string,
    archiveStatus: "active" | "purged" = "active",
  ) => ({ id, startDate, endDate, archiveStatus });
  const DECEMBER_2026 = new Date(2026, 11, 10);

  it("suggests the calendar year of today while no period covers it", () => {
    expect(suggestNewFiscalPeriodDates(DECEMBER_2026, [])).toEqual({
      startDate: "2026-01-01",
      endDate: "2026-12-31",
    });
    expect(
      suggestNewFiscalPeriodDates(DECEMBER_2026, [
        period("fp-2025", "2025-01-01", "2025-12-31"),
        period("fp-2026", "2026-01-01", "2026-12-31", "purged"),
      ]),
    ).toEqual({ startDate: "2026-01-01", endDate: "2026-12-31" });
  });

  it("suggests the year after the latest period once the calendar year of today is taken", () => {
    expect(
      suggestNewFiscalPeriodDates(DECEMBER_2026, [
        period("fp-2026", "2026-01-01", "2026-12-31"),
      ]),
    ).toEqual({ startDate: "2027-01-01", endDate: "2027-12-31" });
    expect(
      suggestNewFiscalPeriodDates(DECEMBER_2026, [
        period("fp-2027", "2027-01-01", "2027-12-31"),
        period("fp-2026", "2026-01-01", "2026-12-31"),
      ]),
    ).toEqual({ startDate: "2028-01-01", endDate: "2028-12-31" });
    expect(
      suggestNewFiscalPeriodDates(DECEMBER_2026, [
        period("fp-fy2026", "2026-04-01", "2027-03-31"),
      ]),
    ).toEqual({ startDate: "2027-04-01", endDate: "2028-03-31" });
  });

  it("suggests the year before until March 15, while no period covers it", () => {
    const year2026 = { startDate: "2026-01-01", endDate: "2026-12-31" };
    const year2027 = { startDate: "2027-01-01", endDate: "2027-12-31" };
    const LAST_FILING_DAY = new Date(2027, 2, 15);

    expect(suggestNewFiscalPeriodDates(new Date(2027, 0, 1), [])).toEqual(
      year2026,
    );
    expect(suggestNewFiscalPeriodDates(LAST_FILING_DAY, [])).toEqual(year2026);
    expect(suggestNewFiscalPeriodDates(new Date(2027, 2, 16), [])).toEqual(
      year2027,
    );
    expect(
      suggestNewFiscalPeriodDates(LAST_FILING_DAY, [
        period("fp-2027", year2027.startDate, year2027.endDate),
      ]),
    ).toEqual(year2026);
    expect(
      suggestNewFiscalPeriodDates(LAST_FILING_DAY, [
        period("fp-2026", year2026.startDate, year2026.endDate),
      ]),
    ).toEqual(year2027);
  });
});

describe("findCreatedNextFiscalPeriod", () => {
  const year2026 = {
    id: "fp-2026",
    startDate: "2026-01-01",
    endDate: "2026-12-31",
    archiveStatus: "active" as const,
  };
  const year2027 = {
    id: "fp-2027",
    startDate: "2027-01-01",
    endDate: "2027-12-31",
    archiveStatus: "active" as const,
  };
  const year2028 = {
    id: "fp-2028",
    startDate: "2028-01-01",
    endDate: "2028-12-31",
    archiveStatus: "active" as const,
  };

  it("finds the period that already covers the suggested next dates", () => {
    expect(
      findCreatedNextFiscalPeriod(year2026, [year2028, year2026, year2027]),
    ).toBe(year2027);
  });

  it("counts only the period that starts the day after, whatever its end", () => {
    const halfYear = { ...year2027, endDate: "2027-06-30" };
    const startsLater = {
      ...year2027,
      startDate: "2027-04-01",
      endDate: "2028-03-31",
    };

    expect(findCreatedNextFiscalPeriod(year2026, [year2026, halfYear])).toBe(
      halfYear,
    );
    expect(
      findCreatedNextFiscalPeriod(year2026, [year2026, startsLater]),
    ).toBeNull();
  });

  it("finds nothing when no later period exists or the earliest one leaves the next dates free", () => {
    const earlier = {
      ...year2027,
      id: "fp-2025",
      startDate: "2025-01-01",
      endDate: "2025-12-31",
    };

    expect(
      findCreatedNextFiscalPeriod(year2026, [year2026, earlier]),
    ).toBeNull();
    expect(
      findCreatedNextFiscalPeriod(year2026, [year2026, year2028]),
    ).toBeNull();
  });

  it("does not count a period whose data was deleted", () => {
    const purged = { ...year2027, archiveStatus: "purged" as const };

    expect(
      findCreatedNextFiscalPeriod(year2026, [year2026, purged]),
    ).toBeNull();
  });
});

describe("isOpeningCarryoverCandidate", () => {
  const year2026 = { masterSetId: "jp-2026", endDate: "2026-12-31" };
  const atYearEnd = { date: "2026-12-31" };

  it.each(["商品", "棚卸資産", "製品", "原材料", "仕掛品"])(
    "does not offer the inventory entry for %s, which the year-end inventory entries handle",
    (inventory) => {
      expect(
        isOpeningCarryoverCandidate(
          entryRecord({
            ...atYearEnd,
            debit: inventory,
            debitType: "asset",
            debitAmount: "50,000",
            credit: "期末商品棚卸高",
            creditType: "cost_of_sales",
            creditAmount: "50,000",
          }),
          year2026,
        ),
      ).toBe(false);
    },
  );

  it("offers balanced accruals and excludes settlements and trade receivables", () => {
    const base = {
      ...atYearEnd,
      debit: "消耗品費",
      debitType: "expense" as const,
      debitAmount: "1,000",
      creditAmount: "1,000",
    };
    expect(
      isOpeningCarryoverCandidate(
        entryRecord({ credit: "未払金", creditType: "liability" }, base),
        year2026,
      ),
    ).toBe(true);
    expect(
      isOpeningCarryoverCandidate(
        entryRecord({ credit: "普通預金", creditType: "asset" }, base),
        year2026,
      ),
    ).toBe(false);
    expect(
      isOpeningCarryoverCandidate(
        entryRecord({ credit: "買掛金", creditType: "liability" }, base),
        year2026,
      ),
    ).toBe(false);
    expect(
      isOpeningCarryoverCandidate(
        entryRecord(
          { credit: "未払金", creditType: "liability", creditAmount: "999" },
          base,
        ),
        year2026,
      ),
    ).toBe(false);
  });

  it("offers an entry of the year only on the last day of the period, unless it uses an accrual (前払費用・未払費用・未収収益・前受収益・貯蔵品)", () => {
    const cardExpense: EntryRecordOverrides = {
      debit: "消耗品費",
      debitType: "expense",
      debitAmount: "1,000",
      credit: "未払金",
      creditType: "liability",
      creditAmount: "1,000",
    };
    const offered = (overrides: EntryRecordOverrides) =>
      isOpeningCarryoverCandidate(
        entryRecord({ ...cardExpense, ...overrides }),
        year2026,
      );

    expect(offered({ date: "2026-06-30" })).toBe(false);
    expect(offered({ date: "2026-12-31" })).toBe(true);
    expect(
      offered({
        date: "2026-06-30",
        credit: "未払費用",
      }),
    ).toBe(true);
    expect(
      offered({
        date: "2026-06-30",
        debit: "前払費用",
        debitType: "asset",
        credit: "保険料",
        creditType: "expense",
      }),
    ).toBe(true);
    expect(
      offered({
        date: "2026-06-30",
        debit: "貯蔵品",
        debitType: "asset",
        credit: "消耗品費",
        creditType: "expense",
      }),
    ).toBe(true);
    expect(
      offered({
        date: "2026-06-30",
        debit: "未収収益",
        debitType: "asset",
        credit: "受取利息",
        creditType: "revenue",
      }),
    ).toBe(true);
    expect(
      offered({
        date: "2026-06-30",
        debit: "受取利息",
        debitType: "revenue",
        credit: "前受収益",
        creditType: "liability",
      }),
    ).toBe(true);
    expect(
      offered({
        date: "2026-06-30",
        debit: "売掛金",
        debitType: "asset",
        credit: "売上",
        creditType: "revenue",
      }),
    ).toBe(false);
  });
});

describe("isReadyForCarryover", () => {
  it("accepts only a closed period whose documents were received", () => {
    expect(
      isReadyForCarryover({
        phase: "post_closing",
        documentsReceivedCompleted: true,
      }),
    ).toBe(true);
    expect(
      isReadyForCarryover({
        phase: "post_closing",
        documentsReceivedCompleted: false,
      }),
    ).toBe(false);
    expect(
      isReadyForCarryover({
        phase: "journalizing",
        documentsReceivedCompleted: true,
      }),
    ).toBe(false);
  });
});
