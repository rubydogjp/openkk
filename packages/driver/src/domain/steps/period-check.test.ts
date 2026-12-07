import { describe, expect, it } from "vitest";

import {
  countDatedOutside,
  hasActiveFiscalPeriodOverlap,
  holdsTheOpeningOfItsStart,
  isFiscalPeriodUnfinished,
  usualPreClosingTimeOf,
  validateFiscalPeriodDates,
} from "./period-check.js";

describe("isFiscalPeriodUnfinished", () => {
  it("counts a period as unfinished up to and including its last day, compared by day", () => {
    expect(
      isFiscalPeriodUnfinished("2026-04-14", new Date(2026, 3, 14, 23, 59)),
    ).toBe(true);
    expect(isFiscalPeriodUnfinished("2026-04-14", new Date(2026, 3, 15))).toBe(
      false,
    );
  });

  it("counts a period that has not started yet as unfinished, so closing it early asks again", () => {
    expect(isFiscalPeriodUnfinished("2027-12-31", new Date(2026, 11, 15))).toBe(
      true,
    );
  });

  it("handles fiscal years that span a calendar year boundary", () => {
    expect(isFiscalPeriodUnfinished("2026-09-30", new Date(2026, 0, 15))).toBe(
      true,
    );
    expect(isFiscalPeriodUnfinished("2026-09-30", new Date(2026, 9, 1))).toBe(
      false,
    );
  });
});

describe("hasActiveFiscalPeriodOverlap", () => {
  const periods = [
    {
      id: "fp-active",
      startDate: "2026-01-01",
      endDate: "2026-12-31",
      archiveStatus: "active" as const,
    },
    {
      id: "fp-purged",
      startDate: "2025-01-01",
      endDate: "2025-12-31",
      archiveStatus: "purged" as const,
    },
  ];

  it("detects inclusive overlaps with active periods", () => {
    expect(
      hasActiveFiscalPeriodOverlap(
        { startDate: "2026-12-31", endDate: "2027-12-30" },
        periods,
        null,
      ),
    ).toBe(true);
  });

  it("ignores purged and explicitly excluded periods", () => {
    expect(
      hasActiveFiscalPeriodOverlap(
        { startDate: "2025-01-01", endDate: "2025-12-31" },
        periods,
        null,
      ),
    ).toBe(false);
    expect(
      hasActiveFiscalPeriodOverlap(
        { startDate: "2026-01-01", endDate: "2026-12-31" },
        periods,
        "fp-active",
      ),
    ).toBe(false);
  });
});

describe("validateFiscalPeriodDates", () => {
  it("accepts a valid inclusive date range", () => {
    expect(validateFiscalPeriodDates("2026-01-01", "2026-12-31", null)).toEqual(
      {
        ok: true,
      },
    );
    expect(validateFiscalPeriodDates("2026-01-01", "2026-01-01", null)).toEqual(
      {
        ok: true,
      },
    );
  });

  it("rejects invalid calendar dates", () => {
    expect(validateFiscalPeriodDates("2026-02-29", "2026-12-31", null)).toEqual(
      {
        ok: false,
        message: "期間の日付を正しく入力してください",
      },
    );
    expect(validateFiscalPeriodDates("2026-01-01", "2026-13-31", null)).toEqual(
      {
        ok: false,
        message: "期間の日付を正しく入力してください",
      },
    );
  });

  it("takes a period of up to one year, also across a leap day, and refuses a longer one unless it is stored so", () => {
    expect(validateFiscalPeriodDates("2026-04-01", "2027-03-31", null)).toEqual(
      {
        ok: true,
      },
    );
    expect(validateFiscalPeriodDates("2028-02-29", "2029-02-28", null)).toEqual(
      {
        ok: true,
      },
    );
    expect(validateFiscalPeriodDates("2026-04-01", "2027-04-01", null)).toEqual(
      {
        ok: false,
        message: "期間は 1 年以内にしてください",
      },
    );
    const stored = { startDate: "2026-04-01", endDate: "2027-06-30" };
    expect(
      validateFiscalPeriodDates(stored.startDate, stored.endDate, stored),
    ).toEqual({ ok: true });
  });

  it("rejects a range whose start date is after its end date", () => {
    expect(validateFiscalPeriodDates("2026-12-31", "2026-01-01", null)).toEqual(
      {
        ok: false,
        message: "期間の開始日は終了日以前にしてください",
      },
    );
  });
});

describe("countDatedOutside", () => {
  it("counts what is dated before the start or after the end, the first and the last day being inside", () => {
    const dates = { startDate: "2026-04-01", endDate: "2027-03-31" };
    const dated = [
      "2026-03-31",
      "2026-04-01",
      "2026-10-15",
      "2027-03-31",
      "2027-04-01",
    ].map((date) => ({ date }));

    expect(countDatedOutside(dated, dates)).toBe(2);
    expect(countDatedOutside(dated.slice(1, 4), dates)).toBe(0);
  });
});

describe("usualPreClosingTimeOf", () => {
  it("says February of the next year only for a period that ends on December 31, as the tax return is due then, and after the end for the others", () => {
    expect([
      usualPreClosingTimeOf("2026-12-31"),
      usualPreClosingTimeOf("2027-03-31"),
      usualPreClosingTimeOf("2026-12-30"),
    ]).toEqual(["翌2月ごろ", "期間が終わったあと", "期間が終わったあと"]);
  });
});

describe("holdsTheOpeningOfItsStart", () => {
  it("holds the start with an opening balance that is not 0 or an asset bought before the start, as the backend refuses a new start then", () => {
    expect(
      holdsTheOpeningOfItsStart({ balanceLines: [{ amount: 1 }] }, []),
    ).toBe(true);
    expect(
      holdsTheOpeningOfItsStart({ balanceLines: [] }, [
        { openingBookValue: 0 },
      ]),
    ).toBe(true);
    expect(
      holdsTheOpeningOfItsStart({ balanceLines: [{ amount: 0 }] }, [
        { openingBookValue: null },
      ]),
    ).toBe(false);
  });
});
