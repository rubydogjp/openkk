import { describe, expect, it } from "vitest";

import {
  hasLegacyUnmovedFiscalPeriodNotSeen,
  legacyUnmovedFiscalPeriodsMessage,
  legacyUnmovedFiscalPeriodsSeenValue,
} from "./legacy-unmoved-fiscal-periods.js";

const PERIOD_2024 = {
  fiscalPeriodId: "fp-2024",
  name: "2024年分",
  startDate: "2024-01-01",
  endDate: "2024-12-31",
};
const PERIOD_WITHOUT_ID = {
  fiscalPeriodId: null,
  name: "2023年分",
  startDate: "2023-01-01",
  endDate: "2023-12-31",
};

describe("legacyUnmovedFiscalPeriodsMessage", () => {
  it("counts the periods that could not be moved", () => {
    expect(legacyUnmovedFiscalPeriodsMessage(2)).toBe(
      "前の版から移せなかった会計期間が 2 件あります",
    );
  });
});

describe("hasLegacyUnmovedFiscalPeriodNotSeen", () => {
  it("is true for every period until the notice has been closed", () => {
    expect(hasLegacyUnmovedFiscalPeriodNotSeen([PERIOD_2024], null)).toBe(true);
    expect(hasLegacyUnmovedFiscalPeriodNotSeen([], null)).toBe(false);
  });

  it("is false for the periods listed when the notice was closed, also after one of them leaves the list", () => {
    const seen = legacyUnmovedFiscalPeriodsSeenValue([
      PERIOD_2024,
      PERIOD_WITHOUT_ID,
    ]);

    expect(
      hasLegacyUnmovedFiscalPeriodNotSeen(
        [{ ...PERIOD_2024 }, { ...PERIOD_WITHOUT_ID }],
        seen,
      ),
    ).toBe(false);
    expect(hasLegacyUnmovedFiscalPeriodNotSeen([PERIOD_WITHOUT_ID], seen)).toBe(
      false,
    );
  });

  it("is true once a period joins the list after the notice was closed", () => {
    const seen = legacyUnmovedFiscalPeriodsSeenValue([PERIOD_2024]);

    expect(
      hasLegacyUnmovedFiscalPeriodNotSeen(
        [PERIOD_2024, PERIOD_WITHOUT_ID],
        seen,
      ),
    ).toBe(true);
    expect(
      hasLegacyUnmovedFiscalPeriodNotSeen(
        [PERIOD_2024, { ...PERIOD_2024, fiscalPeriodId: "fp-2025" }],
        seen,
      ),
    ).toBe(true);
  });

  it("counts nothing as seen when what was stored cannot be read", () => {
    expect(hasLegacyUnmovedFiscalPeriodNotSeen([PERIOD_2024], "1")).toBe(true);
    expect(hasLegacyUnmovedFiscalPeriodNotSeen([PERIOD_2024], "{")).toBe(true);
  });
});
