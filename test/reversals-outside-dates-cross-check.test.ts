import { describe, expect, it } from "vitest";

import { countDatedOutside } from "../packages/driver/src/index.js";
import { openingJournalsWithinDates } from "../packages/engine/src/index.js";

const DATES = [
  { startDate: "2026-01-01", endDate: "2026-12-31" },
  { startDate: "2026-04-01", endDate: "2026-12-31" },
  { startDate: "2026-01-01", endDate: "2026-06-30" },
  { startDate: "2026-04-15", endDate: "2027-04-14" },
];

const REVERSALS = [
  "2025-12-31",
  "2026-01-01",
  "2026-03-31",
  "2026-04-01",
  "2026-04-15",
  "2026-06-30",
  "2026-07-01",
  "2026-12-31",
  "2027-01-01",
  "2027-04-14",
  "2027-04-15",
].map((date) => ({ date }));

describe("the carried reversals that new dates of a period leave outside", () => {
  it.each(DATES)(
    "are counted on the screen as the backend side drops them, from $startDate to $endDate",
    (dates) => {
      expect(countDatedOutside(REVERSALS, dates)).toBe(
        REVERSALS.length - openingJournalsWithinDates(REVERSALS, dates).length,
      );
    },
  );
});
