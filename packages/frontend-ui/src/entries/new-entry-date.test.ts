import { describe, expect, it } from "vitest";

import { newEntryDefaultDate } from "./new-entry-date.js";

const YEAR_2026 = {
  periodStartDate: "2026-01-01",
  periodEndDate: "2026-12-31",
};
const TODAY = new Date(2026, 10, 22);

describe("newEntryDefaultDate", () => {
  it("takes today while today's month is shown", () => {
    expect(
      newEntryDefaultDate({
        today: TODAY,
        displayedMonth: { year: 2026, month: 11 },
        ...YEAR_2026,
      }),
    ).toBe("2026-11-22");
  });

  it("takes the first day of another month that is shown, so the entry stays in that month", () => {
    expect(
      newEntryDefaultDate({
        today: TODAY,
        displayedMonth: { year: 2026, month: 3 },
        ...YEAR_2026,
      }),
    ).toBe("2026-03-01");
  });

  it("takes the first day of the period when it starts in the middle of the month shown", () => {
    expect(
      newEntryDefaultDate({
        today: TODAY,
        displayedMonth: { year: 2026, month: 4 },
        periodStartDate: "2026-04-15",
        periodEndDate: "2027-04-14",
      }),
    ).toBe("2026-04-15");
  });

  it("takes the first day of the month shown when today is outside the period", () => {
    expect(
      newEntryDefaultDate({
        today: TODAY,
        displayedMonth: { year: 2025, month: 11 },
        periodStartDate: "2025-01-01",
        periodEndDate: "2025-12-31",
      }),
    ).toBe("2025-11-01");
  });
});
